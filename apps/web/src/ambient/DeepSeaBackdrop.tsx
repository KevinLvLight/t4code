import { useEffect, useRef } from "react";

import type { AmbientScene } from "./ambientScene";
import { createDeepSea, type DeepSea } from "./deepSea";

export default function DeepSeaBackdrop({ scene }: { scene: AmbientScene | null }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const seaRef = useRef<DeepSea | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the canvases and their animation loop until unmount.
  useEffect(() => {
    if (!containerRef.current) return;
    const sea = createDeepSea(containerRef.current);
    seaRef.current = sea;
    return () => {
      seaRef.current = null;
      sea.dispose();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the canvas loop and the root attribute in step with the scene.
  useEffect(() => {
    seaRef.current?.setScene(scene);
    if (scene === null) return;
    // Page surfaces turn transparent only while there is something to show behind them.
    document.documentElement.dataset.ambientScene = scene;
    return () => {
      delete document.documentElement.dataset.ambientScene;
    };
  }, [scene]);

  return (
    <div
      aria-hidden
      className="deep-sea-backdrop pointer-events-none fixed inset-0 overflow-hidden"
    >
      <div className="deep-sea-horizon" />
      <div ref={containerRef} className="absolute inset-0" />
    </div>
  );
}
