import { lazy, Suspense, useSyncExternalStore } from "react";

import { useAmbientScene } from "./ambientScene";

const DeepSeaBackdrop = lazy(() => import("./DeepSeaBackdrop"));

function subscribeToThemeId(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme-id"] });
  return () => observer.disconnect();
}

// The applied id, not the preference: light and dark can each use a different theme.
const readThemeId = () => document.documentElement.dataset.themeId;

/** The moving scene of themes that have one. Other themes never load its code. */
export function AmbientBackdrop() {
  const themeId = useSyncExternalStore(subscribeToThemeId, readThemeId);
  const scene = useAmbientScene();
  if (themeId !== "abyss") return null;
  return (
    <Suspense fallback={null}>
      <DeepSeaBackdrop scene={scene} />
    </Suspense>
  );
}
