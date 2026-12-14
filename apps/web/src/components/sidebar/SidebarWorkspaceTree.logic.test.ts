import { describe, expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TrimmedNonEmptyString,
  type AgentSessionListTreeResult,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { buildWorkspaceTree } from "./SidebarWorkspaceTree.logic";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";

const envId = EnvironmentId.make("env-local");
const instanceId = ProviderInstanceId.make("claude-default");

function makeSnapshot(projectId: string, workspaceRoot: string, title: string): SidebarProjectSnapshot {
  const pid = ProjectId.make(projectId);
  return {
    projectKey: projectId,
    displayName: title,
    memberProjects: [
      {
        id: pid,
        environmentId: envId,
        title,
        workspaceRoot,
        repositoryIdentity: null,
        isScratch: false,
        pinnedAt: null,
        archivedAt: null,
      } as unknown as SidebarProjectSnapshot["memberProjects"][number],
    ],
    memberProjectRefs: [{ environmentId: envId, projectId: pid }],
    environmentPresence: "local-only",
    remoteEnvironmentLabels: [],
    pinned: false,
    archived: false,
  } as unknown as SidebarProjectSnapshot;
}

function makeThread(
  id: string,
  projectId: string,
  title: string,
  worktreePath: string | null,
  branch: string | null,
  updatedAt: string,
): EnvironmentThreadShell {
  return {
    id: ThreadId.make(id),
    environmentId: envId,
    projectId: ProjectId.make(projectId),
    title,
    worktreePath,
    branch,
    createdAt: updatedAt,
    updatedAt,
  } as unknown as EnvironmentThreadShell;
}

describe("buildWorkspaceTree", () => {
  it("groups T3 threads and unimported native sessions under Project -> Worktree -> Session, deduplicating imported and dismissed ones", () => {
    const projectGroups = [makeSnapshot("proj-1", "/repo/app", "app")];
    const threads = [
      makeThread("import:claude-default:sess-1", "proj-1", "Imported Main Thread", null, "main", "2026-12-10T10:00:00.000Z"),
      makeThread("t3-wt-1", "proj-1", "Feature Worktree Thread", "/repo/app-wt", "feat/ui", "2026-12-10T11:00:00.000Z"),
    ];

    const nativeTree: AgentSessionListTreeResult = {
      scannedAt: "2026-12-10T12:00:00.000Z",
      projects: [
        {
          path: TrimmedNonEmptyString.make("/repo/app"),
          title: TrimmedNonEmptyString.make("app"),
          projectId: ProjectId.make("proj-1"),
          git: null,
          worktrees: [
            {
              path: TrimmedNonEmptyString.make("/repo/app"),
              isMain: true,
              branch: "main",
              sessions: [
                {
                  provider: "claudeAgent",
                  providerInstanceId: instanceId,
                  providerSessionId: TrimmedNonEmptyString.make("sess-1"),
                  title: TrimmedNonEmptyString.make("Imported Main Thread"),
                  lastActiveAt: "2026-12-10T10:00:00.000Z",
                  messageCount: 4,
                  importedThreadId: ThreadId.make("import:claude-default:sess-1"),
                  dismissed: false,
                },
                {
                  provider: "claudeAgent",
                  providerInstanceId: instanceId,
                  providerSessionId: TrimmedNonEmptyString.make("sess-2"),
                  title: TrimmedNonEmptyString.make("Fresh CLI Session"),
                  lastActiveAt: "2026-12-10T12:00:00.000Z",
                  messageCount: 2,
                  importedThreadId: null,
                  dismissed: false,
                },
                {
                  provider: "claudeAgent",
                  providerInstanceId: instanceId,
                  providerSessionId: TrimmedNonEmptyString.make("sess-dismissed"),
                  title: TrimmedNonEmptyString.make("Dismissed Session"),
                  lastActiveAt: "2026-12-10T09:00:00.000Z",
                  messageCount: 1,
                  importedThreadId: null,
                  dismissed: true,
                },
              ],
            },
          ],
        },
        {
          path: TrimmedNonEmptyString.make("/repo/unregistered"),
          title: TrimmedNonEmptyString.make("unregistered"),
          git: null,
          worktrees: [
            {
              path: TrimmedNonEmptyString.make("/repo/unregistered"),
              isMain: true,
              branch: "main",
              sessions: [
                {
                  provider: "claudeAgent",
                  providerInstanceId: instanceId,
                  providerSessionId: TrimmedNonEmptyString.make("sess-unreg"),
                  title: TrimmedNonEmptyString.make("Unregistered CLI Session"),
                  lastActiveAt: "2026-12-10T08:00:00.000Z",
                  messageCount: 1,
                  importedThreadId: null,
                  dismissed: false,
                },
              ],
            },
          ],
        },
      ],
    };

    const tree = buildWorkspaceTree({
      environmentId: envId,
      projectGroups,
      threads,
      nativeTree,
    });

    expect(tree).toHaveLength(2);
    const appNode = tree[0]!;
    expect(appNode.title).toBe("app");
    expect(appNode.worktrees).toHaveLength(2);
    // Main worktree must come first
    expect(appNode.worktrees[0]!.isMain).toBe(true);
    expect(appNode.worktrees[0]!.sessions.map((s) => s.kind)).toEqual(["native", "t3"]);
    expect(appNode.worktrees[0]!.sessions[0]!.kind === "native" && appNode.worktrees[0]!.sessions[0]!.summary.providerSessionId).toBe("sess-2");
    // Linked worktree second
    expect(appNode.worktrees[1]!.isMain).toBe(false);
    expect(appNode.worktrees[1]!.label).toBe("feat/ui");
    expect(appNode.worktrees[1]!.sessions).toHaveLength(1);
    // Unregistered local CLI project appears
    expect(tree[1]!.title).toBe("unregistered");
    expect(tree[1]!.worktrees[0]!.sessions).toHaveLength(1);
  });

  it("hides native sessions whose importedThreadId belongs to knownThreads outside active threads", () => {
    const projectGroups = [makeSnapshot("proj-1", "/repo/app", "app")];
    const pinnedThread = makeThread(
      "t3-pinned-1",
      "proj-1",
      "Pinned T3 Thread",
      null,
      "main",
      "2026-12-10T11:00:00.000Z",
    );
    const nativeTree: AgentSessionListTreeResult = {
      scannedAt: "2026-12-10T12:00:00.000Z",
      projects: [
        {
          path: TrimmedNonEmptyString.make("/repo/app"),
          title: TrimmedNonEmptyString.make("app"),
          projectId: ProjectId.make("proj-1"),
          git: null,
          worktrees: [
            {
              path: TrimmedNonEmptyString.make("/repo/app"),
              isMain: true,
              branch: "main",
              sessions: [
                {
                  provider: "claudeAgent",
                  providerInstanceId: instanceId,
                  providerSessionId: TrimmedNonEmptyString.make("sess-pinned"),
                  title: TrimmedNonEmptyString.make("Pinned T3 Thread"),
                  lastActiveAt: "2026-12-10T11:00:00.000Z",
                  messageCount: 2,
                  importedThreadId: ThreadId.make("t3-pinned-1"),
                  dismissed: false,
                },
              ],
            },
          ],
        },
      ],
    };

    const tree = buildWorkspaceTree({
      environmentId: envId,
      projectGroups,
      threads: [],
      knownThreads: [pinnedThread],
      nativeTree,
    });

    expect(tree[0]!.worktrees[0]!.sessions).toEqual([]);
  });
});
