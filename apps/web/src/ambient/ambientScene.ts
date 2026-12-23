import { useEffect, useSyncExternalStore } from "react";

/**
 * How much of the theme's animated backdrop a page wants behind it: `full` on pages with little
 * to read, `quiet` with fewer animals and frames behind a conversation. A page that asks for nothing keeps its opaque surface.
 */
export type AmbientScene = "full" | "quiet";

const requests = new Map<symbol, AmbientScene>();
const listeners = new Set<() => void>();

export function readAmbientScene(): AmbientScene | null {
  let scene: AmbientScene | null = null;
  // The latest page wins: during a navigation both pages can be mounted.
  for (const request of requests.values()) scene = request;
  return scene;
}

export function requestAmbientScene(scene: AmbientScene): () => void {
  const key = Symbol("ambient-scene");
  requests.set(key, scene);
  for (const listener of listeners) listener();
  return () => {
    requests.delete(key);
    for (const listener of listeners) listener();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAmbientScene(): AmbientScene | null {
  return useSyncExternalStore(subscribe, readAmbientScene, () => null);
}

export function useRequestAmbientScene(scene: AmbientScene | null): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds this page's entry in the scene registry while it is mounted.
  useEffect(() => (scene === null ? undefined : requestAmbientScene(scene)), [scene]);
}
