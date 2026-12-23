import { describe, expect, it } from "vite-plus/test";

import { DeepSeaSchool } from "./deepSeaSchool";

/** A repeatable stand-in for Math.random. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function school(seed: number) {
  const sea = new DeepSeaSchool(seededRandom(seed));
  sea.stageLeft = 260;
  sea.resize(1440, 900);
  return sea;
}

describe("DeepSeaSchool", () => {
  it.each([1, 2, 3, 4])("keeps animals coming and going (seed %i)", (seed) => {
    const sea = school(seed);
    const met = new Set<unknown>();
    for (let step = 0; step < 60 * 180; step++) {
      sea.advance(1 / 60);
      for (const creature of sea.creatures) met.add(creature);
    }
    expect(met.size).toBeGreaterThan(sea.creatures.length + 3);
    // Capacity, plus the varying crowd and the rest of the last pack.
    expect(sea.creatures.length).toBeLessThanOrEqual(sea.capacity + 2 + 3);
    for (const creature of sea.creatures) {
      for (const { x, y } of creature.spine) {
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      }
    }
  });

  it("has animals on stage once settled", () => {
    const sea = school(7);
    sea.settle();
    const onStage = sea.creatures.filter(({ spine }) =>
      spine.some(({ x, y }) => x > 260 && x < 1440 && y > 0 && y < 900),
    );
    expect(onStage.length).toBeGreaterThanOrEqual(2);
  });

  it("never draws a body part thinner than a cell", () => {
    const sea = school(5);
    sea.settle();
    for (const creature of sea.creatures) {
      const body = sea.limbs(creature, 5).filter(({ gain }) => gain === 1);
      expect(body).toHaveLength(creature.spine.length - 1);
      expect(Math.min(...body.map(({ endRadius }) => endRadius))).toBeGreaterThanOrEqual(5);
    }
  });
});
