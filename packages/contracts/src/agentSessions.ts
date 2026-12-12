import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const AgentSessionSource = Schema.Literals(["claudeAgent", "codex", "pi"]);
export type AgentSessionSource = typeof AgentSessionSource.Type;

export const AgentSessionImportSource = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
  filePath: TrimmedNonEmptyString,
  size: NonNegativeInt,
  mtimeMs: Schema.NullOr(Schema.Number),
  device: Schema.Number,
  // A decimal string keeps file IDs above 2^53 (common on NTFS) exact. Older
  // records stored a number.
  inode: Schema.NullOr(Schema.Union([Schema.String, Schema.Number])),
  birthtimeMs: Schema.NullOr(Schema.Number),
});
export type AgentSessionImportSource = typeof AgentSessionImportSource.Type;

export const AgentSessionScanInput = Schema.Struct({});
export type AgentSessionScanInput = typeof AgentSessionScanInput.Type;

export const AgentSessionProjectGit = Schema.Struct({
  remoteKey: Schema.NullOr(Schema.String),
  repository: Schema.NullOr(Schema.String),
});
export type AgentSessionProjectGit = typeof AgentSessionProjectGit.Type;

export const AgentSessionProjectCandidate = Schema.Struct({
  path: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  projectId: Schema.optional(ProjectId),
  sources: Schema.Array(AgentSessionSource),
  threadCount: NonNegativeInt,
  lastActiveAt: Schema.NullOr(IsoDateTime),
  alreadyImported: Schema.Boolean,
  git: Schema.optionalKey(Schema.NullOr(AgentSessionProjectGit)),
});
export type AgentSessionProjectCandidate = typeof AgentSessionProjectCandidate.Type;

export const AgentSessionScanResult = Schema.Struct({
  candidates: Schema.Array(AgentSessionProjectCandidate),
  scannedAt: IsoDateTime,
  truncated: Schema.optional(Schema.Boolean),
});
export type AgentSessionScanResult = typeof AgentSessionScanResult.Type;

export const AgentSessionImportInput = Schema.Struct({
  projectId: ProjectId,
  expectedWorkspaceRoot: Schema.optional(TrimmedNonEmptyString),
});
export type AgentSessionImportInput = typeof AgentSessionImportInput.Type;

export class AgentSessionImportProjectNotFoundError extends Schema.TaggedError<AgentSessionImportProjectNotFoundError>()(
  "AgentSessionImportProjectNotFoundError",
  { projectId: ProjectId },
) {
  override get message(): string {
    return `Project '${this.projectId}' does not exist.`;
  }
}

export class AgentSessionImportProjectChangedError extends Schema.TaggedError<AgentSessionImportProjectChangedError>()(
  "AgentSessionImportProjectChangedError",
  { projectId: ProjectId },
) {
  override get message(): string {
    return `Project '${this.projectId}' changed directories. Scan for projects again before importing history.`;
  }
}

export const AgentSessionImportResult = Schema.Struct({
  importedCount: NonNegativeInt,
  skippedCount: NonNegativeInt,
});
export type AgentSessionImportResult = typeof AgentSessionImportResult.Type;

export class AgentSessionScanError extends Schema.TaggedError<AgentSessionScanError>()(
  "AgentSessionScanError",
  {
    operation: Schema.Literals(["read-settings", "read-projects"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to scan agent sessions during ${this.operation}.`;
  }
}

export const AgentSessionNativeThreadSummary = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  lastActiveAt: Schema.NullOr(IsoDateTime),
  messageCount: NonNegativeInt,
  importedThreadId: Schema.NullOr(ThreadId),
  dismissed: Schema.Boolean,
});
export type AgentSessionNativeThreadSummary = typeof AgentSessionNativeThreadSummary.Type;

export const AgentSessionWorktreeGroup = Schema.Struct({
  path: TrimmedNonEmptyString,
  isMain: Schema.Boolean,
  branch: Schema.NullOr(Schema.String),
  sessions: Schema.Array(AgentSessionNativeThreadSummary),
});
export type AgentSessionWorktreeGroup = typeof AgentSessionWorktreeGroup.Type;

export const AgentSessionWorkspaceProject = Schema.Struct({
  path: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  projectId: Schema.optional(ProjectId),
  git: Schema.optionalKey(Schema.NullOr(AgentSessionProjectGit)),
  worktrees: Schema.Array(AgentSessionWorktreeGroup),
});
export type AgentSessionWorkspaceProject = typeof AgentSessionWorkspaceProject.Type;

export const AgentSessionListTreeInput = Schema.Struct({
  includeDismissed: Schema.optional(Schema.Boolean),
});
export type AgentSessionListTreeInput = typeof AgentSessionListTreeInput.Type;

export const AgentSessionListTreeResult = Schema.Struct({
  projects: Schema.Array(AgentSessionWorkspaceProject),
  scannedAt: IsoDateTime,
  truncated: Schema.optional(Schema.Boolean),
});
export type AgentSessionListTreeResult = typeof AgentSessionListTreeResult.Type;

export const AgentSessionImportSessionInput = Schema.Struct({
  projectPath: TrimmedNonEmptyString,
  worktreePath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  branch: Schema.optional(Schema.NullOr(Schema.String)),
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
});
export type AgentSessionImportSessionInput = typeof AgentSessionImportSessionInput.Type;

export const AgentSessionImportSessionResult = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  alreadyExisted: Schema.Boolean,
});
export type AgentSessionImportSessionResult = typeof AgentSessionImportSessionResult.Type;

export class AgentSessionNotFoundError extends Schema.TaggedError<AgentSessionNotFoundError>()(
  "AgentSessionNotFoundError",
  {
    provider: AgentSessionSource,
    providerSessionId: TrimmedNonEmptyString,
  },
) {
  override get message(): string {
    return `Session '${this.providerSessionId}' from '${this.provider}' could not be found.`;
  }
}

export const AgentSessionDismissSessionInput = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
  dismissed: Schema.optional(Schema.Boolean),
});
export type AgentSessionDismissSessionInput = typeof AgentSessionDismissSessionInput.Type;

export const AgentSessionDismissSessionResult = Schema.Struct({
  dismissed: Schema.Boolean,
});
export type AgentSessionDismissSessionResult = typeof AgentSessionDismissSessionResult.Type;

export const AgentSessionLineageInput = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
  projectPath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type AgentSessionLineageInput = typeof AgentSessionLineageInput.Type;

export const AgentSessionLineageNode = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  projectPath: TrimmedNonEmptyString,
  worktreePath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  branch: Schema.optional(Schema.NullOr(Schema.String)),
  lastActiveAt: Schema.NullOr(IsoDateTime),
  messageCount: NonNegativeInt,
  importedThreadId: Schema.NullOr(ThreadId),
  forkedFromSessionId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  forkedFromMessageUuid: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  forkPointSummary: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  forkPointTimestamp: Schema.optional(Schema.NullOr(IsoDateTime)),
});
export type AgentSessionLineageNode = typeof AgentSessionLineageNode.Type;

export const AgentSessionLineageDescendantNode = Schema.Struct({
  ...AgentSessionLineageNode.fields,
  parentSessionId: TrimmedNonEmptyString,
  depth: NonNegativeInt,
});
export type AgentSessionLineageDescendantNode = typeof AgentSessionLineageDescendantNode.Type;

export const AgentSessionLineageTreeNode = Schema.Struct({
  ...AgentSessionLineageNode.fields,
  parentSessionId: Schema.NullOr(TrimmedNonEmptyString),
  depth: NonNegativeInt,
});
export type AgentSessionLineageTreeNode = typeof AgentSessionLineageTreeNode.Type;

export const AgentSessionSubagentPreviewMessage = Schema.Struct({
  role: Schema.Literals(["user", "assistant"]),
  text: Schema.String,
});
export type AgentSessionSubagentPreviewMessage = typeof AgentSessionSubagentPreviewMessage.Type;

export const AgentSessionSubagentItem = Schema.Struct({
  agentId: TrimmedNonEmptyString,
  slug: Schema.NullOr(TrimmedNonEmptyString),
  promptSummary: Schema.NullOr(TrimmedNonEmptyString),
  inheritedFromParent: Schema.Boolean,
  messageCount: NonNegativeInt,
  lastActiveAt: Schema.NullOr(IsoDateTime),
  previewMessages: Schema.Array(AgentSessionSubagentPreviewMessage),
});
export type AgentSessionSubagentItem = typeof AgentSessionSubagentItem.Type;

export const AgentSessionTitleChange = Schema.Struct({
  source: Schema.Literals(["first_prompt", "ai_title", "custom_title", "codex_index"]),
  title: TrimmedNonEmptyString,
  timestamp: Schema.NullOr(IsoDateTime),
});
export type AgentSessionTitleChange = typeof AgentSessionTitleChange.Type;

export const AgentSessionLineageResult = Schema.Struct({
  current: Schema.NullOr(AgentSessionLineageNode),
  ancestors: Schema.Array(AgentSessionLineageNode),
  parent: Schema.NullOr(AgentSessionLineageNode),
  children: Schema.Array(AgentSessionLineageNode),
  descendants: Schema.Array(AgentSessionLineageDescendantNode),
  siblings: Schema.Array(AgentSessionLineageNode),
  tree: Schema.Array(AgentSessionLineageTreeNode),
  subagents: Schema.Array(AgentSessionSubagentItem),
  titleHistory: Schema.Array(AgentSessionTitleChange),
});
export type AgentSessionLineageResult = typeof AgentSessionLineageResult.Type;

export const AgentSessionForkInput = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
  projectPath: TrimmedNonEmptyString,
  worktreePath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  branch: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  upToMessageId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  upToMessageHint: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        text: Schema.String,
        timestamp: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});
export type AgentSessionForkInput = typeof AgentSessionForkInput.Type;

export const AgentSessionForkResult = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  providerSessionId: TrimmedNonEmptyString,
});
export type AgentSessionForkResult = typeof AgentSessionForkResult.Type;

export const AgentSessionDeleteNativeInput = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
});
export type AgentSessionDeleteNativeInput = typeof AgentSessionDeleteNativeInput.Type;

export const AgentSessionDeleteNativeResult = Schema.Struct({
  deletedFiles: NonNegativeInt,
});
export type AgentSessionDeleteNativeResult = typeof AgentSessionDeleteNativeResult.Type;

export const AgentSessionDeleteWorkspaceSessionsInput = Schema.Struct({
  projectPath: TrimmedNonEmptyString,
  projectIds: Schema.optional(Schema.Array(ProjectId)),
  worktreePath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  isMainWorktree: Schema.optional(Schema.Boolean),
});
export type AgentSessionDeleteWorkspaceSessionsInput =
  typeof AgentSessionDeleteWorkspaceSessionsInput.Type;

export const AgentSessionDeleteWorkspaceSessionsResult = Schema.Struct({
  deletedThreads: NonNegativeInt,
  deletedFiles: NonNegativeInt,
  deletedThreadIds: Schema.Array(ThreadId),
});
export type AgentSessionDeleteWorkspaceSessionsResult =
  typeof AgentSessionDeleteWorkspaceSessionsResult.Type;
