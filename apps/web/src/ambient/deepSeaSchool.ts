/** The animals of the deep sea backdrop: who swims in, where they go, and the shape of each. */

export type SpeciesName = "whale" | "hammerhead" | "shark" | "manta" | "dolphin";

type Range = readonly [min: number, max: number];
type Point = { x: number; y: number };

type Species = Readonly<{
  /** Relative chance to arrive next. */
  weight: number;
  size: Range;
  /** CSS pixels per second. */
  speed: Range;
  turn: number;
  segments: number;
  segmentLength: number;
  waveAmplitude: number;
  waveFrequency: number;
  scale: number;
  pack: Range;
}>;

const SPECIES: Readonly<Record<SpeciesName, Species>> = {
  whale: {
    weight: 2,
    size: [0.75, 1.1],
    speed: [28, 40],
    turn: 0.3,
    segments: 34,
    segmentLength: 16.5,
    waveAmplitude: 0.24,
    waveFrequency: 1.4,
    scale: 1.55,
    pack: [1, 1],
  },
  hammerhead: {
    weight: 4,
    size: [0.6, 1.15],
    speed: [38, 60],
    turn: 0.46,
    segments: 26,
    segmentLength: 17,
    waveAmplitude: 0.32,
    waveFrequency: 2.15,
    scale: 1.56,
    pack: [1, 2],
  },
  shark: {
    weight: 5,
    size: [0.6, 1.45],
    speed: [42, 72],
    turn: 0.54,
    segments: 24,
    segmentLength: 14,
    waveAmplitude: 0.3,
    waveFrequency: 2.5,
    scale: 1.36,
    pack: [1, 2],
  },
  manta: {
    weight: 2,
    size: [0.8, 1.3],
    speed: [34, 50],
    turn: 0.42,
    segments: 18,
    segmentLength: 12,
    waveAmplitude: 0.14,
    waveFrequency: 1.5,
    scale: 1.35,
    pack: [1, 2],
  },
  dolphin: {
    weight: 3,
    size: [0.8, 1.2],
    speed: [58, 86],
    turn: 0.72,
    segments: 18,
    segmentLength: 10,
    waveAmplitude: 0.36,
    waveFrequency: 3,
    scale: 1.15,
    pack: [2, 4],
  },
};
const SPECIES_NAMES = Object.keys(SPECIES) as SpeciesName[];

export type Creature = {
  readonly kind: SpeciesName;
  readonly spine: Point[];
  readonly route: Point[];
  readonly speed: number;
  readonly turn: number;
  readonly segmentLength: number;
  readonly waveAmplitude: number;
  readonly waveFrequency: number;
  readonly scale: number;
  /** Start of the body's color run on the spectrum, and how far it runs from head to tail. */
  readonly hue: number;
  readonly hueSpan: number;
  readonly seed: number;
  readonly phase: number;
  readonly born: number;
  angle: number;
  spin: number;
  legStarted: number;
  exitAngle: number;
  seen: boolean;
};

/** One tapered capsule. A body is a chain of them, and so is each fin. */
export type Limb = Readonly<{
  ax: number;
  ay: number;
  bx: number;
  by: number;
  startRadius: number;
  endRadius: number;
  gain: number;
  /** Position along the body, 0 at the head. */
  along: number;
}>;

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const taper = (progress: number, power: number) => Math.pow(Math.max(0, 1 - progress), power);

function bodyRadius(kind: SpeciesName, u: number): number {
  switch (kind) {
    case "whale":
      if (u < 0.15) return 24 + Math.sin((u / 0.15) * Math.PI * 0.5) * 16;
      if (u < 0.44) return 40 - (u - 0.15) * 30;
      return 31.3 * taper((u - 0.44) / 0.56, 1.32);
    case "hammerhead": {
      if (u < 0.08) return 11 + u * 65;
      const belly = (u - 0.08) / 0.28;
      if (u < 0.36) return 16.2 + Math.sin(belly * Math.PI) * 6 + belly * 5.8;
      return 22 * taper((u - 0.36) / 0.64, 1.25);
    }
    case "shark":
      if (u < 0.22) return 6 + Math.pow(u / 0.22, 0.72) * 20;
      return 26 * taper((u - 0.22) / 0.78, 1.3);
    case "manta":
      if (u < 0.3) return 13 + Math.sin((u / 0.3) * Math.PI * 0.5) * 13;
      return 26 * taper((u - 0.3) / 0.42, 1.3);
    case "dolphin":
      if (u < 0.16) return 4 + Math.pow(u / 0.16, 0.78) * 13.5;
      return 17.5 * taper((u - 0.16) / 0.84, 1.35);
  }
}

/** Fins as [position along the body, span, sweep back, root radius, tip radius]. */
function finsOf(creature: Creature, time: number): ReadonlyArray<readonly number[]> {
  switch (creature.kind) {
    case "whale":
      return [
        [0.24, 78, 50, 18, 2],
        [1, 50, 30, 10, 2],
      ];
    case "hammerhead":
      return [
        [0.04, 38, 5, 9, 7],
        [0.27, 52, 42, 14, 1.5],
        [0.62, 21, 18, 7, 1.5],
        [1, 34, 32, 8, 1.5],
      ];
    case "shark":
      return [
        [0.28, 52, 42, 14, 1.5],
        [0.62, 21, 18, 7, 1.5],
        [1, 32, 30, 8, 1.5],
      ];
    case "manta": {
      const flap = 1 + 0.13 * Math.sin(time * creature.waveFrequency * 1.3 + creature.phase);
      return [
        [0.2, 92 * flap, 46, 30, 2],
        [0.06, 9, -16, 5, 3],
      ];
    }
    case "dolphin":
      return [
        [0.3, 30, 24, 10, 1.5],
        [1, 24, 15, 7, 1.5],
      ];
  }
}

const FIN_STEPS = 5;

export class DeepSeaSchool {
  readonly creatures: Creature[] = [];
  readonly pointer: Point = { x: -9999, y: -9999 };
  time = 0;
  width = 0;
  height = 0;
  /** Where the open water starts; the sidebar covers what is left of it. */
  stageLeft = 0;
  scale = 1;
  /** How many animals may be on stage before no more arrive. */
  capacity = 4;

  readonly #random: () => number;
  #nextArrival = 0;
  #crowd = 0;
  #lastKind: SpeciesName | null = null;

  constructor(random: () => number = Math.random) {
    this.#random = random;
  }

  between(min: number, max: number): number {
    return min + this.#random() * (max - min);
  }

  resize(width: number, height: number): void {
    const scaleX = this.width > 0 ? width / this.width : 1;
    const scaleY = this.height > 0 ? height / this.height : 1;
    this.width = width;
    this.height = height;
    this.scale = clamp(Math.min(width / 1440, height / 820), 0.46, 1.25);
    for (const { spine, route } of this.creatures) {
      for (const point of [...spine, ...route]) {
        point.x *= scaleX;
        point.y *= scaleY;
      }
    }
  }

  advance(seconds: number): void {
    this.time += seconds;
    this.#updatePopulation();
    for (const creature of this.creatures) this.#swim(creature, seconds);
  }

  /** Swims ahead without drawing, so the first frame already has animals on stage. */
  settle(): void {
    for (let step = 0; step < 60 * 60; step++) {
      if (step >= 60 * 14 && this.creatures.filter((c) => this.#share(c) > 0.6).length >= 2) return;
      this.advance(1 / 60);
    }
  }

  #share({ spine }: Creature): number {
    const inside = spine.filter(
      ({ x, y }) => x > this.stageLeft && x < this.width && y > 0 && y < this.height,
    ).length;
    return inside / spine.length;
  }

  #isVisible({ spine, scale }: Creature): boolean {
    const margin = 70 * scale * this.scale;
    return spine.some(
      ({ x, y }) =>
        x > this.stageLeft - margin &&
        x < this.width + margin &&
        y > -margin &&
        y < this.height + margin,
    );
  }

  #updatePopulation(): void {
    for (let index = this.creatures.length - 1; index >= 0; index--) {
      const creature = this.creatures[index]!;
      if (this.#isVisible(creature)) creature.seen = true;
      else if (creature.seen || this.time - creature.born > 45) this.creatures.splice(index, 1);
    }
    if (this.creatures.length === 0) {
      this.#nextArrival = Math.min(this.#nextArrival, this.time + 1.2);
    }
    if (this.time < this.#nextArrival || this.creatures.length >= this.capacity + this.#crowd) {
      return;
    }
    this.#arrive();
    this.#crowd = Math.floor(this.between(0, 3));
    this.#nextArrival = this.time + this.between(2, 8);
  }

  #pickKind(): SpeciesName {
    const whaleHere = this.creatures.some(({ kind }) => kind === "whale");
    const pool = SPECIES_NAMES.filter(
      (kind) => kind !== this.#lastKind && !(kind === "whale" && whaleHere),
    );
    let dice = this.#random() * pool.reduce((sum, kind) => sum + SPECIES[kind].weight, 0);
    for (const kind of pool) {
      dice -= SPECIES[kind].weight;
      if (dice < 0) return kind;
    }
    return "shark";
  }

  /** A pack enters from a random edge, visits a few spots, and leaves. */
  #arrive(): void {
    const { width, height, scale, stageLeft } = this;
    const stageWidth = width - stageLeft;
    const kind = this.#pickKind();
    this.#lastKind = kind;
    const species = SPECIES[kind];
    const outside = (kind === "whale" || kind === "manta" ? 150 : 90) * scale;
    const fromSide = this.#random() * (width + height) < height;
    const nearEdge = this.#random() < 0.5;
    const start: Point = fromSide
      ? { x: nearEdge ? stageLeft - outside : width + outside, y: height * this.between(0.1, 0.9) }
      : {
          x: stageLeft + stageWidth * this.between(0.1, 0.9),
          y: nearEdge ? -outside : height + outside,
        };
    const route = Array.from({ length: Math.floor(this.between(2, 5)) }, () => ({
      x: stageLeft + stageWidth * this.between(0.12, 0.88),
      y: height * this.between(0.14, 0.86),
    }));
    const angle = Math.atan2(route[0]!.y - start.y, route[0]!.x - start.x);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const hue = this.#random();
    const hueSpan = this.between(0.18, 0.4) * (this.#random() < 0.5 ? -1 : 1);
    const speed = this.between(...species.speed);
    const count = Math.floor(this.between(species.pack[0], species.pack[1] + 1));

    for (let index = 0; index < count; index++) {
      // Companions trail behind to either side.
      const size = this.between(...species.size) * (index > 0 ? 0.85 : 1);
      const segmentLength = species.segmentLength * size;
      const length = species.segments * segmentLength * scale;
      const lag = index * length * 0.42;
      const aside = (index % 2 === 1 ? 1 : -1) * Math.ceil(index / 2) * length * 0.42;
      const x = start.x - cos * lag - sin * aside;
      const y = start.y - sin * lag + cos * aside;
      const stray = 60 * index * scale;
      this.creatures.push({
        kind,
        angle,
        segmentLength,
        hueSpan,
        spin: 0,
        seed: this.#random() * 40,
        phase: this.#random() * 6.3,
        speed: speed * this.between(0.95, 1.05),
        turn: species.turn,
        scale: species.scale * size,
        waveAmplitude: species.waveAmplitude * this.between(0.85, 1.15),
        waveFrequency: species.waveFrequency / Math.sqrt(size),
        hue: hue + index * 0.05,
        born: this.time,
        legStarted: this.time,
        exitAngle: angle,
        seen: false,
        route: route.map((point) => ({
          x: point.x + this.between(-stray, stray),
          y: point.y + this.between(-stray, stray),
        })),
        spine: Array.from({ length: species.segments }, (_, segment) => ({
          x: x - cos * segment * segmentLength * scale,
          y: y - sin * segment * segmentLength * scale,
        })),
      });
    }
    // Larger animals first, so smaller ones are drawn over them.
    this.creatures.sort(
      (a, b) => b.spine.length * b.segmentLength - a.spine.length * a.segmentLength,
    );
  }

  #swim(creature: Creature, seconds: number): void {
    const { spine, route } = creature;
    const { time, scale, pointer } = this;
    const head = spine[0]!;
    const length = spine.length * creature.segmentLength * scale;
    const wander =
      Math.sin(time * 0.28 + creature.seed * 2.1) * 0.34 +
      Math.cos(time * 0.16 + creature.seed * 4.7) * 0.24;
    let turn = wander * creature.turn * 0.7;

    let aim = creature.exitAngle;
    const next = route[0];
    if (next) {
      aim = Math.atan2(next.y - head.y, next.x - head.x);
      const reached =
        Math.hypot(next.x - head.x, next.y - head.y) < Math.max(120 * scale, length * 0.32);
      if (reached || time - creature.legStarted > 22) {
        route.shift();
        creature.legStarted = time;
        creature.exitAngle = creature.angle + this.between(-0.7, 0.7);
      }
    }
    turn += clamp(wrapAngle(aim - creature.angle), -1, 1) * creature.turn * 1.3;

    const pointerX = head.x - pointer.x;
    const pointerY = head.y - pointer.y;
    const pointerDistance = Math.hypot(pointerX, pointerY);
    const startled = pointerDistance < 180 && pointerDistance > 1;
    if (startled) {
      const away = wrapAngle(Math.atan2(pointerY, pointerX) - creature.angle);
      turn += away * 0.85 * (1 - pointerDistance / 180);
    }

    const shoulder = spine[spine.length >> 2]!;
    const reach = length * 0.42 + 50 * scale;
    for (const other of this.creatures) {
      if (other === creature) continue;
      for (let index = 0; index < other.spine.length; index += 6) {
        const point = other.spine[index]!;
        const distance = Math.hypot(point.x - shoulder.x, point.y - shoulder.y);
        if (distance >= reach) continue;
        const bearing = Math.atan2(point.y - shoulder.y, point.x - shoulder.x);
        turn -= Math.sign(wrapAngle(bearing - creature.angle)) * 0.22 * (1 - distance / reach);
      }
    }

    // The turning circle grows with body length, so a whale never curls into itself.
    const limit = (creature.speed / (length * 0.27)) * (startled ? 1.7 : 1);
    creature.spin += (clamp(turn, -limit, limit) - creature.spin) * Math.min(1, seconds * 2.2);
    creature.angle += creature.spin * seconds;

    const beat = time * creature.waveFrequency + creature.phase;
    const heading = creature.angle + Math.sin(beat) * creature.waveAmplitude * 0.26;
    head.x += Math.cos(heading) * creature.speed * seconds;
    head.y += Math.sin(heading) * creature.speed * seconds;
    const gap = creature.segmentLength * scale;
    for (let index = 1; index < spine.length; index++) {
      const ahead = spine[index - 1]!;
      const point = spine[index]!;
      const u = index / (spine.length - 1);
      const direction =
        Math.atan2(point.y - ahead.y, point.x - ahead.x) +
        Math.sin(beat - index * 0.38) * creature.waveAmplitude * 0.042 * (0.25 + u * 1.25);
      point.x = ahead.x + Math.cos(direction) * gap;
      point.y = ahead.y + Math.sin(direction) * gap;
    }
  }

  /** `thinnest` keeps narrow parts at least one grid cell wide, so a tail never comes off. */
  limbs(creature: Creature, thinnest: number): Limb[] {
    const { spine, kind } = creature;
    const last = spine.length - 1;
    const scale = creature.scale * this.scale;
    const limbs: Limb[] = [];
    for (let index = 0; index < last; index++) {
      const a = spine[index]!;
      const b = spine[index + 1]!;
      limbs.push({
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        startRadius: Math.max(thinnest, bodyRadius(kind, index / last) * scale),
        endRadius: Math.max(thinnest, bodyRadius(kind, (index + 1) / last) * scale),
        gain: 1,
        along: index / last,
      });
    }
    for (const [position = 0, span = 0, sweep = 0, root = 0, tip = 0] of finsOf(
      creature,
      this.time,
    )) {
      const at = Math.round(position * last);
      const base = spine[at]!;
      const before = spine[Math.max(0, at - 1)]!;
      const after = spine[Math.min(last, at + 1)]!;
      const forward = Math.atan2(before.y - after.y, before.x - after.x);
      const cos = Math.cos(forward);
      const sin = Math.sin(forward);
      for (const side of [1, -1]) {
        // Runs outward, then curves back toward the tip.
        const point = (t: number): Point => {
          const out = span * t * side;
          const back = sweep * Math.pow(t, 1.8);
          return {
            x: base.x + (-sin * out - cos * back) * scale,
            y: base.y + (cos * out - sin * back) * scale,
          };
        };
        const radius = (t: number) =>
          Math.max(thinnest * (1 - t * 0.25), (tip + (root - tip) * (1 - t)) * scale);
        for (let step = 0; step < FIN_STEPS; step++) {
          const from = point(step / FIN_STEPS);
          const to = point((step + 1) / FIN_STEPS);
          limbs.push({
            ax: from.x,
            ay: from.y,
            bx: to.x,
            by: to.y,
            startRadius: radius(step / FIN_STEPS),
            endRadius: radius((step + 1) / FIN_STEPS),
            gain: 0.8,
            along: at / last + step * 0.05,
          });
        }
      }
    }
    return limbs;
  }
}
