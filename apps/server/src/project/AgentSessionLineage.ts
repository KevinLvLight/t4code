// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";

import type {
  AgentSessionLineageDescendantNode,
  AgentSessionLineageNode,
  AgentSessionSubagentItem,
  AgentSessionSubagentPreviewMessage,
  AgentSessionTitleChange,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { TrimmedNonEmptyString } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

export interface LineageTranscriptRef {
  readonly filePath: string;
  readonly mtimeMs: number | null;
  readonly cwd: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly homePath: string;
}

export interface LineageNodeBuilder {
  (ref: LineageTranscriptRef): Effect.Effect<AgentSessionLineageNode, never>;
}

const MAX_PREVIEW_TEXT = 320;
const MAX_SUBAGENT_FILES = 50;

function truncatePreview(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length > MAX_PREVIEW_TEXT
    ? `${normalized.slice(0, MAX_PREVIEW_TEXT - 3)}...`
    : normalized;
}

function extractRawText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (
      typeof block === "object" &&
      block !== null &&
      (block.type === "text" || block.type === "input_text" || block.type === "output_text") &&
      typeof block.text === "string"
    ) {
      parts.push(block.text);
    }
  }
  return parts.join("\n");
}

function toIsoTimestamp(value: unknown, fallbackMs: number | null): string | null {
  if (typeof value === "string") {
    const parsed = DateTime.make(value);
    if (Option.isSome(parsed)) return DateTime.formatIso(parsed.value);
  }
  if (fallbackMs !== null) {
    return DateTime.formatIso(DateTime.makeUnsafe(fallbackMs));
  }
  return null;
}

async function forEachJsonlLine(
  filePath: string,
  onLine: (record: Record<string, unknown>, lineIndex: number) => boolean | void,
): Promise<void> {
  const stream = NodeFS.createReadStream(filePath, { encoding: "utf8" });
  const rl = NodeReadline.createInterface({ input: stream, crlfDelay: Infinity });
  let lineIndex = 0;
  try {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        lineIndex += 1;
        continue;
      }
      if (typeof parsed === "object" && parsed !== null) {
        const shouldContinue = onLine(parsed as Record<string, unknown>, lineIndex);
        if (shouldContinue === false) {
          rl.close();
          stream.destroy();
          break;
        }
      }
      lineIndex += 1;
    }
  } finally {
    rl.close();
    stream.destroy();
  }
}

async function inspectClaudeMainFile(
  filePath: string,
  targetSessionId: string,
  mtimeMs: number | null,
): Promise<{
  parentSessionId: string | null;
  titleHistory: Array<AgentSessionTitleChange>;
}> {
  let parentSessionId: string | null = null;
  const titleHistory: Array<AgentSessionTitleChange> = [];
  let recordedFirstPrompt = false;

  const pushTitle = (
    source: AgentSessionTitleChange["source"],
    rawTitle: string,
    timestamp: string | null,
  ) => {
    const trimmed = rawTitle.trim();
    if (trimmed.length === 0) return;
    const prev = titleHistory.at(-1);
    if (prev && prev.title === trimmed) return;
    titleHistory.push({
      source,
      title: TrimmedNonEmptyString.make(trimmed),
      timestamp,
    });
  };

  await forEachJsonlLine(filePath, (rec) => {
    const sid = typeof rec.sessionId === "string" ? rec.sessionId.trim() : "";
    if (sid.length > 0 && sid !== targetSessionId) {
      parentSessionId = sid;
    }
    const ts = toIsoTimestamp(rec.timestamp, mtimeMs);
    const type = rec.type;
    if (type === "ai-title" && typeof rec.aiTitle === "string") {
      pushTitle("ai_title", rec.aiTitle, ts);
    } else if (type === "custom-title" && typeof rec.customTitle === "string") {
      pushTitle("custom_title", rec.customTitle, ts);
    } else if (
      !recordedFirstPrompt &&
      type === "user" &&
      rec.isSidechain !== true &&
      rec.isMeta !== true &&
      rec.isCompactSummary !== true &&
      typeof rec.message === "object" &&
      rec.message !== null
    ) {
      const text = truncatePreview(extractRawText((rec.message as { content?: unknown }).content));
      if (text.length > 0 && !text.startsWith("<")) {
        recordedFirstPrompt = true;
        pushTitle("first_prompt", text.length > 80 ? `${text.slice(0, 77)}...` : text, ts);
      }
    }
  });

  return { parentSessionId, titleHistory };
}

const CLAUDE_SESSION_ID_REGEX = /"sessionId"\s*:\s*"([^"]+)"/;

async function readClaudeDirectParent(
  filePath: string,
  ownSessionId: string,
): Promise<string | null> {
  let parentSessionId: string | null = null;
  const stream = NodeFS.createReadStream(filePath, { encoding: "utf8" });
  const rl = NodeReadline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line.includes('"sessionId"')) continue;
      const match = CLAUDE_SESSION_ID_REGEX.exec(line);
      const sid = match?.[1]?.trim();
      if (sid && sid !== ownSessionId) {
        parentSessionId = sid;
      }
    }
  } catch {
    // ignore unreadable lines
  } finally {
    rl.close();
    stream.destroy();
  }
  return parentSessionId;
}

const buildLineageHierarchy = Effect.fn("AgentSessionLineage.buildHierarchy")(function* (input: {
  readonly currentSessionId: string;
  readonly parentOf: ReadonlyMap<string, string | null>;
  readonly bySessionId: ReadonlyMap<string, LineageTranscriptRef>;
  readonly buildNode: LineageNodeBuilder;
}) {
  const nodeCache = new Map<string, AgentSessionLineageNode>();
  const getNode = Effect.fn("AgentSessionLineage.getNode")(function* (sid: string) {
    const cached = nodeCache.get(sid);
    if (cached) return cached;
    const ref = input.bySessionId.get(sid);
    if (!ref) return null;
    const built = yield* input.buildNode(ref);
    nodeCache.set(sid, built);
    return built;
  });

  // Walk upward for full ancestor chain (root -> ... -> direct parent)
  const ancestors: Array<AgentSessionLineageNode> = [];
  const ancestorVisited = new Set<string>([input.currentSessionId]);
  let cursor = input.parentOf.get(input.currentSessionId) ?? null;
  while (cursor && !ancestorVisited.has(cursor)) {
    ancestorVisited.add(cursor);
    const node = yield* getNode(cursor);
    if (node) ancestors.push(node);
    cursor = input.parentOf.get(cursor) ?? null;
  }
  ancestors.reverse();
  const parent = ancestors.at(-1) ?? null;

  // Build adjacency map for children
  const childrenOf = new Map<string, Array<string>>();
  for (const [sid, pSid] of input.parentOf.entries()) {
    if (!pSid) continue;
    const list = childrenOf.get(pSid);
    if (list) list.push(sid);
    else childrenOf.set(pSid, [sid]);
  }

  const directParentId = input.parentOf.get(input.currentSessionId) ?? null;
  const siblings: Array<AgentSessionLineageNode> = [];
  if (directParentId) {
    for (const sibId of childrenOf.get(directParentId) ?? []) {
      if (sibId === input.currentSessionId) continue;
      const node = yield* getNode(sibId);
      if (node) siblings.push(node);
    }
    siblings.sort((a, b) => (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? ""));
  }

  const children: Array<AgentSessionLineageNode> = [];
  for (const childId of childrenOf.get(input.currentSessionId) ?? []) {
    const node = yield* getNode(childId);
    if (node) children.push(node);
  }
  children.sort((a, b) => (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? ""));

  // DFS pre-order for all descendants
  const descendants: Array<AgentSessionLineageDescendantNode> = [];
  const descendantVisited = new Set<string>([input.currentSessionId]);
  const collectDescendants = Effect.fn("AgentSessionLineage.collectDescendants")(function* (
    parentId: string,
    depth: number,
  ): Effect.fn.Return<void> {
    const childIds = childrenOf.get(parentId) ?? [];
    const childNodes: Array<AgentSessionLineageNode> = [];
    for (const cid of childIds) {
      if (descendantVisited.has(cid)) continue;
      const node = yield* getNode(cid);
      if (node) childNodes.push(node);
    }
    childNodes.sort((a, b) => (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? ""));
    for (const childNode of childNodes) {
      descendantVisited.add(childNode.providerSessionId);
      descendants.push({
        ...childNode,
        parentSessionId: TrimmedNonEmptyString.make(parentId),
        depth,
      });
      yield* collectDescendants(childNode.providerSessionId, depth + 1);
    }
  });
  yield* collectDescendants(input.currentSessionId, 1);

  return { ancestors, parent, children, descendants, siblings };
});

async function inspectSubagentJsonl(
  filePath: string,
  agentIdFallback: string,
  parentSessionId: string,
  mtimeMs: number | null,
): Promise<AgentSessionSubagentItem> {
  let agentId = agentIdFallback;
  let slug: string | null = null;
  let recordedSessionId: string | null = null;
  let promptSummary: string | null = null;
  let messageCount = 0;
  let lastTimestamp: string | null = null;
  const collected: Array<AgentSessionSubagentPreviewMessage> = [];

  await forEachJsonlLine(filePath, (rec) => {
    if (typeof rec.agentId === "string" && rec.agentId.trim().length > 0) {
      agentId = rec.agentId.trim();
    }
    if (slug === null && typeof rec.slug === "string" && rec.slug.trim().length > 0) {
      slug = rec.slug.trim();
    }
    if (recordedSessionId === null && typeof rec.sessionId === "string" && rec.sessionId.trim().length > 0) {
      recordedSessionId = rec.sessionId.trim();
    }
    const ts = toIsoTimestamp(rec.timestamp, mtimeMs);
    if (ts !== null) lastTimestamp = ts;

    const type = rec.type;
    if ((type === "user" || type === "assistant") && typeof rec.message === "object" && rec.message !== null) {
      const text = truncatePreview(extractRawText((rec.message as { content?: unknown }).content));
      if (text.length > 0) {
        messageCount += 1;
        if (type === "user" && promptSummary === null) {
          promptSummary = text;
        }
        collected.push({ role: type, text });
      }
    } else if (type === "event_msg" && typeof rec.payload === "object" && rec.payload !== null) {
      const pl = rec.payload as Record<string, unknown>;
      if (pl.type === "user_message" && typeof pl.message === "string") {
        const text = truncatePreview(pl.message);
        if (text.length > 0) {
          messageCount += 1;
          if (promptSummary === null) promptSummary = text;
          collected.push({ role: "user", text });
        }
      }
    } else if (type === "response_item" && typeof rec.payload === "object" && rec.payload !== null) {
      const pl = rec.payload as Record<string, unknown>;
      if (pl.type === "message" && (pl.role === "user" || pl.role === "assistant")) {
        const text = truncatePreview(extractRawText(pl.content));
        if (text.length > 0 && !text.startsWith("<")) {
          messageCount += 1;
          if (pl.role === "user" && promptSummary === null) promptSummary = text;
          collected.push({ role: pl.role, text });
        }
      }
    }
  });

  const previewMessages: Array<AgentSessionSubagentPreviewMessage> = [];
  if (collected.length > 0) {
    previewMessages.push(collected[0]!);
    if (collected.length > 1) {
      const tail = collected.slice(1).slice(-2);
      previewMessages.push(...tail);
    }
  }

  return {
    agentId: TrimmedNonEmptyString.make(agentId),
    slug: slug ? TrimmedNonEmptyString.make(slug) : null,
    promptSummary: promptSummary ? TrimmedNonEmptyString.make(promptSummary) : null,
    inheritedFromParent: recordedSessionId !== null && recordedSessionId !== parentSessionId,
    messageCount,
    lastActiveAt: lastTimestamp ?? toIsoTimestamp(undefined, mtimeMs),
    previewMessages,
  };
}

async function readCodexSessionMeta(filePath: string): Promise<{
  id: string | null;
  forkedFromId: string | null;
  historyBaseId: string | null;
  subagentParentId: string | null;
  subagentKind: string | null;
  firstPrompt: string | null;
  firstTimestamp: string | null;
}> {
  let id: string | null = null;
  let forkedFromId: string | null = null;
  let historyBaseId: string | null = null;
  let subagentParentId: string | null = null;
  let subagentKind: string | null = null;
  let firstPrompt: string | null = null;
  let firstTimestamp: string | null = null;

  await forEachJsonlLine(filePath, (rec, idx) => {
    if (rec.type === "session_meta" && typeof rec.payload === "object" && rec.payload !== null) {
      const pl = rec.payload as Record<string, unknown>;
      if (typeof pl.id === "string" && pl.id.trim().length > 0) id = pl.id.trim();
      else if (typeof pl.session_id === "string" && pl.session_id.trim().length > 0) id = pl.session_id.trim();
      if (typeof pl.forked_from_id === "string" && pl.forked_from_id.trim().length > 0) {
        forkedFromId = pl.forked_from_id.trim();
      }
      if (typeof pl.history_base === "object" && pl.history_base !== null) {
        const hb = pl.history_base as Record<string, unknown>;
        if (typeof hb.thread_id === "string" && hb.thread_id.trim().length > 0) {
          historyBaseId = hb.thread_id.trim();
        }
      }
      if (typeof pl.source === "object" && pl.source !== null) {
        const src = pl.source as Record<string, unknown>;
        const sub = (src.subagent ?? src.subAgent) as unknown;
        if (typeof sub === "string") {
          subagentKind = sub;
        } else if (typeof sub === "object" && sub !== null) {
          const ts = (sub as Record<string, unknown>).thread_spawn as Record<string, unknown> | undefined;
          if (ts && typeof ts.parent_thread_id === "string") {
            subagentParentId = ts.parent_thread_id.trim();
            subagentKind = "thread_spawn";
          } else {
            subagentKind = "subagent";
          }
        }
      }
    }
    if (firstPrompt === null && rec.type === "event_msg" && typeof rec.payload === "object" && rec.payload !== null) {
      const pl = rec.payload as Record<string, unknown>;
      if (pl.type === "user_message" && typeof pl.message === "string") {
        const t = truncatePreview(pl.message);
        if (t.length > 0 && !t.startsWith("<")) {
          firstPrompt = t;
          firstTimestamp = toIsoTimestamp(rec.timestamp, null);
        }
      }
    }
    if (firstPrompt !== null && idx >= 15) return false;
  });

  return { id, forkedFromId, historyBaseId, subagentParentId, subagentKind, firstPrompt, firstTimestamp };
}

export const computeSessionLineage = Effect.fn("AgentSessionLineage.compute")(function* (input: {
  readonly provider: "claudeAgent" | "codex" | "pi";
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerSessionId: string;
  readonly transcripts: ReadonlyArray<LineageTranscriptRef>;
  readonly buildNode: LineageNodeBuilder;
  readonly codexRolloutIdPattern: RegExp;
  readonly importedThreadBySessionKey: ReadonlyMap<string, ThreadId>;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  if (input.provider === "claudeAgent") {
    const target = input.transcripts.find(
      (t) => path.basename(t.filePath, ".jsonl") === input.providerSessionId,
    );
    if (!target) {
      return {
        current: null,
        ancestors: [],
        parent: null,
        children: [],
        descendants: [],
        siblings: [],
        subagents: [],
        titleHistory: [],
      };
    }

    const current = yield* input.buildNode(target);
    const { parentSessionId, titleHistory } = yield* Effect.promise(() =>
      inspectClaudeMainFile(target.filePath, input.providerSessionId, target.mtimeMs),
    );

    const bySessionId = new Map<string, LineageTranscriptRef>();
    for (const t of input.transcripts) {
      bySessionId.set(path.basename(t.filePath, ".jsonl"), t);
    }

    // Build direct-parent graph for all sessions in the same Claude project directory
    const targetDir = path.dirname(target.filePath);
    const sameDirTranscripts = input.transcripts.filter(
      (t) => path.dirname(t.filePath) === targetDir && t.filePath !== target.filePath,
    );
    const parentOf = new Map<string, string | null>([[input.providerSessionId, parentSessionId]]);
    for (const candidate of sameDirTranscripts) {
      const candidateId = path.basename(candidate.filePath, ".jsonl");
      const candidateParent = yield* Effect.promise(() =>
        readClaudeDirectParent(candidate.filePath, candidateId),
      );
      parentOf.set(candidateId, candidateParent);
    }
    const { ancestors, parent, children, descendants, siblings } = yield* buildLineageHierarchy({
      currentSessionId: input.providerSessionId,
      parentOf,
      bySessionId,
      buildNode: input.buildNode,
    });

    // Scan <sessionId>/subagents/*.jsonl
    const subagentsDir = path.join(targetDir, input.providerSessionId, "subagents");
    const subagentEntries = yield* fileSystem
      .readDirectory(subagentsDir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const subagents: Array<AgentSessionSubagentItem> = [];
    for (const entry of subagentEntries.filter((e) => e.endsWith(".jsonl")).slice(0, MAX_SUBAGENT_FILES)) {
      const subPath = path.join(subagentsDir, entry);
      const stats = yield* fileSystem.stat(subPath).pipe(Effect.option);
      const subMtimeMs =
        Option.isSome(stats) && Option.isSome(stats.value.mtime)
          ? stats.value.mtime.value.getTime()
          : null;
      const fallbackAgentId = entry.replace(/^agent-/, "").replace(/\.jsonl$/, "");
      subagents.push(
        yield* Effect.promise(() =>
          inspectSubagentJsonl(subPath, fallbackAgentId, input.providerSessionId, subMtimeMs),
        ),
      );
    }
    subagents.sort((a, b) => {
      if (a.inheritedFromParent !== b.inheritedFromParent) {
        return a.inheritedFromParent ? 1 : -1;
      }
      return (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? "");
    });

    return { current, ancestors, parent, children, descendants, siblings, subagents, titleHistory };
  }

  if (input.provider === "codex") {
    const matchesCodexId = (filePath: string) => {
      const m = input.codexRolloutIdPattern.exec(filePath);
      return m?.[2] ?? m?.[1] ?? path.basename(filePath, ".jsonl");
    };
    const target = input.transcripts.find((t) => matchesCodexId(t.filePath) === input.providerSessionId);
    if (!target) {
      return {
        current: null,
        ancestors: [],
        parent: null,
        children: [],
        descendants: [],
        siblings: [],
        subagents: [],
        titleHistory: [],
      };
    }

    const current = yield* input.buildNode(target);
    const meta = yield* Effect.promise(() => readCodexSessionMeta(target.filePath));
    const parentSessionId = meta.forkedFromId ?? meta.historyBaseId;

    const byCodexId = new Map<string, LineageTranscriptRef>();
    for (const t of input.transcripts) {
      byCodexId.set(matchesCodexId(t.filePath), t);
    }
    const parentOf = new Map<string, string | null>([[input.providerSessionId, parentSessionId]]);
    for (const candidate of input.transcripts) {
      if (candidate.filePath === target.filePath) continue;
      const cid = matchesCodexId(candidate.filePath);
      const cMeta = yield* Effect.promise(() => readCodexSessionMeta(candidate.filePath));
      parentOf.set(cid, cMeta.forkedFromId ?? cMeta.historyBaseId);
    }
    const { ancestors, parent, children, descendants, siblings } = yield* buildLineageHierarchy({
      currentSessionId: input.providerSessionId,
      parentOf,
      bySessionId: byCodexId,
      buildNode: input.buildNode,
    });

    // Read Codex session_index.jsonl rename history
    const titleHistory: Array<AgentSessionTitleChange> = [];
    if (meta.firstPrompt) {
      titleHistory.push({
        source: "first_prompt",
        title: TrimmedNonEmptyString.make(
          meta.firstPrompt.length > 80 ? `${meta.firstPrompt.slice(0, 77)}...` : meta.firstPrompt,
        ),
        timestamp: meta.firstTimestamp,
      });
    }
    const indexPath = path.join(target.homePath, "session_index.jsonl");
    yield* Effect.promise(() =>
      forEachJsonlLine(indexPath, (rec) => {
        if (rec.id !== input.providerSessionId || typeof rec.thread_name !== "string") return;
        const name = rec.thread_name.trim();
        if (name.length === 0) return;
        const prev = titleHistory.at(-1);
        if (prev && prev.title === name) return;
        titleHistory.push({
          source: "codex_index",
          title: TrimmedNonEmptyString.make(name),
          timestamp: toIsoTimestamp(rec.updated_at, null),
        });
      }),
    ).pipe(Effect.ignore);

    return { current, ancestors, parent, children, descendants, siblings, subagents: [], titleHistory };
  }

  return {
    current: null,
    ancestors: [],
    parent: null,
    children: [],
    descendants: [],
    siblings: [],
    subagents: [],
    titleHistory: [],
  };
});
