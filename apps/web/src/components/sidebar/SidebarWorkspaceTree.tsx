import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useParams } from "@tanstack/react-router";
import {
  ProjectId,
  TrimmedNonEmptyString,
  type AgentSessionListTreeResult,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  FolderIcon,
  GitBranchIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { readLocalApi } from "~/localApi";
import { cn } from "~/lib/utils";
import { useAppBaseName } from "../../hooks/useAppBranding";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  agentSessionDeleteNativeSession,
  agentSessionDeleteWorkspaceSessions,
  agentSessionDismissSession,
  agentSessionForkSession,
  agentSessionImportSession,
  agentSessionListTree,
} from "../../state/agentSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { useUiStateStore } from "../../uiStateStore";
import { useSidebar } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  SIDEBAR_LOCATE_EVENT,
  type SidebarSessionLocateTarget,
} from "./sidebarLocate";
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
  readonly knownThreads?: readonly EnvironmentThreadShell[];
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
  readonly onCopyPath?: (path: string) => void;
  readonly onOpenProjectSettings?: (snapshot: SidebarProjectSnapshot) => void;
  readonly onRemoveProject?: (snapshot: SidebarProjectSnapshot) => Promise<boolean>;
  readonly onWorkspaceSessionsDeleted?: (
    environmentId: EnvironmentId,
    deletedThreadIds: readonly ThreadId[],
  ) => void;
}

export function SidebarWorkspaceTree({
  environmentId,
  projectGroups,
  threads,
  knownThreads = threads,
  searchQuery = "",
  renderT3ThreadRow,
  onNavigateToThread,
  onNewThreadInWorktree,
  onCopyPath,
  onOpenProjectSettings,
  onRemoveProject,
  onWorkspaceSessionsDeleted,
}: SidebarWorkspaceTreeProps) {
  const gt = useGT();
  const m = useMessages();
  const appName = useAppBaseName();
  const registry = useContext(RegistryContext);
  const treeAtom = useMemo(
    () => (environmentId ? agentSessionListTree({ environmentId, input: {} }) : null),
    [environmentId],
  );
  const treeResult = useAtomValue(treeAtom ?? agentSessionListTree({ environmentId: "" as EnvironmentId, input: {} }));
  const nativeTree: AgentSessionListTreeResult | null =
    environmentId && treeAtom ? AsyncResult.getOrElse(treeResult, () => null) : null;
  const isScanning = environmentId !== null && (treeResult.waiting || treeResult._tag === "Initial");

  const canDeleteNative = useAtomValue(agentSessionDeleteNativeSession.permissionAtom(environmentId));
  const canDeleteWorkspaceSessions = useAtomValue(
    agentSessionDeleteWorkspaceSessions.permissionAtom(environmentId),
  );
  const importSession = useAtomCommand(agentSessionImportSession);
  const forkSession = useAtomCommand(agentSessionForkSession);
  const deleteNativeSession = useAtomCommand(agentSessionDeleteNativeSession);
  const deleteWorkspaceSessions = useAtomCommand(agentSessionDeleteWorkspaceSessions, {
    reportFailure: false,
  });
  const dismissSession = useAtomCommand(agentSessionDismissSession);
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [dismissingKey, setDismissingKey] = useState<string | null>(null);
  const [deletingScopeKey, setDeletingScopeKey] = useState<string | null>(null);
  const [pendingLocateKey, setPendingLocateKey] = useState<string | null>(null);
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const { isMobile, setOpen, setOpenMobile } = useSidebar();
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
        knownThreads,
        nativeTree,
        searchQuery,
      }),
    [environmentId, knownThreads, nativeTree, projectGroups, searchQuery, threads],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to cross-panel locate requests to reveal and highlight a session row in the sidebar
  useEffect(() => {
    if (typeof window === "undefined" || !environmentId) return;
    const handleLocate = (event: Event) => {
      const detail = (event as CustomEvent<SidebarSessionLocateTarget>).detail;
      if (!detail || detail.environmentId !== environmentId) return;
      if (isMobile) setOpenMobile(true);
      else setOpen(true);

      for (const project of treeNodes) {
        for (const worktree of project.worktrees) {
          const matched = worktree.sessions.find((item) => {
            if (item.kind === "t3") {
              return (
                (detail.importedThreadId !== null && item.thread.id === detail.importedThreadId) ||
                item.thread.id === `import:${detail.providerInstanceId}:${detail.providerSessionId}`
              );
            }
            return (
              item.summary.provider === detail.provider &&
              item.summary.providerSessionId === detail.providerSessionId
            );
          });
          if (matched) {
            setProjectExpanded(project.key, true);
            setWorktreeExpanded(worktree.key, true);
            setPendingLocateKey(matched.key);
            return;
          }
        }
      }
    };
    window.addEventListener(SIDEBAR_LOCATE_EVENT, handleLocate);
    return () => window.removeEventListener(SIDEBAR_LOCATE_EVENT, handleLocate);
  }, [environmentId, isMobile, setOpen, setOpenMobile, setProjectExpanded, setWorktreeExpanded, treeNodes]);

  // Clear locate highlight when switching to another thread
  const routeParams = useParams({ strict: false });
  const routeThreadId = (routeParams as { threadId?: string }).threadId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears ephemeral locate highlight when the active route thread changes
  useEffect(() => {
    setHighlightedKey(null);
  }, [routeThreadId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the newly expanded sidebar DOM row into view and clears its highlight timer
  useEffect(() => {
    if (!pendingLocateKey) return;
    let cancelled = false;
    let clearTimer: number | undefined;
    const raf1 = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (cancelled) return;
        const row =
          containerRef.current?.querySelector<HTMLElement>(
            `[data-sidebar-row="${CSS.escape(pendingLocateKey)}"]`,
          ) ?? null;
        if (row) {
          row.scrollIntoView({ block: "center", behavior: "smooth" });
          setHighlightedKey(pendingLocateKey);
          clearTimer = window.setTimeout(() => {
            setHighlightedKey((cur) => (cur === pendingLocateKey ? null : cur));
          }, 2000);
        }
        setPendingLocateKey(null);
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      if (clearTimer !== undefined) window.clearTimeout(clearTimer);
    };
  }, [pendingLocateKey, treeNodes]);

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

  const handleNativeContextMenu = useCallback(
    async (
      event: React.MouseEvent,
      item: Extract<WorkspaceTreeSessionItem, { readonly kind: "native" }>,
    ) => {
      event.preventDefault();
      event.stopPropagation();
      const api = readLocalApi();
      if (!api || !environmentId) return;
      const clicked = await api.contextMenu.show(
        [
          { id: "open", label: "打开会话", icon: "message-square" },
          ...(item.summary.provider === "claudeAgent"
            ? [{ id: "fork", label: "Fork 会话", icon: "git-fork" }]
            : []),
          { id: "dismiss", label: "从列表隐藏", icon: "eye-off", separatorBefore: true },
          {
            id: "delete-native",
            label: "删除本地会话文件…",
            destructive: true,
            icon: "trash-2",
            disabled: !canDeleteNative,
          },
        ],
        { x: event.clientX, y: event.clientY },
        "mouse",
      );
      if (!clicked) return;
      if (clicked === "open") {
        void handleOpenNativeSession(item);
        return;
      }
      if (clicked === "fork") {
        setImportingKey(item.key);
        try {
          const forked = await forkSession({
            environmentId,
            input: {
              provider: item.summary.provider,
              providerInstanceId: item.summary.providerInstanceId,
              providerSessionId: item.summary.providerSessionId,
              projectPath: TrimmedNonEmptyString.make(item.projectPath),
              worktreePath:
                item.worktreePath === item.projectPath
                  ? null
                  : TrimmedNonEmptyString.make(item.worktreePath),
              branch: item.branch,
            },
          });
          if (forked._tag === "Success") {
            refreshTree();
            onNavigateToThread(environmentId, forked.value.threadId);
          }
        } finally {
          setImportingKey((cur) => (cur === item.key ? null : cur));
        }
        return;
      }
      if (clicked === "dismiss") {
        void handleDismissNativeSession(event, item);
        return;
      }
      if (clicked === "delete-native") {
        const confirmed = await api.dialogs.confirm(
          `彻底删除会话 "${item.summary.title}"？\n这会永久删除本地原生会话文件（~/.claude/projects/...），无法恢复。`,
          { variant: "destructive" },
        );
        if (!confirmed) return;
        setDismissingKey(item.key);
        try {
          const res = await deleteNativeSession({
            environmentId,
            input: {
              provider: item.summary.provider,
              providerInstanceId: item.summary.providerInstanceId,
              providerSessionId: item.summary.providerSessionId,
            },
          });
          if (res._tag === "Success") {
            refreshTree();
          }
        } finally {
          setDismissingKey((cur) => (cur === item.key ? null : cur));
        }
      }
    },
    [
      canDeleteNative,
      deleteNativeSession,
      environmentId,
      forkSession,
      handleDismissNativeSession,
      handleOpenNativeSession,
      onNavigateToThread,
      refreshTree,
    ],
  );

  const runDeleteWorkspaceSessions = async (options: {
    readonly scopeKey: string;
    readonly project: WorkspaceTreeProjectNode;
    readonly worktree: WorkspaceTreeWorktreeNode | null;
  }) => {
    if (!environmentId || deletingScopeKey !== null || !canDeleteWorkspaceSessions) return;
    const api = readLocalApi();
    if (!api) return;
    const { scopeKey, project, worktree } = options;
    const sessionCount =
      worktree !== null
        ? worktree.sessions.length
        : project.worktrees.reduce((sum, wt) => sum + wt.sessions.length, 0);
    const confirmationMessage =
      worktree !== null
        ? [
            gt`Delete all sessions and local session files in worktree "${{ label: worktree.label }}" (${{ count: sessionCount }})?`,
            gt`This permanently deletes all ${{ appName }} conversation history and local native session files (~/.claude/projects/...), and cannot be undone. Worktree files on disk are kept.`,
          ].join("\n")
        : [
            gt`Delete all sessions and local session files in project "${{ title: project.title }}" (${{ count: sessionCount }})?`,
            gt`This permanently deletes all ${{ appName }} conversation history and local native session files (~/.claude/projects/...), and cannot be undone. Project files on disk are kept.`,
          ].join("\n");
    const confirmed = await api.dialogs.confirm(confirmationMessage, {
      variant: "destructive",
    });
    if (!confirmed) return;

    const projectIds = project.snapshot
      ? project.snapshot.memberProjects.map((member) => member.id)
      : project.projectId
        ? [ProjectId.make(project.projectId)]
        : undefined;
    setDeletingScopeKey(scopeKey);
    try {
      const res = await deleteWorkspaceSessions({
        environmentId,
        input: {
          projectPath: TrimmedNonEmptyString.make(project.path),
          ...(projectIds !== undefined && projectIds.length > 0 ? { projectIds } : {}),
          ...(worktree !== null
            ? {
                worktreePath: TrimmedNonEmptyString.make(worktree.path),
                isMainWorktree: worktree.isMain,
              }
            : {}),
        },
      });
      if (res._tag === "Failure") {
        const error = squashAtomCommandFailure(res);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to delete sessions`,
            description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
          }),
        );
        return;
      }
      onWorkspaceSessionsDeleted?.(environmentId, res.value.deletedThreadIds);
      refreshTree();
    } finally {
      setDeletingScopeKey((cur) => (cur === scopeKey ? null : cur));
    }
  };

  const handleProjectContextMenu = async (
    event: React.MouseEvent,
    project: WorkspaceTreeProjectNode,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const totalSessions = project.worktrees.reduce((sum, wt) => sum + wt.sessions.length, 0);
    const defaultWorktree =
      project.worktrees.find((wt) => wt.isMain) ?? project.worktrees[0] ?? null;
    const canNewThread =
      defaultWorktree !== null && (project.snapshot !== null || project.projectId !== null);
    const canDeleteAll = totalSessions > 0 || project.snapshot !== null;

    const clicked = await api.contextMenu.show(
      [
        ...(canNewThread ? [{ id: "new-thread", label: gt`New thread`, icon: "plus" }] : []),
        ...(onCopyPath ? [{ id: "copy-path", label: gt`Copy path`, icon: "copy" }] : []),
        ...(project.snapshot !== null && onOpenProjectSettings
          ? [{ id: "project-settings", label: gt`Project settings`, icon: "settings" }]
          : []),
        ...(project.snapshot !== null && onRemoveProject
          ? [
              {
                id: "remove-project",
                label: gt`Remove project`,
                destructive: true,
                icon: "folder-minus",
                separatorBefore: true,
              },
            ]
          : []),
        ...(canDeleteAll
          ? [
              {
                id: "delete-project-sessions",
                label: gt`Delete all sessions and local files…`,
                destructive: true,
                icon: "trash-2",
                disabled: !canDeleteWorkspaceSessions || deletingScopeKey !== null,
                ...(project.snapshot === null || !onRemoveProject
                  ? { separatorBefore: true }
                  : {}),
              },
            ]
          : []),
      ],
      { x: event.clientX, y: event.clientY },
      "mouse",
    );
    if (!clicked) return;
    if (clicked === "new-thread" && defaultWorktree !== null) {
      onNewThreadInWorktree(project, defaultWorktree);
      return;
    }
    if (clicked === "copy-path") {
      onCopyPath?.(project.path);
      return;
    }
    if (clicked === "project-settings" && project.snapshot !== null) {
      onOpenProjectSettings?.(project.snapshot);
      return;
    }
    if (clicked === "remove-project" && project.snapshot !== null && onRemoveProject) {
      const removed = await onRemoveProject(project.snapshot);
      if (removed) {
        refreshTree();
      }
      return;
    }
    if (clicked === "delete-project-sessions") {
      await runDeleteWorkspaceSessions({
        scopeKey: `project:${project.key}`,
        project,
        worktree: null,
      });
    }
  };

  const handleWorktreeContextMenu = async (
    event: React.MouseEvent,
    project: WorkspaceTreeProjectNode,
    worktree: WorkspaceTreeWorktreeNode,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const canNewThread = project.snapshot !== null || project.projectId !== null;
    const canDeleteAll = worktree.sessions.length > 0 || project.snapshot !== null;

    const clicked = await api.contextMenu.show(
      [
        ...(canNewThread ? [{ id: "new-thread", label: gt`New thread`, icon: "plus" }] : []),
        ...(onCopyPath ? [{ id: "copy-path", label: gt`Copy path`, icon: "copy" }] : []),
        ...(canDeleteAll
          ? [
              {
                id: "delete-worktree-sessions",
                label: gt`Delete all sessions and local files…`,
                destructive: true,
                icon: "trash-2",
                disabled: !canDeleteWorkspaceSessions || deletingScopeKey !== null,
                separatorBefore: true,
              },
            ]
          : []),
      ],
      { x: event.clientX, y: event.clientY },
      "mouse",
    );
    if (!clicked) return;
    if (clicked === "new-thread") {
      onNewThreadInWorktree(project, worktree);
      return;
    }
    if (clicked === "copy-path") {
      onCopyPath?.(worktree.path);
      return;
    }
    if (clicked === "delete-worktree-sessions") {
      await runDeleteWorkspaceSessions({
        scopeKey: `worktree:${worktree.key}`,
        project,
        worktree,
      });
    }
  };

  if (treeNodes.length === 0) {
    return null;
  }

  return (
    <div ref={containerRef} className="flex w-full flex-col gap-0.5 px-1 py-1">
      <div className="flex items-center justify-between px-1.5 py-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
        <span>Projects</span>
        <button
          type="button"
          onClick={refreshTree}
          title="Scan local Claude sessions"
          className="inline-flex size-5 items-center justify-center rounded hover:bg-accent/60 hover:text-foreground"
        >
          <RefreshCwIcon className={cn("size-3", isScanning && "animate-spin")} />
        </button>
      </div>

      {treeNodes.map((project) => {
        const projectRowId = `ws-project:${project.key}`;
        const projectExpanded = projectExpandedById[project.key] ?? true;

        return (
          <div key={project.key} className="flex w-full flex-col">
            <button
              type="button"
              data-sidebar-row={projectRowId}
              onClick={() => setProjectExpanded(project.key, !projectExpanded)}
              onContextMenu={(e) => void handleProjectContextMenu(e, project)}
              className="group flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12px] font-medium text-foreground/90 transition-colors hover:bg-accent/50"
            >
              <ChevronRightIcon
                className={cn(
                  "size-3 shrink-0 text-muted-foreground/75 transition-transform",
                  projectExpanded && "rotate-90",
                )}
              />
              <FolderIcon className="size-3.5 shrink-0 text-muted-foreground/75" />
              <span className="min-w-0 flex-1 truncate">{project.title}</span>
              <span className="text-[10px] tabular-nums text-muted-foreground/55">
                {project.worktrees.reduce((sum, wt) => sum + wt.sessions.length, 0)}
              </span>
            </button>

            {projectExpanded && (
              <div className="relative flex w-full flex-col gap-0.5">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-1 left-3 w-px bg-border/35"
                />
                {project.worktrees.map((worktree) => {
                  const wtRowId = `ws-worktree:${worktree.key}`;
                  const wtExpanded = worktreeExpandedByKey[worktree.key] ?? true;

                  return (
                    <div key={worktree.key} className="flex w-full flex-col">
                      <div
                        onContextMenu={(e) => void handleWorktreeContextMenu(e, project, worktree)}
                        className="group/wt relative flex w-full items-center gap-1 rounded-md py-0.5 pl-4 pr-1.5 hover:bg-accent/40"
                      >
                        <button
                          type="button"
                          data-sidebar-row={wtRowId}
                          data-sidebar-parent={projectRowId}
                          onClick={() => setWorktreeExpanded(worktree.key, !wtExpanded)}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-medium text-muted-foreground/85 hover:text-foreground"
                        >
                          <ChevronRightIcon
                            className={cn(
                              "size-3 shrink-0 opacity-70 transition-transform",
                              wtExpanded && "rotate-90",
                            )}
                          />
                          <GitBranchIcon className="size-3 shrink-0 opacity-65" />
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
                        <div className="relative flex w-full flex-col gap-0.5 py-0.5">
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute top-0 bottom-1 left-5.5 w-px bg-border/25"
                          />
                          {worktree.sessions.map((item) => {
                            const isLocated = highlightedKey === item.key;
                            if (item.kind === "t3") {
                              return (
                                <div
                                  key={item.key}
                                  data-sidebar-row={item.key}
                                  className={cn(
                                    "relative w-full rounded-md transition-colors",
                                    isLocated &&
                                      "bg-accent/45 ring-1 ring-border/80 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-foreground/75",
                                  )}
                                >
                                  {renderT3ThreadRow(item.thread, wtRowId)}
                                </div>
                              );
                            }

                            const isImporting = importingKey === item.key;
                            const isDismissing = dismissingKey === item.key;
                            return (
                              <div
                                key={item.key}
                                onContextMenu={(e) => void handleNativeContextMenu(e, item)}
                                className={cn(
                                  "group/native relative flex h-7 w-full items-center gap-1.5 rounded-md pl-6 pr-2 text-[12px] text-muted-foreground transition-colors hover:bg-accent/45 hover:text-foreground",
                                  isLocated &&
                                    "bg-accent/45 text-foreground ring-1 ring-border/80 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-foreground/75",
                                )}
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
                                    <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
                                  )}
                                  <span className="min-w-0 flex-1 truncate">
                                    {item.summary.title}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  title="Hide from list (keeps local Claude file)"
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
