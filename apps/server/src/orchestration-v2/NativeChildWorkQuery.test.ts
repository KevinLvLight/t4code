import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as NativeChildWorkQuery from "./NativeChildWorkQuery.ts";

it.layer(NativeChildWorkQuery.layer)("NativeChildWorkQuery", (it) => {
  it.effect("returns empty children when no provider-native child work is tracked", () =>
    Effect.gen(function* () {
      const query = yield* NativeChildWorkQuery.NativeChildWorkQuery;
      expect(yield* query.getNativeChildWork({ threadId: ThreadId.make("thread-child") })).toEqual({
        children: [],
      });
    }),
  );
});
