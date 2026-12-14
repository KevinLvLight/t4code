import { useSyncExternalStore } from "react";

import { APP_BASE_NAME, APP_STAGE_LABEL } from "./branding";
import { formatAppDisplayName, resolveCustomAppBaseName } from "./branding.logic";

let customAppName = "";
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setCustomAppName(next: string): void {
  if (customAppName === next) return;
  customAppName = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getAppBaseName(): string {
  return resolveCustomAppBaseName(customAppName, APP_BASE_NAME);
}

export function getAppDisplayName(): string {
  return formatAppDisplayName({ baseName: getAppBaseName(), stageLabel: APP_STAGE_LABEL });
}

export function useAppBaseName(): string {
  return useSyncExternalStore(subscribe, getAppBaseName, getAppBaseName);
}

export function useAppDisplayName(): string {
  const baseName = useAppBaseName();
  return formatAppDisplayName({ baseName, stageLabel: APP_STAGE_LABEL });
}
