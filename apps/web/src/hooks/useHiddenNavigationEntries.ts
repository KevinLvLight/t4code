import {
  OPTIONAL_NAVIGATION_ENTRIES,
  type OptionalNavigationEntry,
} from "@t3tools/client-runtime/navigation-entries";
import * as Schema from "effect/Schema";
import { useCallback } from "react";
import { useLocalStorage } from "./useLocalStorage";

// Accept legacy entry ids such as "usage" in localStorage without failing decode.
const RawHiddenNavigationEntries = Schema.Array(Schema.String);
const DEFAULT_HIDDEN_ENTRIES: readonly string[] = [];
const VALID_ENTRIES = new Set<string>(OPTIONAL_NAVIGATION_ENTRIES);

export function useHiddenNavigationEntries(): readonly [
  readonly OptionalNavigationEntry[],
  (
    value:
      | readonly OptionalNavigationEntry[]
      | ((prev: readonly OptionalNavigationEntry[]) => readonly OptionalNavigationEntry[]),
  ) => void,
] {
  const [raw, setRaw] = useLocalStorage(
    "t3code.hiddenNavigationEntries",
    DEFAULT_HIDDEN_ENTRIES,
    RawHiddenNavigationEntries,
  );
  const filtered = raw.filter((entry): entry is OptionalNavigationEntry => VALID_ENTRIES.has(entry));
  const setFiltered = useCallback(
    (
      next:
        | readonly OptionalNavigationEntry[]
        | ((prev: readonly OptionalNavigationEntry[]) => readonly OptionalNavigationEntry[]),
    ) => {
      setRaw((current) => {
        const currentFiltered = current.filter((entry): entry is OptionalNavigationEntry =>
          VALID_ENTRIES.has(entry),
        );
        return typeof next === "function" ? next(currentFiltered) : next;
      });
    },
    [setRaw],
  );
  return [filtered, setFiltered] as const;
}
