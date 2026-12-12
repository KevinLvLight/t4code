import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import { mapAtomCommandResult, settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { m as resolveMessage } from "../i18n/messages";
import { releaseProjectDraftUploads } from "../lib/composerDraftUploads";
import { readLocalApi } from "../localApi";
import type { SidebarProjectGroupMember } from "../sidebarProjectGrouping";
import { useThreadShells, waitForProjectRemoval } from "../state/entities";
import { readUnloadedThreadCount } from "../state/olderSettledShelf";
import { projectEnvironment } from "../state/projects";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { checkProjectAccess, reportProjectFailure } from "./useProjectGroupUpdate";

export function useRemoveProjectGroup() {
  const gt = useGT();
  const threads = useThreadShells();
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });

  return async (options: {
    readonly members: ReadonlyArray<SidebarProjectGroupMember>;
    readonly allMembers: ReadonlyArray<SidebarProjectGroupMember>;
    readonly groupMemberCount: number;
    readonly hasOtherMembers: boolean;
    readonly displayName: string;
    readonly onRemoved?: (result: { readonly isWholeGroup: boolean }) => void;
  }) => {
    const { members, allMembers, groupMemberCount, hasOtherMembers, displayName, onRemoved } =
      options;
    if (checkProjectAccess(members, gt`Failed to remove project`)) return false;
    const api = readLocalApi();
    if (!api) return false;

    const { projectThreads, isWholeGroup, confirmationMessage } = planProjectRemoval(
      {
        members,
        groupMemberCount,
        hasOtherMembers,
        displayName,
        threads,
        unloadedThreadCount: readUnloadedThreadCount(members, threads),
      },
      resolveMessage,
    );
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return false;
    if (checkProjectAccess(members, gt`Failed to remove project`)) return false;

    const draftStore = useComposerDraftStore.getState();
    const remainingMember = allMembers.find(
      (candidate) =>
        !members.some(
          (member) =>
            member.environmentId === candidate.environmentId && member.id === candidate.id,
        ),
    );
    for (const member of members) {
      if (checkProjectAccess([member], gt`Failed to remove project`)) return false;
      const memberThreads = projectThreads.filter(
        (thread) => thread.environmentId === member.environmentId && thread.projectId === member.id,
      );
      const result = mapAtomCommandResult(
        await deleteProject({
          environmentId: member.environmentId,
          input: {
            projectId: member.id,
            force: true,
          },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        reportProjectFailure(gt`Failed to remove "${{ title: member.title }}"`, result);
        return false;
      }
      const projectRef = scopeProjectRef(member.environmentId, member.id);
      await waitForProjectRemoval(projectRef);
      releaseProjectDraftUploads(
        projectRef,
        memberThreads.map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
      );
      // A checkout holds its ordinary draft plus one draft per thread group; move them all.
      if (remainingMember) {
        const drafts = Object.entries(useComposerDraftStore.getState().draftThreadsByThreadKey);
        for (const [draftId, draft] of drafts) {
          if (draft.environmentId !== member.environmentId || draft.projectId !== member.id) {
            continue;
          }
          if (draft.promotedTo) continue;
          draftStore.setDraftThreadContext(DraftId.make(draftId), {
            projectRef: scopeProjectRef(remainingMember.environmentId, remainingMember.id),
            environmentSelection: "manual",
            loadBalancedEnvironmentId: null,
          });
        }
      }
      draftStore.clearProjectDraftThreadId(projectRef);
    }

    onRemoved?.({ isWholeGroup });
    return true;
  };
}
