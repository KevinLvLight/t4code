import type {
  AgentSessionSource,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";

export interface SidebarSessionLocateTarget {
  readonly environmentId: EnvironmentId;
  readonly provider: AgentSessionSource;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerSessionId: string;
  readonly importedThreadId: ThreadId | null;
}

export const SIDEBAR_LOCATE_EVENT = "t3:locate-sidebar-session";

export function requestSidebarSessionLocate(target: SidebarSessionLocateTarget): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<SidebarSessionLocateTarget>(SIDEBAR_LOCATE_EVENT, { detail: target }),
  );
}
