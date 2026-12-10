import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { AgentSessionListTreeResult, EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AsyncResult } from "effect/reactivity";
import {
  ChevronRightIcon,
  FolderIcon,
  GitBranchIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  agentSessionDismissSession,
  agentSessionImportSession,
  agentSessionListTree,
} from "../../state/agentSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { useUiStateStore } from "../../uiStateStore";
import {
  buildWorkspaceTree,
  type WorkspaceTreeProjectNode,
  type WorkspaceTreeSessionItem,
  type WorkspaceTreeWorktreeNode,
} from "./SidebarWorkspaceTree.logic";

interface SidebarWorkspaceTreeProps {
  readonly environmentId: EnvironmentId | null;
  readonly projectGroups: readonly SidebarProjectSnapshot[];
  readonly threads: readonly EnvironmentThreadShell[];
  readonly searchQuery?: string;
  readonly renderT3ThreadRow: (
    thread: EnvironmentThreadShell,
    parentRowId: string,
  ) => ReactNode;
  readonly onNavigateToThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onNewThreadInWorktree: (
    project: WorkspaceTreeProjectNode,
    worktree: WorkspaceTreeWorktreeNode,
  ) => void;
}

export function SidebarWorkspaceTree({
  environmentId,
  projectGroups,
  threads,
  searchQuery = "",
  renderT3ThreadRow,
  onNavigateToThread,
  onNewThreadInWorktree,
}: SidebarWorkspaceTreeProps) {
  const registry = useContext(RegistryContext);
  const treeAtom = useMemo(
    () => (environmentId ? agentSessionListTree({ environmentId, input: {} }) : null),
    [environmentId],
  );
  const treeResult = useAtomValue(treeAtom ?? agentSessionListTree({ environmentId: "" as EnvironmentId, input: {} }));
  const nativeTree: AgentSessionListTreeResult | null =
    environmentId && treeAtom ? AsyncResult.getOrElse(treeResult, () => null) : null;
  const isScanning = environmentId !== null && (treeResult.waiting || treeResult._tag === "Initial");

  const importSession = useAtomCommand(agentSessionImportSession);
  const dismissSession = useAtomCommand(agentSessionDismissSession);
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [dismissingKey, setDismissingKey] = useState<string | null>(null);

  const projectExpandedById = useUiStateStore((s) => s.projectExpandedById);
  const setProjectExpanded = useUiStateStore((s) => s.setProjectExpanded);
  const worktreeExpandedByKey = useUiStateStore((s) => s.worktreeExpandedByKey);
  const setWorktreeExpanded = useUiStateStore((s) => s.setWorktreeExpanded);

  const refreshTree = useCallback(() => {
    if (treeAtom) {
      registry.refresh(treeAtom);
    }
  }, [registry, treeAtom]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh local CLI sessions when window regains focus
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleFocus = () => refreshTree();
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [refreshTree]);

  const treeNodes = useMemo(
    () =>
      buildWorkspaceTree({
        environmentId,
        projectGroups,
        threads,
        nativeTree,
        searchQuery,
      }),
    [environmentId, nativeTree, projectGroups, searchQuery, threads],
  );

  const handleOpenNativeSession = useCallback(
    async (item: Extract<WorkspaceTreeSessionItem, { readonly kind: "native" }>) => {
      if (!environmentId || importingKey !== null) return;
      setImportingKey(item.key);
      try {
        const result = await importSession({
          environmentId,
          input: {
            projectPath: item.projectPath,
            worktreePath: item.worktreePath === item.projectPath ? null : item.worktreePath,
            branch: item.branch,
            provider: item.summary.provider,
            providerInstanceId: item.summary.providerInstanceId,
            providerSessionId: item.summary.providerSessionId,
          },
        });
        if (result._tag === "Success") {
          refreshTree();
          onNavigateToThread(environmentId, result.value.threadId);
        }
      } finally {
        setImportingKey((current) => (current === item.key ? null : current));
      }
    },
    [environmentId, importSession, importingKey, onNavigateToThread, refreshTree],
  );

  const handleDismissNativeSession = useCallback(
    async (
      event: React.MouseEvent,
      item: Extract<WorkspaceTreeSessionItem, { readonly kind: "native" }>,
    ) => {
      event.stopPropagation();
      event.preventDefault();
      if (!environmentId || dismissingKey !== null) return;
      setDismissingKey(item.key);
      try {
        const result = await dismissSession({
          environmentId,
          input: {
            provider: item.summary.provider,
            providerInstanceId: item.summary.providerInstanceId,
            providerSessionId: item.summary.providerSessionId,
            dismissed: true,
          },
        });
        if (result._tag === "Success") {
          refreshTree();
        }
      } finally {
        setDismissingKey((current) => (current === item.key ? null : current));
      }
    },
    [dismissSession, dismissingKey, environmentId, refreshTree],
  );

  if (treeNodes.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1 px-1 py-1">
      <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/75">
        <span>Workspaces</span>
        <button
          type="button"
          onClick={refreshTree}
          title="Scan local CLI sessions"
          className="inline-flex size-5 items-center justify-center rounded hover:bg-accent/60 hover:text-foreground"
        >
          <RefreshCwIcon className={cn("size-3", isScanning && "animate-spin")} />
        </button>
      </div>

      {treeNodes.map((project) => {
        const projectRowId = `ws-project:${project.key}`;
        const projectExpanded = projectExpandedById[project.key] ?? true;

        return (
          <div key={project.key} className="flex flex-col">
            <button
              type="button"
              data-sidebar-row={projectRowId}
              onClick={() => setProjectExpanded(project.key, !projectExpanded)}
              className="group flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs font-medium text-foreground/90 hover:bg-accent/50"
            >
              <ChevronRightIcon
                className={cn(
                  "size-3.5 shrink-0 text-muted-foreground transition-transform",
                  projectExpanded && "rotate-90",
                )}
              />
              <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{project.title}</span>
              <span className="text-[10px] text-muted-foreground/70">
                {project.worktrees.reduce((sum, wt) => sum + wt.sessions.length, 0)}
              </span>
            </button>

            {projectExpanded && (
              <div className="ml-2.5 flex flex-col border-l border-border/50 pl-1.5">
                {project.worktrees.map((worktree) => {
                  const wtRowId = `ws-worktree:${worktree.key}`;
                  const wtExpanded = worktreeExpandedByKey[worktree.key] ?? true;

                  return (
                    <div key={worktree.key} className="flex flex-col">
                      <div className="group/wt flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-accent/40">
                        <button
                          type="button"
                          data-sidebar-row={wtRowId}
                          data-sidebar-parent={projectRowId}
                          onClick={() => setWorktreeExpanded(worktree.key, !wtExpanded)}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground"
                        >
                          <ChevronRightIcon
                            className={cn(
                              "size-3 shrink-0 transition-transform",
                              wtExpanded && "rotate-90",
                            )}
                          />
                          <GitBranchIcon className="size-3 shrink-0 opacity-75" />
                          <span className="truncate">{worktree.label}</span>
                        </button>
                        <button
                          type="button"
                          title={`New session in ${worktree.label}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onNewThreadInWorktree(project, worktree);
                          }}
                          className="inline-flex size-4 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-accent group-hover/wt:opacity-100"
                        >
                          <PlusIcon className="size-3" />
                        </button>
                      </div>

                      {wtExpanded && (
                        <div className="ml-2.5 flex flex-col border-l border-border/40 pl-1.5">
                          {worktree.sessions.map((item) => {
                            if (item.kind === "t3") {
                              return renderT3ThreadRow(item.thread, wtRowId);
                            }

                            const isImporting = importingKey === item.key;
                            const isDismissing = dismissingKey === item.key;
                            return (
                              <div
                                key={item.key}
                                className="group/native relative flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                              >
                                <button
                                  type="button"
                                  data-sidebar-row={item.key}
                                  data-sidebar-parent={wtRowId}
                                  disabled={isImporting || isDismissing}
                                  onClick={() => void handleOpenNativeSession(item)}
                                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                >
                                  {isImporting ? (
                                    <Loader2Icon className="size-3 shrink-0 animate-spin" />
                                  ) : (
                                    <TerminalIcon className="size-3 shrink-0 opacity-70" />
                                  )}
                                  <span className="min-w-0 flex-1 truncate">
                                    {item.summary.title}
                                  </span>
                                  <span className="shrink-0 rounded bg-muted/70 px-1 py-0.5 text-[9px] font-medium uppercase tracking-wide text-muted-foreground">
                                    CLI
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  title="Hide from workspace list (keeps local Claude file)"
                                  disabled={isDismissing}
                                  onClick={(e) => void handleDismissNativeSession(e, item)}
                                  className="inline-flex size-4 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-accent group-hover/native:opacity-100"
                                >
                                  <XIcon className="size-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
