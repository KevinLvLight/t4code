import {
  forkSession as forkClaudeSession,
  getSessionMessages as getClaudeSessionMessages,
} from "@anthropic-ai/claude-agent-sdk";
import {
  DEFAULT_MODEL,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  isRuntimeModeAbove,
  AgentSessionImportProjectChangedError,
  AgentSessionImportProjectNotFoundError,
  AgentSessionNotFoundError,
  AgentSessionScanError,
  AgentSessionSource,
  CommandId,
  EventId,
  ProjectId,
  ProviderDriverKind,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
  type AgentSessionDeleteNativeInput,
  type AgentSessionDeleteWorkspaceSessionsInput,
  type AgentSessionDeleteWorkspaceSessionsResult,
  type AgentSessionDismissSessionInput,
  type AgentSessionDismissSessionResult,
  type AgentSessionForkInput,
  type AgentSessionForkResult,
  type AgentSessionImportInput,
  type AgentSessionImportResult,
  type AgentSessionImportSessionInput,
  type AgentSessionImportSessionResult,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ImportedHistory from "../orchestration-v2/importedHistory.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionMaintenance from "../orchestration-v2/ProjectionMaintenance.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as ProviderSessionRuntime from "../persistence/ProviderSessionRuntime.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentSessionScanner from "./AgentSessionScanner.ts";
import * as ProjectService from "./ProjectService.ts";

const isProjectionStoreThreadNotFoundError = Schema.is(
  ProjectionStore.ProjectionStoreThreadNotFoundError,
);

const IMPORT_EVENT_PREFIX = "agent-session-import:v2";
const CLAUDE_SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class AgentSessionUnresumableSessionError extends Schema.TaggedError<AgentSessionUnresumableSessionError>()(
  "AgentSessionUnresumableSessionError",
  {
    source: AgentSessionSource,
    providerSessionId: Schema.String,
  },
) {
  override get message(): string {
    return `Session '${this.providerSessionId}' from '${this.source}' cannot be resumed.`;
  }
}

class AgentSessionThreadProjectConflictError extends Schema.TaggedError<AgentSessionThreadProjectConflictError>()(
  "AgentSessionThreadProjectConflictError",
  {
    threadId: ThreadId,
    expectedProjectId: ProjectId,
    actualProjectId: ProjectId,
  },
) {
  override get message(): string {
    return `Imported thread '${this.threadId}' belongs to project '${this.actualProjectId}', not '${this.expectedProjectId}'.`;
  }
}

class AgentSessionThreadModifiedError extends Schema.TaggedError<AgentSessionThreadModifiedError>()(
  "AgentSessionThreadModifiedError",
  { threadId: ThreadId },
) {
  override get message(): string {
    return `Imported thread '${this.threadId}' already contains non-imported activity.`;
  }
}

// ACP imports read the history while holding the session-mutation lock, and an agent can
// leave session/resume or initialize unanswered. Longer than session/load's own deadline.
const NATIVE_HISTORY_READ_TIMEOUT = "2 minutes";

/**
 * Whether a thread bound to a native session still lacks its native history.
 * Once a turn has run, the native session also holds that turn's messages, so
 * its history can no longer be imported as run-less items.
 */
export function isNativeHistoryPending(input: {
  readonly historyOrigin: OrchestrationV2AppThread["historyOrigin"];
  readonly hasRun: boolean;
}): boolean {
  return input.historyOrigin !== "v1_import" && !input.hasRun;
}

function dateTime(value: string): DateTime.Utc {
  return DateTime.makeUnsafe(value);
}

const messageEvents = (input: {
  readonly threadId: ThreadId;
  readonly index: number;
  readonly message: ImportedHistory.ImportedHistoryMessage;
}) => ImportedHistory.importedMessageEvents({ prefix: IMPORT_EVENT_PREFIX, ...input });

function historyTruncatedEvent(input: {
  readonly threadId: ThreadId;
  readonly at: DateTime.Utc;
  readonly omittedMessageCount: number;
}): OrchestrationV2DomainEvent {
  const { threadId, at, omittedMessageCount } = input;
  return {
    id: EventId.make(`${IMPORT_EVENT_PREFIX}:history-truncated:${threadId}`),
    type: "turn-item.updated",
    threadId,
    occurredAt: at,
    payload: {
      id: TurnItemId.make(`${IMPORT_EVENT_PREFIX}:history-truncated:${threadId}`),
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
      type: "system_notice",
      message: `${omittedMessageCount} earlier ${omittedMessageCount === 1 ? "message was" : "messages were"} not imported. This thread keeps the first user message and the most recent history. The original session transcript is unchanged.`,
    },
  };
}

const make = Effect.gen(function* () {
  const scanner = yield* AgentSessionScanner.AgentSessionScanner;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projects = yield* ProjectService.ProjectService;
  const eventSink = yield* EventSink.EventSinkV2;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const runtimes = yield* ProviderSessionRuntime.ProviderSessionRuntimeRepository;
  const registry = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const threadCommands = yield* ThreadCommandExecutor.ThreadCommandExecutor;
  const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const ceiling = settingsService.managedPolicy?.limits?.maxRuntimeMode;
  const importRecentAgentThreads = Effect.fn("importRecentAgentThreadsV2")(function* (
    input: AgentSessionImportInput,
  ) {
    const project = yield* projects.getById(input.projectId).pipe(
      Effect.mapError((cause) => new AgentSessionScanError({ operation: "read-projects", cause })),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(new AgentSessionImportProjectNotFoundError({ projectId: input.projectId })),
          onSome: Effect.succeed,
        }),
      ),
    );
    if (
      input.expectedWorkspaceRoot !== undefined &&
      normalizeProjectPathForComparison(project.workspaceRoot) !==
        normalizeProjectPathForComparison(input.expectedWorkspaceRoot)
    ) {
      return yield* new AgentSessionImportProjectChangedError({ projectId: input.projectId });
    }
    // Imports run in full access, except under a policy ceiling: then in the project's default,
    // which the policy keeps under it, so imported threads never sit above the ceiling.
    const runtimeMode =
      ceiling === undefined
        ? DEFAULT_RUNTIME_MODE
        : yield* settingsService.getSettings.pipe(
            Effect.mapError(
              (cause) => new AgentSessionScanError({ operation: "read-settings", cause }),
            ),
            Effect.map((settings) => {
              const mode = resolveProjectSettings(settings, input.projectId, project).settings
                .defaultRuntimeMode;
              return isRuntimeModeAbove(mode, ceiling) ? ceiling : mode;
            }),
          );
    const runtimeRows = yield* runtimes
      .list()
      .pipe(
        Effect.mapError(
          (cause) => new AgentSessionScanError({ operation: "read-projects", cause }),
        ),
      );
    // The thread's project owns its transcripts: a linked worktree import records the worktree as cwd.
    // A deleted thread's transcripts are not imported any more, so the scan reads them again.
    const completedSources = (yield* Effect.forEach(runtimeRows, (runtime) => {
      const imported = AgentSessionScanner.decodeImportedTranscriptPayload(
        runtime.runtimePayload,
      ).pipe(Option.flatMapNullishOr((payload) => payload.importedTranscripts));
      if (Option.isNone(imported) || imported.value.length === 0) return Effect.succeed([]);
      return orchestrator.getThreadRecords(runtime.threadId, []).pipe(
        Effect.map(({ thread }) =>
          thread.projectId === input.projectId && thread.deletedAt === null ? imported.value : [],
        ),
        Effect.catch((cause) =>
          isProjectionStoreThreadNotFoundError(cause.cause)
            ? Effect.succeed([])
            : Effect.fail(new AgentSessionScanError({ operation: "read-projects", cause })),
        ),
      );
    })).flat();
    const outcomes = scanner.recentThreads(project.workspaceRoot, completedSources);
    const importedThreadIds = new Set<ThreadId>();
    let importedCount = 0;
    let skippedCount = 0;

    yield* Stream.runForEach(outcomes, (outcome) =>
      Effect.gen(function* () {
        if (outcome._tag === "Skipped") {
          skippedCount += 1;
          return;
        }
        const source = outcome.source;
        const threadId = ThreadId.make(
          `import:${source.providerInstanceId}:${source.providerSessionId}`,
        );
        if (outcome._tag === "AlreadyImported") {
          importedThreadIds.add(threadId);
          return;
        }
        if (outcome._tag === "Duplicate") {
          if (importedThreadIds.has(threadId)) {
            yield* runtimes.recordImportedTranscript({ threadId, source }).pipe(Effect.ignore);
          }
          return;
        }

        const imported = yield* Effect.gen(function* () {
          const thread = outcome.thread;
          if (
            thread.source === "claudeAgent" &&
            !CLAUDE_SESSION_ID_PATTERN.test(thread.providerSessionId)
          ) {
            return yield* new AgentSessionUnresumableSessionError({
              source: thread.source,
              providerSessionId: thread.providerSessionId,
            });
          }
          const driver = ProviderDriverKind.make(thread.source);
          // Pi resumes by session file path; its session UUID only names the thread.
          const nativeThreadId =
            thread.source === "pi" ? source.filePath : thread.providerSessionId;
          const persistRuntime = runtimes.upsert(
            {
              threadId,
              providerName: driver,
              providerInstanceId: thread.providerInstanceId,
              adapterKey: driver,
              runtimeMode,
              status: "stopped",
              lastSeenAt: thread.updatedAt,
              resumeCursor:
                thread.source === "claudeAgent"
                  ? { threadId, resume: thread.providerSessionId }
                  : { threadId: nativeThreadId },
              runtimePayload: { cwd: outcome.worktree?.path ?? project.workspaceRoot },
            },
            { onConflict: "ignore" },
          );
          const existing = yield* Effect.option(orchestrator.getThreadRecords(threadId, []));
          if (Option.isSome(existing)) {
            if (existing.value.thread.projectId !== input.projectId) {
              return yield* new AgentSessionThreadProjectConflictError({
                threadId,
                expectedProjectId: input.projectId,
                actualProjectId: existing.value.thread.projectId,
              });
            }
            if (existing.value.thread.historyOrigin !== "v1_import") {
              return yield* new AgentSessionThreadModifiedError({ threadId });
            }
          }
          if (Option.isSome(existing) && existing.value.thread.deletedAt === null) {
            // A transcript can change after the import. A thread without runs holds only
            // imported history, so it takes the changed messages; record the transcript
            // only once the thread holds exactly its messages.
            const current = yield* threadCommands.withLock(
              threadId,
              Effect.gen(function* () {
                const { messages: stored, runs } = yield* orchestrator.getThreadRecords(threadId, [
                  "messages",
                  "runs",
                ]);
                const changed = thread.messages.flatMap((message, index) =>
                  stored[index]?.role === message.role && stored[index]?.text === message.text
                    ? []
                    : messageEvents({ threadId, index, message }),
                );
                if (changed.length === 0 && stored.length === thread.messages.length) return true;
                if (runs.length > 0 || stored.length > thread.messages.length) return false;
                const events = [
                  ...(thread.omittedMessageCount > 0
                    ? [
                        historyTruncatedEvent({
                          threadId,
                          at: existing.value.thread.createdAt,
                          omittedMessageCount: thread.omittedMessageCount,
                        }),
                      ]
                    : []),
                  ...changed,
                ];
                // Import event ids name a message slot, and a slot's later revisions need their own.
                yield* eventSink.write({
                  events: yield* Effect.forEach(events, (event) =>
                    Effect.map(idAllocator.allocate.event({ threadId }), (id) => ({
                      ...event,
                      id,
                    })),
                  ),
                });
                return true;
              }),
            );
            if (!current) return false;
            yield* persistRuntime;
            yield* runtimes.recordImportedTranscript({ threadId, source });
            importedThreadIds.add(threadId);
            return null;
          }

          const model = thread.model ?? DEFAULT_MODEL_BY_PROVIDER[driver] ?? DEFAULT_MODEL;
          const providerThreadId = idAllocator.derive.providerThread({
            driver,
            providerInstanceId: thread.providerInstanceId,
            nativeThreadId,
          });
          const createdAt = dateTime(thread.createdAt);
          const updatedAt = dateTime(thread.updatedAt);
          const appThread: OrchestrationV2AppThread = {
            createdBy: "system",
            creationSource: "server",
            id: threadId,
            projectId: input.projectId,
            title: thread.title.trim() === "" ? "Untitled thread" : thread.title,
            providerInstanceId: thread.providerInstanceId,
            modelSelection: { instanceId: thread.providerInstanceId, model },
            runtimeMode,
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            branch: outcome.worktree?.branch ?? null,
            worktreePath: outcome.worktree?.path ?? null,
            linkedPullRequest: null,
            branchPullRequest: null,
            activeProviderThreadId: providerThreadId,
            historyOrigin: "v1_import",
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: threadId,
            },
            forkedFrom: null,
            createdAt,
            updatedAt,
            archivedAt: null,
            settledOverride: "settled",
            settledAt: updatedAt,
            unsettledAt: null,
            snoozedUntil: null,
            snoozedAt: null,
            pinnedAt: null,
            pinOrderKey: null,
            activeOrderKey: null,
            lastVisitedAt: null,
            deletedAt: null,
          };
          const providerThread: OrchestrationV2ProviderThread = {
            id: providerThreadId,
            driver,
            providerInstanceId: thread.providerInstanceId,
            providerSessionId: null,
            appThreadId: threadId,
            ownerNodeId: null,
            nativeThreadRef: {
              driver,
              nativeId: nativeThreadId,
              strength: "strong",
            },
            nativeConversationHeadRef: null,
            status: "idle",
            firstRunOrdinal: null,
            lastRunOrdinal: null,
            handoffIds: [],
            forkedFrom: null,
            pendingBackgroundTasks: [],
            createdAt,
            updatedAt,
          };

          const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
            {
              id: EventId.make(`${IMPORT_EVENT_PREFIX}:thread:${threadId}:created`),
              type: "thread.created",
              threadId,
              providerInstanceId: thread.providerInstanceId,
              occurredAt: createdAt,
              payload: appThread,
            },
            ...(thread.omittedMessageCount > 0
              ? [
                  historyTruncatedEvent({
                    threadId,
                    at: createdAt,
                    omittedMessageCount: thread.omittedMessageCount,
                  }),
                ]
              : []),
            ...thread.messages.flatMap((message, index) =>
              messageEvents({ threadId, index, message }),
            ),
            {
              id: EventId.make(`${IMPORT_EVENT_PREFIX}:provider-thread:${providerThreadId}`),
              type: "provider-thread.updated",
              threadId,
              driver,
              providerInstanceId: thread.providerInstanceId,
              occurredAt: updatedAt,
              payload: providerThread,
            },
          ];
          // A deleted thread comes back as its transcript alone. Finish its purge, then create
          // it again in the tombstone: clients reload a thread whose replay holds a creation.
          const committed = Option.isNone(existing)
            ? yield* eventSink.write({ unlessNativeThreadOwned: providerThread, events })
            : yield* threadCommands.withLock(
                threadId,
                Effect.gen(function* () {
                  yield* maintenance.purgeDeletedThread(threadId);
                  // The purge leaves a thread that a live fork still shows or that queued teardown
                  // still reads; its title marks one that ran. That teardown works by thread id,
                  // so it must not find the thread restored.
                  const kept = yield* orchestrator.getThreadRecords(threadId, []);
                  if (
                    kept.thread.deletedAt === null ||
                    kept.thread.title !== ProjectionMaintenance.DELETED_THREAD_TITLE
                  ) {
                    return null;
                  }
                  // The tombstone keeps the first import's creation event, and its id with it.
                  return yield* eventSink.write({
                    unlessNativeThreadOwned: providerThread,
                    events: yield* Effect.forEach(events, (event) =>
                      Effect.map(idAllocator.allocate.event({ threadId }), (id) => ({
                        ...event,
                        id,
                      })),
                    ),
                  });
                }),
              );
          if (committed === null) return false;
          if (committed.length === 0) return null;
          yield* persistRuntime;
          yield* runtimes.recordImportedTranscript({ threadId, source });
          return true;
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not import an agent session", {
              provider: outcome.thread.source,
              sessionId: outcome.thread.providerSessionId,
              cause,
            }).pipe(Effect.as(false)),
          ),
        );
        if (imported === true) {
          importedThreadIds.add(threadId);
          importedCount += 1;
        } else if (imported === false) {
          skippedCount += 1;
        }
      }),
    );

    return { importedCount, skippedCount } satisfies AgentSessionImportResult;
  });

  /**
   * Loading a native session replays its history only into the adapter's own
   * snapshot, so copy that snapshot into the thread as run-less history. The
   * `v1_import` origin keeps it in forks and marks the import done, so a call
   * after a failed read repairs the thread and any later call does nothing.
   */
  const importNativeHistory = Effect.fn("importNativeHistoryV2")(function* (input: {
    readonly threadId: ThreadId;
    readonly workspaceRoot: string;
  }) {
    const pendingThread = Effect.map(
      orchestrator.getThreadRecords(input.threadId, ["providerThreads", "runs"]),
      (records) =>
        isNativeHistoryPending({
          historyOrigin: records.thread.historyOrigin,
          hasRun: records.runs.length > 0,
        })
          ? records
          : null,
    );
    // Thread commands write whole thread rows, so hold their lock from the
    // re-read through the write to keep both this marker and their changes.
    const commit = (messages: ReadonlyArray<ImportedHistory.ImportedHistoryMessage>) =>
      threadCommands.withLock(
        input.threadId,
        Effect.gen(function* () {
          const current = yield* pendingThread;
          if (current === null) return 0;
          yield* eventSink.write({
            events: [
              ...messages.flatMap((message, index) =>
                messageEvents({ threadId: input.threadId, index, message }),
              ),
              {
                id: EventId.make(`${IMPORT_EVENT_PREFIX}:thread:${input.threadId}:native-history`),
                type: "thread.metadata-updated",
                threadId: input.threadId,
                providerInstanceId: current.thread.providerInstanceId,
                occurredAt: yield* DateTime.now,
                payload: { ...current.thread, historyOrigin: "v1_import" },
              },
            ],
          });
          return messages.length;
        }),
      );
    const records = yield* pendingThread;
    if (records === null) return 0;
    const { thread, providerThreads } = records;
    const providerThread = providerThreads.find(
      (candidate) => candidate.appThreadId === input.threadId && candidate.nativeThreadRef !== null,
    );
    const nativeThreadId = providerThread?.nativeThreadRef?.nativeId;
    if (providerThread === undefined || nativeThreadId == null) return 0;
    const providerSessionId = yield* idAllocator.allocate.providerSession({
      providerInstanceId: providerThread.providerInstanceId,
      threadId: input.threadId,
    });
    // The registry admits this open against sign-in changes, like any other open.
    const adapter = yield* registry.get(thread.modelSelection.instanceId);
    const snapshot = yield* adapter
      .openSession({
        threadId: input.threadId,
        providerSessionId,
        modelSelection: thread.modelSelection,
        runtimePolicy: {
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          cwd: thread.worktreePath ?? input.workspaceRoot,
        },
        initialNativeThreadId: nativeThreadId,
        ...(providerThread.nativeMetadata?.itemIdentityVersion === undefined
          ? {}
          : {
              initialProviderItemIdentityVersion: providerThread.nativeMetadata.itemIdentityVersion,
            }),
      })
      .pipe(
        Effect.flatMap((session) => session.readThreadSnapshot({ providerThread })),
        Effect.timeout(NATIVE_HISTORY_READ_TIMEOUT),
        Effect.scoped,
      );
    const reasoningIds = new Set(snapshot.reasoningMessageIds);
    const messages = snapshot.messages.flatMap((message) =>
      (message.role === "user" || message.role === "assistant") && message.text.trim() !== ""
        ? [
            {
              role: reasoningIds.has(message.id) ? ("reasoning" as const) : message.role,
              text: message.text,
              createdAt: DateTime.formatIso(message.createdAt),
            },
          ]
        : [],
    );
    // Loading the session can take a while, and the thread is usable meanwhile.
    return yield* commit(messages);
  });

  const catchUpNativeHistory = Effect.fn("catchUpNativeHistoryV2")(function* (input: {
    readonly threadId: ThreadId;
    readonly workspaceRoot: string;
  }) {
    const records = yield* orchestrator
      .getThreadRecords(input.threadId, ["providerThreads", "runs", "turnItems"])
      .pipe(Effect.orElseSucceed(() => null));
    if (records === null || records.runs.length > 0) return 0;
    const { thread, providerThreads, turnItems } = records;
    const providerThread = providerThreads.find(
      (candidate) => candidate.appThreadId === input.threadId && candidate.nativeThreadRef !== null,
    );
    const nativeThreadId = providerThread?.nativeThreadRef?.nativeId;
    if (providerThread === undefined || nativeThreadId == null) return 0;

    const existingMessageCount = turnItems.filter(
      (item) =>
        item.runId === null &&
        (item.type === "user_message" ||
          item.type === "assistant_message" ||
          item.type === "reasoning"),
    ).length;

    const providerSessionId = yield* idAllocator.allocate.providerSession({
      providerInstanceId: providerThread.providerInstanceId,
      threadId: input.threadId,
    });
    const adapter = yield* registry.get(thread.modelSelection.instanceId);
    const snapshot = yield* adapter
      .openSession({
        threadId: input.threadId,
        providerSessionId,
        modelSelection: thread.modelSelection,
        runtimePolicy: {
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          cwd: thread.worktreePath ?? input.workspaceRoot,
        },
        initialNativeThreadId: nativeThreadId,
        ...(providerThread.nativeMetadata?.itemIdentityVersion === undefined
          ? {}
          : {
              initialProviderItemIdentityVersion: providerThread.nativeMetadata.itemIdentityVersion,
            }),
      })
      .pipe(
        Effect.flatMap((session) => session.readThreadSnapshot({ providerThread })),
        Effect.timeout(NATIVE_HISTORY_READ_TIMEOUT),
        Effect.scoped,
      );
    const reasoningIds = new Set(snapshot.reasoningMessageIds);
    const messages = snapshot.messages.flatMap((message) =>
      (message.role === "user" || message.role === "assistant") && message.text.trim() !== ""
        ? [
            {
              role: reasoningIds.has(message.id) ? ("reasoning" as const) : message.role,
              text: message.text,
              createdAt: DateTime.formatIso(message.createdAt),
            },
          ]
        : [],
    );
    if (messages.length <= existingMessageCount) return 0;
    const newMessages = messages.slice(existingMessageCount);
    return yield* threadCommands.withLock(
      input.threadId,
      Effect.gen(function* () {
        const latest = yield* orchestrator
          .getThreadRecords(input.threadId, ["runs", "turnItems"])
          .pipe(Effect.orElseSucceed(() => null));
        if (latest === null || latest.runs.length > 0) return 0;
        const latestCount = latest.turnItems.filter(
          (item) =>
            item.runId === null &&
            (item.type === "user_message" ||
              item.type === "assistant_message" ||
              item.type === "reasoning"),
        ).length;
        if (latestCount !== existingMessageCount) return 0;
        yield* eventSink.write({
          events: newMessages.flatMap((message, offset) =>
            messageEvents({
              threadId: input.threadId,
              index: existingMessageCount + offset,
              message,
            }),
          ),
        });
        return newMessages.length;
      }),
    );
  });

  const importSingleSession = Effect.fn("importSingleSessionV2")(function* (
    input: AgentSessionImportSessionInput,
  ) {
    const newProjectId = ProjectId.make(yield* Effect.sync(() => crypto.randomUUID()));
    const projectTitle =
      input.projectPath.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || input.projectPath;
    const { project } = yield* projects
      .bootstrap({
        commandId: CommandId.make(`import-session-project:${newProjectId}`),
        projectId: newProjectId,
        title: projectTitle,
        workspaceRoot: input.projectPath,
      })
      .pipe(
        Effect.mapError((cause) => new AgentSessionScanError({ operation: "read-projects", cause })),
      );
    const threadId = ThreadId.make(
      `import:${input.providerInstanceId}:${input.providerSessionId}`,
    );
    const existing = yield* Effect.option(orchestrator.getThreadRecords(threadId, []));
    if (Option.isSome(existing) && existing.value.thread.deletedAt === null) {
      yield* runtimes
        .undismissNativeSession({
          provider: input.provider,
          providerInstanceId: input.providerInstanceId,
          providerSessionId: input.providerSessionId,
        })
        .pipe(Effect.ignore);
      yield* catchUpNativeHistory({
        threadId,
        workspaceRoot: input.worktreePath ?? input.projectPath,
      }).pipe(Effect.ignore);
      return {
        projectId: existing.value.thread.projectId,
        threadId,
        alreadyExisted: true,
      } satisfies AgentSessionImportSessionResult;
    }

    const runtimeMode =
      ceiling === undefined
        ? DEFAULT_RUNTIME_MODE
        : yield* settingsService.getSettings.pipe(
            Effect.mapError(
              (cause) => new AgentSessionScanError({ operation: "read-settings", cause }),
            ),
            Effect.map((settings) => {
              const mode = resolveProjectSettings(settings, project.id, project).settings
                .defaultRuntimeMode;
              return isRuntimeModeAbove(mode, ceiling) ? ceiling : mode;
            }),
          );

    const outcomes = scanner.recentThreads(project.workspaceRoot, [], {
      includeOlder: true,
      targetSessionId: input.providerSessionId,
    });

    let matched: Extract<
      AgentSessionScanner.AgentSessionRecentThread,
      { readonly _tag: "Importable" }
    > | null = null;
    yield* Stream.runForEach(outcomes, (outcome) =>
      Effect.sync(() => {
        if (
          matched === null &&
          outcome._tag === "Importable" &&
          outcome.thread.source === input.provider &&
          outcome.thread.providerInstanceId === input.providerInstanceId &&
          outcome.thread.providerSessionId === input.providerSessionId
        ) {
          matched = outcome;
        }
      }),
    );

    if (matched === null) {
      return yield* new AgentSessionNotFoundError({
        provider: input.provider,
        providerSessionId: input.providerSessionId,
      });
    }

    const outcome: Extract<
      AgentSessionScanner.AgentSessionRecentThread,
      { readonly _tag: "Importable" }
    > = matched;
    const thread = outcome.thread;
    const source = outcome.source;
    const driver = ProviderDriverKind.make(thread.source);
    const nativeThreadId = thread.source === "pi" ? source.filePath : thread.providerSessionId;

    yield* runtimes
      .upsert(
        {
          threadId,
          providerName: driver,
          providerInstanceId: thread.providerInstanceId,
          adapterKey: driver,
          runtimeMode,
          status: "stopped",
          lastSeenAt: thread.updatedAt,
          resumeCursor:
            thread.source === "claudeAgent"
              ? { threadId, resume: thread.providerSessionId }
              : { threadId: nativeThreadId },
          runtimePayload: { cwd: outcome.worktree?.path ?? input.worktreePath ?? project.workspaceRoot },
        },
        { onConflict: "ignore" },
      )
      .pipe(
        Effect.mapError((cause) => new AgentSessionScanError({ operation: "read-projects", cause })),
      );

    const createdAt = dateTime(thread.createdAt);
    const updatedAt = dateTime(thread.updatedAt);
    const providerThreadId = idAllocator.derive.providerThread({
      driver,
      providerInstanceId: thread.providerInstanceId,
      nativeThreadId,
    });
    const model = thread.model ?? DEFAULT_MODEL_BY_PROVIDER[driver] ?? DEFAULT_MODEL;
    const initialProviderThread: OrchestrationV2ProviderThread = {
      id: providerThreadId,
      driver,
      providerInstanceId: thread.providerInstanceId,
      providerSessionId: null,
      appThreadId: threadId,
      ownerNodeId: null,
      nativeThreadRef: {
        driver,
        nativeId: nativeThreadId,
        strength: "strong",
      },
      nativeConversationHeadRef: null,
      status: "idle",
      firstRunOrdinal: null,
      lastRunOrdinal: null,
      handoffIds: [],
      forkedFrom: null,
      pendingBackgroundTasks: [],
      createdAt,
      updatedAt,
    };
    const initialThread: OrchestrationV2AppThread = {
      createdBy: "system",
      creationSource: "server",
      id: threadId,
      projectId: project.id,
      title: thread.title.trim() === "" ? "Untitled thread" : thread.title,
      providerInstanceId: thread.providerInstanceId,
      modelSelection: { instanceId: thread.providerInstanceId, model },
      runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: outcome.worktree?.branch ?? input.branch ?? null,
      worktreePath: outcome.worktree?.path ?? input.worktreePath ?? null,
      linkedPullRequest: null,
      branchPullRequest: null,
      activeProviderThreadId: providerThreadId,
      historyOrigin: "v1_import",
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: threadId,
      },
      forkedFrom: null,
      createdAt,
      updatedAt,
      archivedAt: null,
      settledOverride: "settled",
      settledAt: updatedAt,
      unsettledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      lastVisitedAt: null,
      deletedAt: null,
    };
    const events: Array<Omit<OrchestrationV2DomainEvent, "id">> = [
      {
        type: "thread.created",
        threadId,
        providerInstanceId: thread.providerInstanceId,
        occurredAt: createdAt,
        payload: initialThread,
      },
      ...(thread.omittedMessageCount > 0
        ? [
            historyTruncatedEvent({
              threadId,
              at: createdAt,
              omittedMessageCount: thread.omittedMessageCount,
            }),
          ]
        : []),
      ...thread.messages.flatMap((message, index) => messageEvents({ threadId, index, message })),
      {
        type: "provider-thread.updated",
        threadId,
        driver,
        providerInstanceId: thread.providerInstanceId,
        occurredAt: updatedAt,
        payload: initialProviderThread,
      },
    ];

    yield* threadCommands
      .withLock(
        threadId,
        Effect.gen(function* () {
          const current = yield* Effect.option(orchestrator.getThreadRecords(threadId, []));
          if (Option.isSome(current)) {
            if (current.value.thread.deletedAt === null) {
              return;
            }
            yield* maintenance.purgeDeletedThread(threadId);
          }
          const allocated = yield* Effect.forEach(events, (event) =>
            Effect.map(idAllocator.allocate.event({ threadId }), (id) => ({
              ...event,
              id,
            })),
          );
          yield* eventSink.write({
            unlessNativeThreadOwned: initialProviderThread,
            events: allocated,
          });
        }),
      )
      .pipe(
        Effect.mapError((cause) => new AgentSessionScanError({ operation: "read-projects", cause })),
      );

    yield* runtimes
      .recordImportedTranscript({ threadId, source })
      .pipe(Effect.ignore);
    yield* runtimes
      .undismissNativeSession({
        provider: input.provider,
        providerInstanceId: input.providerInstanceId,
        providerSessionId: input.providerSessionId,
      })
      .pipe(Effect.ignore);

    return {
      projectId: project.id,
      threadId,
      alreadyExisted: false,
    } satisfies AgentSessionImportSessionResult;
  });

  const dismissSession = Effect.fn("dismissSession")(function* (
    input: AgentSessionDismissSessionInput,
  ) {
    const shouldDismiss = input.dismissed !== false;
    if (shouldDismiss) {
      const now = yield* DateTime.now;
      yield* runtimes
        .dismissNativeSession({
          provider: input.provider,
          providerInstanceId: input.providerInstanceId,
          providerSessionId: input.providerSessionId,
          dismissedAt: DateTime.formatIso(now),
        })
        .pipe(Effect.ignore);
    } else {
      yield* runtimes
        .undismissNativeSession({
          provider: input.provider,
          providerInstanceId: input.providerInstanceId,
          providerSessionId: input.providerSessionId,
        })
        .pipe(Effect.ignore);
    }
    return { dismissed: shouldDismiss } satisfies AgentSessionDismissSessionResult;
  });

  const dismissThreadNativeSession = Effect.fn("dismissThreadNativeSession")(function* (
    threadId: ThreadId,
  ) {
    const runtime = yield* runtimes.getByThreadId({ threadId }).pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isNone(runtime)) return;
    const imported = AgentSessionScanner.decodeImportedTranscriptPayload(
      runtime.value.runtimePayload,
    ).pipe(Option.flatMapNullishOr((payload) => payload.importedTranscripts));
    if (Option.isNone(imported) || imported.value.length === 0) return;
    const now = DateTime.formatIso(yield* DateTime.now);
    for (const source of imported.value) {
      yield* runtimes
        .dismissNativeSession({
          provider: source.provider,
          providerInstanceId: source.providerInstanceId,
          providerSessionId: source.providerSessionId,
          dismissedAt: now,
        })
        .pipe(Effect.ignore);
    }
  });

function extractClaudeSdkMessageText(message: unknown): string {
  if (typeof message !== "object" || message === null) return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (
      typeof block === "object" &&
      block !== null &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
    ) {
      parts.push((block as { text: string }).text);
    }
  }
  return parts.join("\n");
}

  const forkNativeSession = Effect.fn("forkNativeSession")(function* (
    input: AgentSessionForkInput,
  ) {
    if (input.provider !== "claudeAgent") {
      return yield* new AgentSessionScanError({
        operation: "read-projects",
        cause: new Error(`Native session fork is not supported for provider ${input.provider}.`),
      });
    }
    const dir = input.worktreePath ?? input.projectPath;
    let resolvedUpToMessageId = input.upToMessageId ?? undefined;
    if (!resolvedUpToMessageId && input.upToMessageHint) {
      const hintNormalized = input.upToMessageHint.text.replace(/\s+/g, " ").trim();
      const hintNeedle = hintNormalized.slice(0, 120);
      if (hintNeedle.length > 0) {
        const sdkMessages = yield* Effect.tryPromise({
          try: () => getClaudeSessionMessages(input.providerSessionId, { dir }),
          catch: () => new Error("Failed to read session messages for fork point"),
        }).pipe(Effect.orElseSucceed(() => [] as Awaited<ReturnType<typeof getClaudeSessionMessages>>));
        for (let i = sdkMessages.length - 1; i >= 0; i -= 1) {
          const msg = sdkMessages[i];
          if (!msg || msg.type !== "assistant") continue;
          const msgText = extractClaudeSdkMessageText(msg.message).replace(/\s+/g, " ").trim();
          if (msgText.length === 0) continue;
          if (msgText.includes(hintNeedle) || hintNeedle.includes(msgText.slice(0, 120))) {
            resolvedUpToMessageId = msg.uuid;
            break;
          }
        }
      }
    }
    const forked = yield* Effect.tryPromise({
      try: () =>
        forkClaudeSession(input.providerSessionId, {
          dir,
          ...(resolvedUpToMessageId ? { upToMessageId: resolvedUpToMessageId } : {}),
          ...(input.title ? { title: input.title } : {}),
        }),
      catch: (cause) => new AgentSessionScanError({ operation: "read-projects", cause }),
    });
    yield* scanner.invalidateCache;
    const imported = yield* importSingleSession({
      projectPath: input.projectPath,
      worktreePath: input.worktreePath ?? null,
      branch: input.branch ?? null,
      provider: input.provider,
      providerInstanceId: input.providerInstanceId,
      providerSessionId: TrimmedNonEmptyString.make(forked.sessionId),
    });
    return {
      projectId: imported.projectId,
      threadId: imported.threadId,
      providerSessionId: TrimmedNonEmptyString.make(forked.sessionId),
    } satisfies AgentSessionForkResult;
  });

  const isAgentSessionSource = Schema.is(AgentSessionSource);

  const deleteWorkspaceSessions = Effect.fn("AgentSessionImporter.deleteWorkspaceSessions")(
    function* (input: AgentSessionDeleteWorkspaceSessionsInput) {
      const targetProjectIds = new Set<ProjectId>(input.projectIds ?? []);
      const normalizedProjectPath = normalizeProjectPathForComparison(input.projectPath);
      const shells = yield* projects
        .listShells()
        .pipe(
          Effect.mapError(
            (cause) => new AgentSessionScanError({ operation: "read-projects", cause }),
          ),
        );
      for (const shell of shells) {
        if (normalizeProjectPathForComparison(shell.workspaceRoot) === normalizedProjectPath) {
          targetProjectIds.add(shell.id);
        }
      }

      const normalizedWorktreePath =
        input.worktreePath != null && input.worktreePath.trim() !== ""
          ? normalizeProjectPathForComparison(input.worktreePath)
          : null;

      const candidateThreads = new Map<ThreadId, { id: ThreadId; createdAt: DateTime.Utc }>();
      for (const projectId of targetProjectIds) {
        const snapshot = yield* orchestrator
          .getShellSnapshot({ projectId })
          .pipe(
            Effect.mapError(
              (cause) => new AgentSessionScanError({ operation: "read-projects", cause }),
            ),
          );
        for (const thread of [...snapshot.threads, ...snapshot.archivedThreads]) {
          if (normalizedWorktreePath !== null) {
            const matchesWorktree =
              input.isMainWorktree === true
                ? thread.worktreePath === null ||
                  normalizeProjectPathForComparison(thread.worktreePath) === normalizedWorktreePath
                : thread.worktreePath !== null &&
                  normalizeProjectPathForComparison(thread.worktreePath) === normalizedWorktreePath;
            if (!matchesWorktree) continue;
          }
          candidateThreads.set(thread.id, { id: thread.id, createdAt: thread.createdAt });
        }
      }

      const extraNativeTargets: Array<AgentSessionDeleteNativeInput> = [];
      for (const threadId of candidateThreads.keys()) {
        const records = yield* orchestrator
          .getThreadRecords(threadId, ["providerThreads"])
          .pipe(Effect.orElseSucceed(() => null));
        if (records !== null) {
          for (const pt of records.providerThreads) {
            const nativeId = pt.nativeThreadRef?.nativeId;
            if (nativeId && isAgentSessionSource(pt.driver)) {
              extraNativeTargets.push({
                provider: pt.driver,
                providerInstanceId: pt.providerInstanceId,
                providerSessionId: TrimmedNonEmptyString.make(nativeId),
              });
            }
          }
        }
        const runtime = yield* runtimes
          .getByThreadId({ threadId })
          .pipe(Effect.orElseSucceed(() => Option.none()));
        if (Option.isSome(runtime)) {
          const imported = AgentSessionScanner.decodeImportedTranscriptPayload(
            runtime.value.runtimePayload,
          ).pipe(Option.flatMapNullishOr((payload) => payload.importedTranscripts));
          if (Option.isSome(imported)) {
            for (const source of imported.value) {
              extraNativeTargets.push({
                provider: source.provider,
                providerInstanceId: source.providerInstanceId,
                providerSessionId: source.providerSessionId,
              });
            }
          }
        }
      }

      const deletedNative = yield* scanner.deleteWorkspaceNativeSessions({
        projectPath: input.projectPath,
        worktreePath: input.worktreePath ?? null,
        ...(input.isMainWorktree === undefined ? {} : { isMainWorktree: input.isMainWorktree }),
        extraNativeTargets,
      });

      const sortedThreads = Array.from(candidateThreads.values()).sort(
        (a, b) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt),
      );
      const deletedThreadIds: Array<ThreadId> = [];
      for (const thread of sortedThreads) {
        const current = yield* orchestrator
          .getThreadRecords(thread.id, [])
          .pipe(Effect.orElseSucceed(() => null));
        if (current === null || current.thread.deletedAt !== null) continue;
        const commandId = CommandId.make(
          `delete-workspace-session:${SecureRandom.uuidV4Unsafe()}`,
        );
        yield* orchestrator
          .dispatch({
            type: "thread.delete",
            commandId,
            threadId: thread.id,
          })
          .pipe(
            Effect.mapError(
              (cause) => new AgentSessionScanError({ operation: "read-projects", cause }),
            ),
          );
        deletedThreadIds.push(thread.id);
      }

      return {
        deletedThreads: deletedThreadIds.length,
        deletedFiles: deletedNative.deletedFiles,
        deletedThreadIds,
      } satisfies AgentSessionDeleteWorkspaceSessionsResult;
    },
  );

  return {
    importRecentAgentThreads,
    importSingleSession,
    importNativeHistory,
    forkNativeSession,
    dismissSession,
    dismissThreadNativeSession,
    deleteWorkspaceSessions,
  };
});

type AgentSessionImporterShape = Effect.Success<typeof make>;

export class AgentSessionImporter extends Context.Service<
  AgentSessionImporter,
  AgentSessionImporterShape
>()("t3/project/AgentSessionImporter") {}

export const layer = Layer.effect(AgentSessionImporter, make);
