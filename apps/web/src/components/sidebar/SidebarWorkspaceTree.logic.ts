import {
  type AgentSessionListTreeResult,
  type AgentSessionNativeThreadSummary,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { normalizeProjectPathForComparison } from "@t3tools/client-runtime/state/projects";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";

export type WorkspaceTreeSessionItem =
  | {
      readonly kind: "t3";
      readonly key: string;
      readonly thread: EnvironmentThreadShell;
      readonly sortAt: string;
    }
  | {
      readonly kind: "native";
      readonly key: string;
      readonly summary: AgentSessionNativeThreadSummary;
      readonly projectPath: string;
      readonly worktreePath: string;
      readonly branch: string | null;
      readonly sortAt: string;
    };

export interface WorkspaceTreeWorktreeNode {
  readonly key: string;
  readonly path: string;
  readonly isMain: boolean;
  readonly branch: string | null;
  readonly label: string;
  readonly sessions: readonly WorkspaceTreeSessionItem[];
  readonly latestActivityAt: string;
}

export interface WorkspaceTreeProjectNode {
  readonly key: string;
  readonly title: string;
  readonly path: string;
  readonly projectId: string | null;
  readonly snapshot: SidebarProjectSnapshot | null;
  readonly worktrees: readonly WorkspaceTreeWorktreeNode[];
  readonly latestActivityAt: string;
}

function worktreeLabel(pathValue: string, isMain: boolean, branch: string | null): string {
  if (isMain) {
    return branch ? `Main (${branch})` : "Main";
  }
  if (branch && branch.trim().length > 0) {
    return branch;
  }
  const parts = pathValue.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? pathValue;
}

export function buildWorkspaceTree(input: {
  readonly environmentId: EnvironmentId | null;
  readonly projectGroups: readonly SidebarProjectSnapshot[];
  readonly threads: readonly EnvironmentThreadShell[];
  readonly knownThreads?: readonly EnvironmentThreadShell[];
  readonly nativeTree: AgentSessionListTreeResult | null;
  readonly searchQuery?: string;
}): readonly WorkspaceTreeProjectNode[] {
  const {
    environmentId,
    projectGroups,
    threads,
    knownThreads = threads,
    nativeTree,
    searchQuery = "",
  } = input;
  const query = searchQuery.trim().toLowerCase();

  const threadsById = new Set<ThreadId>(knownThreads.map((t) => t.id));
  const projectMap = new Map<
    string,
    {
      key: string;
      title: string;
      path: string;
      projectId: string | null;
      snapshot: SidebarProjectSnapshot | null;
      worktrees: Map<
        string,
        {
          path: string;
          isMain: boolean;
          branch: string | null;
          sessions: WorkspaceTreeSessionItem[];
        }
      >;
    }
  >();

  const projectKeyByProjectId = new Map<string, string>();
  const projectKeyByNormalizedPath = new Map<string, string>();

  for (const snapshot of projectGroups) {
    const primary = snapshot.memberProjects[0];
    const projectPath = primary?.workspaceRoot ?? snapshot.displayName;
    const normPath = normalizeProjectPathForComparison(projectPath);
    const key = snapshot.projectKey;

    projectMap.set(key, {
      key,
      title: snapshot.displayName,
      path: projectPath,
      projectId: primary?.id ?? null,
      snapshot,
      worktrees: new Map(),
    });

    for (const member of snapshot.memberProjects) {
      projectKeyByProjectId.set(member.id, key);
      projectKeyByNormalizedPath.set(normalizeProjectPathForComparison(member.workspaceRoot), key);
    }
    projectKeyByNormalizedPath.set(normPath, key);
  }

  const ensureWorktree = (
    projectBucket: NonNullable<ReturnType<typeof projectMap.get>>,
    worktreePath: string,
    isMain: boolean,
    branch: string | null,
  ) => {
    const wtKey = normalizeProjectPathForComparison(worktreePath);
    let wt = projectBucket.worktrees.get(wtKey);
    if (!wt) {
      wt = {
        path: worktreePath,
        isMain,
        branch,
        sessions: [],
      };
      projectBucket.worktrees.set(wtKey, wt);
    } else if (wt.branch === null && branch !== null) {
      wt.branch = branch;
    }
    return wt;
  };

  for (const thread of threads) {
    const projectKey = projectKeyByProjectId.get(thread.projectId);
    if (!projectKey) continue;
    const projectBucket = projectMap.get(projectKey);
    if (!projectBucket) continue;

    if (query && !thread.title.toLowerCase().includes(query) && !projectBucket.title.toLowerCase().includes(query)) {
      continue;
    }

    const isMain = thread.worktreePath === null;
    const wtPath = thread.worktreePath ?? projectBucket.path;
    const wt = ensureWorktree(projectBucket, wtPath, isMain, thread.branch ?? null);
    wt.sessions.push({
      kind: "t3",
      key: `${thread.environmentId}:${thread.id}`,
      thread,
      sortAt: thread.updatedAt ?? thread.createdAt,
    });
  }

  if (nativeTree !== null && environmentId !== null) {
    for (const nativeProject of nativeTree.projects) {
      const normPath = normalizeProjectPathForComparison(nativeProject.path);
      const existingKey =
        (nativeProject.projectId ? projectKeyByProjectId.get(nativeProject.projectId) : undefined) ??
        projectKeyByNormalizedPath.get(normPath);

      const projectKey = existingKey ?? `native:${normPath}`;
      let projectBucket = projectMap.get(projectKey);
      if (!projectBucket) {
        projectBucket = {
          key: projectKey,
          title: nativeProject.title,
          path: nativeProject.path,
          projectId: nativeProject.projectId ?? null,
          snapshot: null,
          worktrees: new Map(),
        };
        projectMap.set(projectKey, projectBucket);
        projectKeyByNormalizedPath.set(normPath, projectKey);
      }

      for (const nativeWt of nativeProject.worktrees) {
        for (const summary of nativeWt.sessions) {
          if (summary.dismissed) continue;
          if (summary.importedThreadId !== null && threadsById.has(summary.importedThreadId)) {
            continue;
          }
          if (
            query &&
            !summary.title.toLowerCase().includes(query) &&
            !projectBucket.title.toLowerCase().includes(query) &&
            !(nativeWt.branch?.toLowerCase().includes(query) ?? false)
          ) {
            continue;
          }
          const wt = ensureWorktree(projectBucket, nativeWt.path, nativeWt.isMain, nativeWt.branch);
          wt.sessions.push({
            kind: "native",
            key: `native:${environmentId}:${summary.provider}:${summary.providerInstanceId}:${summary.providerSessionId}`,
            summary,
            projectPath: nativeProject.path,
            worktreePath: nativeWt.path,
            branch: nativeWt.branch,
            sortAt: summary.lastActiveAt ?? "",
          });
        }
      }
    }
  }

  const result: Array<WorkspaceTreeProjectNode> = [];
  for (const bucket of projectMap.values()) {
    const worktrees: Array<WorkspaceTreeWorktreeNode> = [];
    for (const [wtKey, wt] of bucket.worktrees.entries()) {
      if (wt.sessions.length === 0) continue;
      wt.sessions.sort((a, b) => b.sortAt.localeCompare(a.sortAt));
      worktrees.push({
        key: `${bucket.key}::${wtKey}`,
        path: wt.path,
        isMain: wt.isMain,
        branch: wt.branch,
        label: worktreeLabel(wt.path, wt.isMain, wt.branch),
        sessions: wt.sessions,
        latestActivityAt: wt.sessions[0]?.sortAt ?? "",
      });
    }

    if (worktrees.length === 0 && bucket.snapshot === null) continue;
    if (query && worktrees.length === 0) continue;

    // Ensure registered T3 projects without threads still show a Main worktree node when not filtering
    if (worktrees.length === 0 && bucket.snapshot !== null) {
      worktrees.push({
        key: `${bucket.key}::${normalizeProjectPathForComparison(bucket.path)}`,
        path: bucket.path,
        isMain: true,
        branch: null,
        label: "Main",
        sessions: [],
        latestActivityAt: "",
      });
    }

    worktrees.sort((a, b) => {
      if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
      return b.latestActivityAt.localeCompare(a.latestActivityAt) || a.path.localeCompare(b.path);
    });

    const latestActivityAt = worktrees.reduce(
      (max, wt) => (wt.latestActivityAt > max ? wt.latestActivityAt : max),
      "",
    );

    result.push({
      key: bucket.key,
      title: bucket.title,
      path: bucket.path,
      projectId: bucket.projectId,
      snapshot: bucket.snapshot,
      worktrees,
      latestActivityAt,
    });
  }

  result.sort((a, b) => {
    const aPinned = a.snapshot?.pinned === true;
    const bPinned = b.snapshot?.pinned === true;
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    return b.latestActivityAt.localeCompare(a.latestActivityAt) || a.title.localeCompare(b.title);
  });

  return result;
}
