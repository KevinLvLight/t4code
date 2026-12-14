export interface ForkPointScrollTarget {
  readonly providerSessionId?: string | null;
  readonly threadId?: string | null;
  readonly summary?: string | null;
  readonly timestamp?: string | null;
}

export const SCROLL_TO_FORK_POINT_EVENT = "t3code:scroll-to-fork-point";

let pendingTarget: ForkPointScrollTarget | null = null;

export function requestScrollToForkPoint(target: ForkPointScrollTarget): void {
  pendingTarget = target;
  window.dispatchEvent(new CustomEvent(SCROLL_TO_FORK_POINT_EVENT, { detail: target }));
}

export function peekPendingForkPointScroll(): ForkPointScrollTarget | null {
  return pendingTarget;
}

export function clearPendingForkPointScroll(): void {
  pendingTarget = null;
}
