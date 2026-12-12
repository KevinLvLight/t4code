import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  TrimmedNonEmptyString,
  type AgentSessionLineageNode,
  type AgentSessionLineageResult,
  type AgentSessionSource,
  type AgentSessionSubagentItem,
  type AgentSessionTitleChange,
  type ProviderInstanceId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import {
  ArrowUpRightIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CornerUpLeftIcon,
  GitBranchIcon,
  GitForkIcon,
  HistoryIcon,
  Loader2Icon,
  LocateFixedIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import { useCallback, useContext, useMemo, useState } from "react";

import { requestSidebarSessionLocate } from "~/components/sidebar/sidebarLocate";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  agentSessionForkSession,
  agentSessionGetLineage,
  agentSessionImportSession,
  agentSessionListTree,
} from "~/state/agentSessions";
import { useQuietThreadProjection, useQuietThreadShell } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";
import { requestScrollToForkPoint } from "./forkPointScroll";

interface SessionLineagePanelProps {
  readonly threadRef: ScopedThreadRef;
}

type NonEmptyStr = typeof TrimmedNonEmptyString.Type;

type ProjectionProviderThreads = NonNullable<
  ReturnType<typeof useQuietThreadProjection>
>["projection"]["providerThreads"];

export function resolveSessionIdentity(
  threadId: ThreadId,
  providerThreads: ProjectionProviderThreads | undefined,
  activeProviderThreadId: string | null | undefined,
): {
  readonly provider: AgentSessionSource;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerSessionId: NonEmptyStr;
} | null {
  const providerThread =
    providerThreads?.find((pt) => pt.id === activeProviderThreadId && pt.nativeThreadRef != null) ??
    providerThreads?.find((pt) => pt.nativeThreadRef != null) ??
    providerThreads?.[0];
  const nativeRef = providerThread?.nativeThreadRef;
  if (
    nativeRef &&
    (nativeRef.driver === "claudeAgent" || nativeRef.driver === "codex" || nativeRef.driver === "pi") &&
    nativeRef.nativeId !== null &&
    nativeRef.nativeId.trim().length > 0
  ) {
    return {
      provider: nativeRef.driver as AgentSessionSource,
      providerInstanceId: providerThread.providerInstanceId,
      providerSessionId: nativeRef.nativeId as NonEmptyStr,
    };
  }
  if (threadId.startsWith("import:")) {
    const rest = threadId.slice("import:".length);
    const sep = rest.indexOf(":");
    if (sep > 0) {
      const instanceId = rest.slice(0, sep);
      const sessionId = rest.slice(sep + 1);
      const driver: AgentSessionSource = instanceId.startsWith("codex")
        ? "codex"
        : instanceId.startsWith("pi")
          ? "pi"
          : "claudeAgent";
      if (sessionId.trim().length > 0) {
        return {
          provider: driver,
          providerInstanceId: instanceId as ProviderInstanceId,
          providerSessionId: sessionId as NonEmptyStr,
        };
      }
    }
  }
  return null;
}

function formatShortTime(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function titleSourceLabel(source: AgentSessionTitleChange["source"]): string {
  switch (source) {
    case "first_prompt":
      return "首条消息";
    case "ai_title":
      return "AI 自动命名";
    case "custom_title":
      return "手动重命名";
    case "codex_index":
      return "Codex 标题";
  }
}

export function SessionLineagePanel({ threadRef }: SessionLineagePanelProps) {
  const navigate = useNavigate();
  const registry = useContext(RegistryContext);
  const shell = useQuietThreadShell(threadRef);
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const identity = useMemo(
    () =>
      resolveSessionIdentity(
        threadRef.threadId,
        projection?.providerThreads,
        projection?.thread.activeProviderThreadId,
      ),
    [projection?.providerThreads, projection?.thread.activeProviderThreadId, threadRef.threadId],
  );

  const lineageAtom = useMemo(
    () =>
      identity
        ? agentSessionGetLineage({
            environmentId: threadRef.environmentId,
            input: {
              provider: identity.provider,
              providerInstanceId: identity.providerInstanceId,
              providerSessionId: identity.providerSessionId,
            },
          })
        : null,
    [identity, threadRef.environmentId],
  );

  const lineageResult = useAtomValue(
    lineageAtom ??
      agentSessionGetLineage({
        environmentId: threadRef.environmentId,
        input: {
          provider: "claudeAgent",
          providerInstanceId: "claudeAgent" as ProviderInstanceId,
          providerSessionId: "__none__" as NonEmptyStr,
        },
      }),
  );

  const data: AgentSessionLineageResult | null = lineageAtom
    ? AsyncResult.getOrElse(lineageResult, () => null)
    : null;
  const isLoading = lineageAtom !== null && (lineageResult.waiting || lineageResult._tag === "Initial");

  const importSession = useAtomCommand(agentSessionImportSession);
  const forkSession = useAtomCommand(agentSessionForkSession);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [forking, setForking] = useState(false);
  const [expandedSubagents, setExpandedSubagents] = useState<ReadonlySet<string>>(() => new Set());
  const [showInherited, setShowInherited] = useState(false);

  const handleRefresh = useCallback(() => {
    if (lineageAtom) {
      registry.refresh(lineageAtom);
    }
  }, [lineageAtom, registry]);

  const handleOpenNode = useCallback(
    async (node: AgentSessionLineageNode) => {
      if (openingId !== null) return;
      if (node.importedThreadId) {
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(threadRef.environmentId, node.importedThreadId),
          ),
        });
        return;
      }
      setOpeningId(node.providerSessionId);
      try {
        const result = await importSession({
          environmentId: threadRef.environmentId,
          input: {
            projectPath: node.projectPath,
            worktreePath: node.worktreePath ?? null,
            branch: node.branch ?? null,
            provider: node.provider,
            providerInstanceId: node.providerInstanceId,
            providerSessionId: node.providerSessionId,
          },
        });
        if (result._tag === "Success") {
          handleRefresh();
          registry.refresh(
            agentSessionListTree({ environmentId: threadRef.environmentId, input: {} }),
          );
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(
              scopeThreadRef(threadRef.environmentId, result.value.threadId),
            ),
          });
        }
      } finally {
        setOpeningId((cur) => (cur === node.providerSessionId ? null : cur));
      }
    },
    [handleRefresh, importSession, navigate, openingId, registry, threadRef.environmentId],
  );

  const handleJumpToForkPoint = useCallback(
    async (node: AgentSessionLineageNode) => {
      if (!node.forkedFromSessionId || !data) return;
      const parentNode = data.tree.find(
        (candidate) => candidate.providerSessionId === node.forkedFromSessionId,
      );
      if (!parentNode) return;
      if (parentNode.importedThreadId) {
        requestScrollToForkPoint({
          threadId: parentNode.importedThreadId,
          providerSessionId: parentNode.providerSessionId,
          summary: node.forkPointSummary ?? null,
          timestamp: node.forkPointTimestamp ?? null,
        });
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(threadRef.environmentId, parentNode.importedThreadId),
          ),
        });
        return;
      }
      if (openingId !== null) return;
      setOpeningId(parentNode.providerSessionId);
      try {
        const result = await importSession({
          environmentId: threadRef.environmentId,
          input: {
            projectPath: parentNode.projectPath,
            worktreePath: parentNode.worktreePath ?? null,
            branch: parentNode.branch ?? null,
            provider: parentNode.provider,
            providerInstanceId: parentNode.providerInstanceId,
            providerSessionId: parentNode.providerSessionId,
          },
        });
        if (result._tag === "Success") {
          requestScrollToForkPoint({
            threadId: result.value.threadId,
            providerSessionId: parentNode.providerSessionId,
            summary: node.forkPointSummary ?? null,
            timestamp: node.forkPointTimestamp ?? null,
          });
          registry.refresh(
            agentSessionListTree({ environmentId: threadRef.environmentId, input: {} }),
          );
          if (lineageAtom) {
            registry.refresh(lineageAtom);
          }
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(
              scopeThreadRef(threadRef.environmentId, result.value.threadId),
            ),
          });
        }
      } finally {
        setOpeningId((current) => (current === parentNode.providerSessionId ? null : current));
      }
    },
    [
      data,
      importSession,
      lineageAtom,
      navigate,
      openingId,
      registry,
      threadRef.environmentId,
    ],
  );

  const handleForkCurrent = useCallback(async () => {
    if (forking || !identity || !data?.current) return;
    setForking(true);
    try {
      const result = await forkSession({
        environmentId: threadRef.environmentId,
        input: {
          provider: identity.provider,
          providerInstanceId: identity.providerInstanceId,
          providerSessionId: TrimmedNonEmptyString.make(identity.providerSessionId),
          projectPath: data.current.projectPath,
          worktreePath: data.current.worktreePath ?? null,
          branch: data.current.branch ?? null,
        },
      });
      if (result._tag === "Success") {
        handleRefresh();
        registry.refresh(
          agentSessionListTree({ environmentId: threadRef.environmentId, input: {} }),
        );
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(threadRef.environmentId, result.value.threadId),
          ),
        });
      }
    } finally {
      setForking(false);
    }
  }, [data?.current, forkSession, forking, handleRefresh, identity, navigate, registry, threadRef.environmentId]);

  const handleLocateNode = useCallback(
    (target: {
      readonly provider: AgentSessionSource;
      readonly providerInstanceId: ProviderInstanceId;
      readonly providerSessionId: string;
      readonly importedThreadId: ThreadId | null;
    }) => {
      requestSidebarSessionLocate({
        environmentId: threadRef.environmentId,
        provider: target.provider,
        providerInstanceId: target.providerInstanceId,
        providerSessionId: target.providerSessionId,
        importedThreadId: target.importedThreadId,
      });
    },
    [threadRef.environmentId],
  );

  const toggleSubagent = useCallback((agentId: string) => {
    setExpandedSubagents((prev) => {
      const next = new Set(prev);
      if (next.has(agentId)) next.delete(agentId);
      else next.add(agentId);
      return next;
    });
  }, []);

  if (!identity) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
        <GitForkIcon className="size-5 opacity-60" />
        <p className="font-medium text-foreground/80">暂无关联的本地 CLI 会话脉络</p>
        <p className="max-w-60 text-[11px] leading-relaxed">
          当前线程尚未绑定 Claude Code 或 Codex 的本地会话文件。
        </p>
      </div>
    );
  }

  const spawnedSubagents = data?.subagents.filter((s) => !s.inheritedFromParent) ?? [];
  const inheritedSubagents = data?.subagents.filter((s) => s.inheritedFromParent) ?? [];

  return (
    <div className="flex h-full flex-col overflow-y-auto px-3.5 py-3 text-xs">
      {/* Header */}
      <div className="mb-3 flex items-center justify-between gap-2 border-b border-border/60 pb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            <GitForkIcon className="size-3.5" />
            <span>会话脉络</span>
          </div>
          <div className="mt-1 truncate text-sm font-medium text-foreground">
            {data?.current?.title ?? shell?.title ?? identity.providerSessionId.slice(0, 12)}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="rounded bg-muted px-1 py-0.5 font-mono text-[10px]">
              {identity.provider === "claudeAgent" ? "Claude" : identity.provider}
            </span>
            <span className="font-mono">{identity.providerSessionId.slice(0, 8)}</span>
            {data?.current?.branch ? (
              <span className="inline-flex items-center gap-0.5 truncate">
                <GitBranchIcon className="size-2.5 shrink-0" />
                {data.current.branch}
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          title="刷新会话脉络"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <RefreshCwIcon className={cn("size-3.5", isLoading && "animate-spin")} />
        </button>
      </div>

      {isLoading && !data ? (
        <div className="flex flex-1 items-center justify-center gap-2 py-8 text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
          <span>正在解析本地会话关系...</span>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {/* 1. Lineage Tree */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>1. 血缘树（Fork / 派生）</span>
              {data && data.tree.length > 0 ? <span>共 {data.tree.length} 个</span> : null}
            </div>
            <div className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-card/40 p-2.5">
              {(data && data.tree.length > 0
                ? data.tree
                : [
                    {
                      provider: identity.provider,
                      providerInstanceId: identity.providerInstanceId,
                      providerSessionId: identity.providerSessionId,
                      title: data?.current?.title ?? shell?.title ?? identity.providerSessionId,
                      projectPath: data?.current?.projectPath ?? "",
                      worktreePath: data?.current?.worktreePath ?? null,
                      branch: data?.current?.branch ?? null,
                      lastActiveAt: data?.current?.lastActiveAt ?? null,
                      messageCount: data?.current?.messageCount ?? 0,
                      importedThreadId: threadRef.threadId,
                      parentSessionId: null,
                      depth: 0,
                    },
                  ]
              ).map((treeNode) => {
                const isCurrent = treeNode.providerSessionId === identity.providerSessionId;
                return (
                  <div
                    key={treeNode.providerSessionId}
                    style={{ marginLeft: `${treeNode.depth * 10}px` }}
                    className={cn(
                      treeNode.depth > 0 &&
                        (isCurrent
                          ? "border-l-2 border-primary/40 pl-2"
                          : "border-l border-border/60 pl-2"),
                    )}
                  >
                    {isCurrent ? (
                      <div className="flex items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/8 px-2.5 py-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-primary/15 px-1 py-0.5 text-[10px] font-medium text-primary">
                              当前
                            </span>
                            <span className="truncate font-medium text-foreground">
                              {treeNode.title}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground">
                            <span className="font-mono">{treeNode.providerSessionId.slice(0, 8)}</span>
                            <span>{treeNode.messageCount} 条消息</span>
                          </div>
                          {treeNode.forkedFromSessionId ? (
                            <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground/90">
                              <span className="truncate">
                                分叉点:{" "}
                                {treeNode.forkPointSummary ??
                                  treeNode.forkedFromMessageUuid?.slice(0, 8) ??
                                  treeNode.forkedFromSessionId.slice(0, 8)}
                              </span>
                              {treeNode.forkPointTimestamp ? (
                                <span className="shrink-0 text-muted-foreground/70">
                                  · {formatShortTime(treeNode.forkPointTimestamp)}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {treeNode.forkedFromSessionId ? (
                            <button
                              type="button"
                              title="跳转到父会话的分叉位置"
                              onClick={() => void handleJumpToForkPoint(treeNode)}
                              className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-1 text-[10px] font-medium text-primary hover:bg-primary/10"
                            >
                              <CornerUpLeftIcon className="size-3" />
                              <span>父级位置</span>
                            </button>
                          ) : null}
                          {identity.provider === "claudeAgent" && data?.current ? (
                            <button
                              type="button"
                              disabled={forking}
                              title="从当前会话创建原生 Fork 分支"
                              onClick={() => void handleForkCurrent()}
                              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                            >
                              {forking ? (
                                <Loader2Icon className="size-3 animate-spin" />
                              ) : (
                                <GitForkIcon className="size-3" />
                              )}
                              <span>Fork</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            title="在左侧工作区树中定位"
                            onClick={() =>
                              handleLocateNode({
                                provider: identity.provider,
                                providerInstanceId: identity.providerInstanceId,
                                providerSessionId: identity.providerSessionId,
                                importedThreadId: threadRef.threadId,
                              })
                            }
                            className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                          >
                            <LocateFixedIcon className="size-3" />
                            <span>定位</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <LineageNodeCard
                        badge={
                          treeNode.depth === 0
                            ? "根会话"
                            : treeNode.depth === 1
                              ? "Fork"
                              : `L${treeNode.depth} Fork`
                        }
                        node={treeNode}
                        opening={openingId === treeNode.providerSessionId}
                        onLocate={() => handleLocateNode(treeNode)}
                        onJumpToForkPoint={
                          treeNode.forkedFromSessionId
                            ? () => void handleJumpToForkPoint(treeNode)
                            : undefined
                        }
                        onOpen={() => void handleOpenNode(treeNode)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* 2. Subagents */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <BotIcon className="size-3.5" />
                2. 子 Agent
              </span>
              <span>共 {data?.subagents.length ?? 0} 个</span>
            </div>

            {data && data.subagents.length === 0 ? (
              <div className="rounded-lg border border-border/60 bg-card/30 px-3 py-2.5 text-[11px] text-muted-foreground">
                暂无本地子 Agent 记录
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {spawnedSubagents.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="px-0.5 text-[10px] font-medium text-foreground/75">
                      本会话派生 ({spawnedSubagents.length})
                    </div>
                    {spawnedSubagents.map((sub) => (
                      <SubagentCard
                        key={sub.agentId}
                        item={sub}
                        expanded={expandedSubagents.has(sub.agentId)}
                        onToggle={() => toggleSubagent(sub.agentId)}
                      />
                    ))}
                  </div>
                ) : null}

                {inheritedSubagents.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowInherited((v) => !v)}
                      className="flex items-center gap-1 px-0.5 text-left text-[10px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      {showInherited ? (
                        <ChevronDownIcon className="size-3" />
                      ) : (
                        <ChevronRightIcon className="size-3" />
                      )}
                      <span>Fork 继承自父会话 ({inheritedSubagents.length})</span>
                    </button>
                    {showInherited
                      ? inheritedSubagents.map((sub) => (
                          <SubagentCard
                            key={sub.agentId}
                            item={sub}
                            expanded={expandedSubagents.has(sub.agentId)}
                            onToggle={() => toggleSubagent(sub.agentId)}
                          />
                        ))
                      : null}
                  </div>
                ) : null}
              </div>
            )}
          </section>

          {/* 3. Title History */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <HistoryIcon className="size-3.5" />
                3. 重命名轨迹
              </span>
              <span>共 {data?.titleHistory.length ?? 0} 次</span>
            </div>

            {data && data.titleHistory.length > 0 ? (
              <ol className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-card/40 p-2.5">
                {data.titleHistory.map((entry, index) => {
                  const isLatest = index === data.titleHistory.length - 1;
                  return (
                    <li
                      key={`${entry.source}-${index}`}
                      className="flex items-start gap-2 text-[11px]"
                    >
                      <span
                        className={cn(
                          "mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold",
                          isLatest
                            ? "bg-primary/20 text-primary"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                          <span className="inline-flex items-center gap-0.5">
                            {entry.source === "ai_title" ? (
                              <SparklesIcon className="size-2.5" />
                            ) : null}
                            {titleSourceLabel(entry.source)}
                          </span>
                          {entry.timestamp ? (
                            <span>· {formatShortTime(entry.timestamp)}</span>
                          ) : null}
                          {isLatest ? (
                            <span className="text-primary">（当前）</span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 break-words text-foreground/90">{entry.title}</div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className="rounded-lg border border-border/60 bg-card/30 px-3 py-2.5 text-[11px] text-muted-foreground">
                暂无标题变更记录
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function LineageNodeCard(props: {
  readonly badge: string;
  readonly node: AgentSessionLineageNode;
  readonly opening: boolean;
  readonly onLocate: () => void;
  readonly onJumpToForkPoint?: (() => void) | undefined;
  readonly onOpen: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-background/60 px-2.5 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-medium text-muted-foreground">
            {props.badge}
          </span>
          <span className="truncate font-medium text-foreground">{props.node.title}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground">
          <span className="font-mono">{props.node.providerSessionId.slice(0, 8)}</span>
          {props.node.lastActiveAt ? <span>{formatShortTime(props.node.lastActiveAt)}</span> : null}
        </div>
        {props.node.forkedFromSessionId ? (
          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground/85">
            <span className="truncate">
              分叉点:{" "}
              {props.node.forkPointSummary ??
                props.node.forkedFromMessageUuid?.slice(0, 8) ??
                props.node.forkedFromSessionId.slice(0, 8)}
            </span>
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {props.onJumpToForkPoint ? (
          <button
            type="button"
            title="跳转到父会话的分叉位置"
            onClick={props.onJumpToForkPoint}
            className="inline-flex items-center gap-0.5 rounded px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <CornerUpLeftIcon className="size-3" />
          </button>
        ) : null}
        <button
          type="button"
          title="在左侧工作区树中定位"
          onClick={props.onLocate}
          className="inline-flex items-center gap-0.5 rounded px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <LocateFixedIcon className="size-3" />
          <span>定位</span>
        </button>
        <button
          type="button"
          disabled={props.opening}
          onClick={props.onOpen}
          title={props.node.importedThreadId ? "打开会话" : "恢复到左侧并打开"}
          className="inline-flex items-center gap-0.5 rounded px-1.5 py-1 text-[10px] font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
        >
          {props.opening ? (
            <Loader2Icon className="size-3 animate-spin" />
          ) : (
            <>
              <span>{props.node.importedThreadId ? "打开" : "恢复"}</span>
              <ArrowUpRightIcon className="size-3" />
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function SubagentCard(props: {
  readonly item: AgentSessionSubagentItem;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <div className="rounded-lg border border-border/60 bg-card/40">
      <button
        type="button"
        onClick={props.onToggle}
        className="flex w-full items-start justify-between gap-2 px-2.5 py-2 text-left hover:bg-accent/40"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                props.item.inheritedFromParent ? "bg-muted-foreground/50" : "bg-emerald-500",
              )}
            />
            <span className="truncate font-medium text-foreground">
              {props.item.slug ?? `agent-${props.item.agentId.slice(0, 8)}`}
            </span>
            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
              {props.item.agentId.slice(0, 8)}
            </span>
          </div>
          {props.item.promptSummary ? (
            <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
              {props.item.promptSummary}
            </p>
          ) : null}
          <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground/80">
            <span>{props.item.messageCount} 条消息</span>
            {props.item.lastActiveAt ? (
              <span>· {formatShortTime(props.item.lastActiveAt)}</span>
            ) : null}
          </div>
        </div>
        <span className="mt-0.5 shrink-0 text-muted-foreground">
          {props.expanded ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </span>
      </button>

      {props.expanded && props.item.previewMessages.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t border-border/50 bg-background/50 px-2.5 py-2">
          {props.item.previewMessages.map((msg, idx) => (
            <div key={idx} className="text-[11px] leading-relaxed">
              <span className="mr-1 font-semibold text-muted-foreground">
                {msg.role === "user" ? "User:" : "Asst:"}
              </span>
              <span className="text-foreground/90">{msg.text}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
