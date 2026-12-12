import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT, useLocale, useMessages } from "gt-react";
import { Minimize2Icon } from "lucide-react";
import { useState } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";

type ContextUsageTone = "error" | "warning" | null;

const RING_RADIUS = 5.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function resolveContextUsageTone(input: {
  usedPercentage: number | null;
  usedTokens: number | null;
  autoCompactThreshold: number | null;
}): ContextUsageTone {
  const { usedPercentage, usedTokens, autoCompactThreshold } = input;
  if (
    (usedPercentage !== null && usedPercentage >= 90) ||
    (autoCompactThreshold !== null &&
      autoCompactThreshold > 0 &&
      usedTokens !== null &&
      usedTokens >= autoCompactThreshold)
  ) {
    return "error";
  }
  if (
    (usedPercentage !== null && usedPercentage >= 80) ||
    (autoCompactThreshold !== null &&
      autoCompactThreshold > 0 &&
      usedTokens !== null &&
      usedTokens >= autoCompactThreshold * 0.85)
  ) {
    return "warning";
  }
  return null;
}

export interface ComposerContextMetrics {
  readonly maxTokens: number | null;
  readonly usedTokens: number | null;
  readonly usedPercentage: number | null;
  readonly threshold: number | null;
  readonly tick: number | null;
  readonly tone: ContextUsageTone;
}

export function deriveComposerContextMetrics(
  contextWindow: ContextWindowSnapshot | null,
): ComposerContextMetrics {
  const maxTokens =
    contextWindow?.maxTokens != null && contextWindow.maxTokens > 0
      ? contextWindow.maxTokens
      : null;
  const usedTokens = contextWindow?.usedTokens ?? null;
  const usedPercentage =
    maxTokens !== null && contextWindow?.usedPercentage != null
      ? Math.round(Math.max(0, Math.min(100, contextWindow.usedPercentage)))
      : null;
  const threshold = contextWindow?.autoCompactThreshold ?? null;
  const tick =
    maxTokens !== null && threshold !== null && threshold > 0 && threshold < maxTokens
      ? (threshold / maxTokens) * 100
      : null;
  const tone = resolveContextUsageTone({
    usedPercentage,
    usedTokens,
    autoCompactThreshold: threshold,
  });
  return { maxTokens, usedTokens, usedPercentage, threshold, tick, tone };
}
function ContextProgressRing({
  percentage,
  tone,
  size,
}: {
  readonly percentage: number | null;
  readonly tone: ContextUsageTone;
  readonly size: ComposerControlSize;
}) {
  const fillPercent = percentage === null ? 0 : percentage > 0 ? Math.max(4, percentage) : 0;
  const dashOffset = RING_CIRCUMFERENCE * (1 - fillPercent / 100);
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      data-composer-control-icon
      className={cn("shrink-0", size === "xs" ? "size-3.5" : "size-4")}
    >
      <circle
        cx="8"
        cy="8"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="1.75"
        className="stroke-muted-foreground/25"
      />
      {fillPercent > 0 ? (
        <circle
          cx="8"
          cy="8"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={dashOffset}
          transform="rotate(-90 8 8)"
          className={cn(
            tone === "error"
              ? "stroke-error"
              : tone === "warning"
                ? "stroke-warning"
                : "stroke-foreground/70",
          )}
        />
      ) : null}
    </svg>
  );
}

export interface ComposerContextIndicatorProps {
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly isCompacting: boolean;
  readonly compactThreadUnavailable: boolean;
  readonly compactDisabled: boolean;
  readonly compact?: boolean;
  readonly onCompactContext: () => void;
}

export function ComposerContextIndicator({
  contextWindow,
  isCompacting,
  compactThreadUnavailable,
  compactDisabled,
  compact = false,
  onCompactContext,
}: ComposerContextIndicatorProps) {
  const [open, setOpen] = useState(false);
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const formattingLocale = useFormattingLocale();

  if (contextWindow === null && !isCompacting) {
    return null;
  }

  const { maxTokens, usedTokens, usedPercentage, threshold, tick, tone } =
    deriveComposerContextMetrics(contextWindow);

  const usedShort =
    usedTokens !== null ? formatContextWindowTokens(usedTokens, formattingLocale) : null;
  const maxShort =
    maxTokens !== null ? formatContextWindowTokens(maxTokens, formattingLocale) : null;
  const controlSize: ComposerControlSize = compact ? "xs" : "sm";

  const triggerText = isCompacting
    ? usedPercentage !== null
      ? gt`Compacting · ${{ used: usedPercentage }}%`
      : gt`Compacting`
    : usedPercentage !== null
      ? `${usedPercentage}%`
      : (usedShort ?? "0");

  const tooltipLabel = isCompacting
    ? usedPercentage !== null && usedShort !== null && maxShort !== null
      ? gt`Compacting context (${{ used: usedPercentage }}% · ${{ usedShort }} / ${{ maxShort }})`
      : gt`Compacting context`
    : usedPercentage !== null && usedShort !== null && maxShort !== null
      ? gt`Context: ${{ used: usedPercentage }}% (${{ usedShort }} / ${{ maxShort }})`
      : gt`Context: ${{ usedTokens: usedShort ?? "0" }} tokens used`;

  const ariaLabel = isCompacting
    ? gt`Compacting context`
    : usedPercentage !== null
      ? gt`Context: ${{ used: usedPercentage }}% used`
      : gt`Context: ${{ usedTokens: usedShort ?? "0" }} tokens used`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label={tooltipLabel}
        side="top"
        disabled={open}
      >
        <PopoverTrigger
          render={
            <ComposerControl
              size={controlSize}
              data-chat-composer-context-indicator="true"
              aria-label={ariaLabel}
              className={cn(
                "data-popup-open:bg-accent data-popup-open:text-foreground",
                tone === "error"
                  ? "text-error-foreground hover:text-error-foreground"
                  : tone === "warning"
                    ? "text-warning-foreground hover:text-warning-foreground"
                    : undefined,
              )}
            >
              {isCompacting ? (
                <Spinner size="xs" />
              ) : (
                <ContextProgressRing percentage={usedPercentage} tone={tone} size={controlSize} />
              )}
              <span data-composer-control-label className="tabular-nums">
                {triggerText}
              </span>
            </ComposerControl>
          }
        />
      </SharedTooltipTrigger>
      <PopoverPopup width="sm" padding="compact" side="top" align="end">
        <div className="flex flex-col gap-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">{gt`Context window`}</span>
            <span
              className={cn(
                "font-medium tabular-nums",
                tone === "error"
                  ? "text-error-foreground"
                  : tone === "warning"
                    ? "text-warning-foreground"
                    : "text-muted-foreground",
              )}
            >
              {isCompacting
                ? gt`Compacting...`
                : usedPercentage !== null
                  ? gt`${{ used: usedPercentage }}% used`
                  : usedShort !== null
                    ? gt`${{ usedTokens: usedShort }} tokens`
                    : null}
            </span>
          </div>

          {usedPercentage !== null ? (
            <div className="relative h-1.5 w-full rounded-full bg-muted-foreground/25 dark:bg-muted-foreground/20">
              {usedPercentage > 0 ? (
                <div
                  className={cn(
                    "absolute inset-y-0 left-0 rounded-full",
                    tone === "error"
                      ? "bg-error"
                      : tone === "warning"
                        ? "bg-warning"
                        : "bg-foreground/75",
                  )}
                  style={{ width: `max(${usedPercentage}%, 6px)` }}
                />
              ) : null}
              {tick !== null ? (
                <span
                  aria-hidden
                  className="absolute -top-[2px] h-2.5 w-px -translate-x-1/2 bg-foreground/75"
                  style={{ left: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
                />
              ) : null}
            </div>
          ) : null}

          {contextWindow !== null ? (
            <div className="flex flex-col gap-0.5 text-muted-foreground">
              <span className="tabular-nums">
                {maxTokens !== null
                  ? gt`${{ used: contextWindow.usedTokens.toLocaleString(locale) }} of ${{ max: maxTokens.toLocaleString(locale) }} tokens`
                  : gt`${{ usedTokens: contextWindow.usedTokens.toLocaleString(locale) }} tokens used`}
              </span>
              {contextWindow.remainingTokens !== null ? (
                <span className="tabular-nums">
                  {gt`${{ remaining: contextWindow.remainingTokens.toLocaleString(locale) }} tokens remaining`}
                </span>
              ) : null}
              {threshold !== null && threshold > 0 ? (
                <span>{formatContextWindowCompactionMessage(threshold, m, locale)}</span>
              ) : null}
            </div>
          ) : null}

          {!compactThreadUnavailable ? (
            <div className="grid pt-0.5">
              <Button
                size="xs"
                variant="outline"
                disabled={compactDisabled || isCompacting}
                onClick={() => {
                  setOpen(false);
                  onCompactContext();
                }}
              >
                <Minimize2Icon />
                {isCompacting ? gt`Compacting context...` : gt`Compact context`}
              </Button>
            </div>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
