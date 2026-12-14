import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { describe, expect, it } from "vite-plus/test";

import { deriveComposerContextMetrics } from "./ComposerContextIndicator";

function snapshot(overrides: Partial<ContextWindowSnapshot> = {}): ContextWindowSnapshot {
  return {
    usedTokens: 84_000,
    totalProcessedTokens: null,
    maxTokens: 200_000,
    remainingTokens: 116_000,
    usedPercentage: 42,
    remainingPercentage: 58,
    inputTokens: 84_000,
    cachedInputTokens: null,
    outputTokens: null,
    reasoningOutputTokens: null,
    lastUsedTokens: null,
    lastInputTokens: null,
    lastCachedInputTokens: null,
    lastOutputTokens: null,
    lastReasoningOutputTokens: null,
    toolUses: null,
    durationMs: null,
    compactsAutomatically: true,
    autoCompactThreshold: 167_000,
    cost: null,
    updatedAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("deriveComposerContextMetrics", () => {
  it("returns null metrics when there is no snapshot", () => {
    expect(deriveComposerContextMetrics(null)).toEqual({
      maxTokens: null,
      usedTokens: null,
      usedPercentage: null,
      threshold: null,
      tick: null,
      tone: null,
    });
  });

  it("computes percentage, threshold tick, and neutral tone below warning", () => {
    const metrics = deriveComposerContextMetrics(snapshot());
    expect(metrics.usedPercentage).toBe(42);
    expect(metrics.tick).toBeCloseTo(83.5);
    expect(metrics.tone).toBeNull();
  });

  it("switches to warning near auto-compaction threshold and error at or above threshold", () => {
    const warning = deriveComposerContextMetrics(
      snapshot({ usedTokens: 145_000, usedPercentage: 72.5, remainingTokens: 55_000 }),
    );
    expect(warning.tone).toBe("warning");

    const error = deriveComposerContextMetrics(
      snapshot({ usedTokens: 167_000, usedPercentage: 83.5, remainingTokens: 33_000 }),
    );
    expect(error.tone).toBe("error");
  });

  it("handles snapshots without maxTokens gracefully", () => {
    const metrics = deriveComposerContextMetrics(
      snapshot({
        maxTokens: null,
        usedPercentage: null,
        remainingTokens: null,
        remainingPercentage: null,
        autoCompactThreshold: null,
      }),
    );
    expect(metrics).toEqual({
      maxTokens: null,
      usedTokens: 84_000,
      usedPercentage: null,
      threshold: null,
      tick: null,
      tone: null,
    });
  });
});
