import { observeResize } from "../lib/observeResize";
import type { AmbientScene } from "./ambientScene";
import { DeepSeaSchool } from "./deepSeaSchool";
import { createWater, MAX_RIPPLES, type Ripple, type WaterGrid } from "./deepSeaWater";

// The sea is a grid of characters. The animals have no outline or fill of their own: the cells
// they cover light up in color, and the cells around them go dark.
const CELL_WIDTH = 7;
const CELL_HEIGHT = 11;
const WATER_GLYPHS = "0123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
const KANA = "ｱｳｴｶｷｸｹｼｽﾂﾃﾅﾆﾇﾈﾊﾋﾎﾑﾒﾓﾗﾘﾜ";
/** From sparse to dense: thin marks along an animal's edge, heavy glyphs along its back. */
const BODY_GLYPHS = [
  "·.:·'",
  '-+=:~;^"*<>',
  "0123456789acehiknorstuvxyzACEFHJKLPTUVXYZλπσφψξδτИЛЯЦЧЭ<>{}[]()/\\|?!*+=ｱｳｶｸｼｽﾂﾅﾆﾊﾋﾘﾜ",
  "0235689ABDEGHKMNQRSWXZmwgk#%@&$ΩΣΦΨΞΔЖЮШЩФБｴｷｹﾇﾈﾎﾑﾒﾓﾗ",
].map((glyphs) => Array.from(glyphs));
const ATLAS_GLYPHS = [...new Set(BODY_GLYPHS.flat())];
const BODY_GLYPH_INDEXES = BODY_GLYPHS.map((glyphs) =>
  glyphs.map((glyph) => ATLAS_GLYPHS.indexOf(glyph)),
);

const SPECTRUM = [
  [72, 138, 255],
  [158, 120, 250],
  [255, 104, 128],
  [255, 190, 60],
  [74, 226, 160],
  [64, 200, 255],
] as const;
const HUES = 36;
const HIGHLIGHT_ROW = HUES;

const FRAME_MS = { full: 1000 / 60, quiet: 1000 / 30, unfocused: 1000 / 15 } as const;
const MEASURE_INTERVAL_S = 0.5;
const STAGE_SELECTOR = "[data-slot='sidebar-inset']";
const SHADE_SELECTOR = "[data-ambient-shade], [data-chat-header]";
/** Text that sits directly on the sea. Dense panels carry their own tint instead. */
const TEXT_SELECTOR =
  "[data-timeline-row-kind], [data-right-panel-tabbar], [data-right-panel-surface-content]:not(:has([data-ambient-surface='dense']))";
/** Pages without areas, and the areas that show the sea; the terminal covers it. */
const OPEN_WATER_AREAS = new Set([undefined, "home", "conversation", "composer", "panel"]);
const INTERACTIVE_SELECTOR =
  "a, button, input, textarea, select, [contenteditable], [role='button'], [data-chat-composer-form]";

function spectrumColor(hue: number): string {
  const position = (hue - Math.floor(hue)) * SPECTRUM.length;
  const index = Math.floor(position);
  const from = SPECTRUM[index % SPECTRUM.length]!;
  const to = SPECTRUM[(index + 1) % SPECTRUM.length]!;
  return `rgb(${from.map((value, channel) => Math.round(value + (to[channel]! - value) * (position - index))).join(",")})`;
}

const hueRow = (hue: number) => Math.floor((hue - Math.floor(hue)) * HUES);
const between = (min: number, max: number) => min + Math.random() * (max - min);

export type DeepSea = Readonly<{
  setScene: (scene: AmbientScene | null) => void;
  dispose: () => void;
}>;

/** Draws into `container`, which must cover the viewport. Stops while `setScene(null)`. */
export function createDeepSea(container: HTMLElement): DeepSea {
  const waterCanvas = document.createElement("canvas");
  const bodyCanvas = document.createElement("canvas");
  for (const canvas of [waterCanvas, bodyCanvas]) {
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
    container.append(canvas);
  }
  const water = createWater(waterCanvas, WATER_GLYPHS, SPECTRUM);
  const context = bodyCanvas.getContext("2d");
  const atlas = document.createElement("canvas");
  const school = new DeepSeaSchool();
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();

  let scene: AmbientScene | null = null;
  let grid: WaterGrid | null = null;
  // Sizes in CSS pixels; the grid holds device pixels.
  let cellWidth = CELL_WIDTH;
  let cellHeight = CELL_HEIGHT;
  let seeds = new Float32Array(0);
  /** Dims cells behind text. */
  let shade = new Float32Array(0);
  /** Dims cells around the animals, and clears the ones they cover. */
  let clearance = new Float32Array(0);
  let heat = new Float32Array(0);
  let along = new Float32Array(0);
  let cells = new Uint8Array(0);
  let streams: Array<{ speed: number; period: number; offset: number; decay: number }> = [];
  let ripples: Ripple[] = [];
  let lastRipple = -1;
  let nextWake = 0;
  let nextMeasure = 0;
  let frameHandle = 0;
  let lastFrame = 0;

  function buildAtlas({ cellWidth: width, cellHeight: height, font }: WaterGrid): void {
    atlas.width = width * ATLAS_GLYPHS.length;
    atlas.height = height * (HUES + 1);
    const sheet = atlas.getContext("2d");
    if (!sheet) return;
    sheet.font = font;
    sheet.textAlign = "center";
    sheet.textBaseline = "middle";
    for (let row = 0; row <= HUES; row++) {
      sheet.fillStyle = row === HIGHLIGHT_ROW ? "#fff" : spectrumColor(row / HUES);
      ATLAS_GLYPHS.forEach((glyph, index) => {
        sheet.save();
        sheet.beginPath();
        sheet.rect(index * width, row * height, width, height);
        sheet.clip();
        sheet.translate((index + 0.5) * width, (row + 0.53) * height);
        if (KANA.includes(glyph)) sheet.scale(-1, 1);
        sheet.fillText(glyph, 0, 0);
        sheet.restore();
      });
    }
  }

  function resize(): void {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    for (const canvas of [waterCanvas, bodyCanvas]) {
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
    }
    const deviceCellWidth = Math.round(CELL_WIDTH * pixelRatio);
    const deviceCellHeight = Math.round(CELL_HEIGHT * pixelRatio);
    cellWidth = deviceCellWidth / pixelRatio;
    cellHeight = deviceCellHeight / pixelRatio;
    grid = {
      columns: Math.ceil(width / cellWidth),
      rows: Math.ceil(height / cellHeight),
      cellWidth: deviceCellWidth,
      cellHeight: deviceCellHeight,
      pixelRatio,
      font: `700 ${10 * pixelRatio}px ui-monospace, "SF Mono", Menlo, "Hiragino Kaku Gothic ProN", "Yu Gothic", "MS Gothic", Consolas, monospace`,
    };
    const size = grid.columns * grid.rows;
    seeds = Float32Array.from({ length: size }, Math.random);
    shade = new Float32Array(size).fill(1);
    clearance = new Float32Array(size).fill(1);
    heat = new Float32Array(size);
    along = new Float32Array(size);
    cells = new Uint8Array(size * 4);
    streams = Array.from({ length: grid.columns }, () => ({
      speed: between(5, 14),
      period: between(26, 66),
      offset: between(0, 80),
      decay: between(0.07, 0.16),
    }));
    buildAtlas(grid);
    water?.resize(grid);
    school.stageLeft = readStageLeft();
    const first = school.width === 0;
    school.resize(width, height);
    if (first) school.settle();
    nextMeasure = 0;
  }

  function readStageLeft(): number {
    const stage = document.querySelector(STAGE_SELECTOR)?.getBoundingClientRect();
    return stage ? Math.max(0, stage.left - container.getBoundingClientRect().left) : 0;
  }

  /** Dims the cells behind one box, easing out over `feather` pixels around it. */
  function dim(rect: DOMRect, bounds: DOMRect, strength: number, feather: number): void {
    if (!grid || rect.width === 0 || rect.bottom < bounds.top || rect.top > bounds.bottom) return;
    const left = rect.left - bounds.left;
    const top = rect.top - bounds.top;
    const right = left + rect.width;
    const bottom = top + rect.height;
    const firstRow = Math.max(0, Math.floor((top - feather) / cellHeight));
    const lastRow = Math.min(grid.rows - 1, Math.floor((bottom + feather) / cellHeight));
    const firstColumn = Math.max(0, Math.floor((left - feather) / cellWidth));
    const lastColumn = Math.min(grid.columns - 1, Math.floor((right + feather) / cellWidth));
    for (let row = firstRow; row <= lastRow; row++) {
      const y = (row + 0.5) * cellHeight;
      const dy = Math.max(top - y, 0, y - bottom);
      for (let index = firstColumn; index <= lastColumn; index++) {
        const x = (index + 0.5) * cellWidth;
        const distance = Math.hypot(Math.max(left - x, 0, x - right), dy);
        const value = strength + (1 - strength) * Math.min(1, distance / feather);
        const cell = row * grid.columns + index;
        if (value < shade[cell]!) shade[cell] = value;
      }
    }
  }

  /** Reads layout, so it runs a few times a second and while scrolling, not on every frame. */
  function measure(): void {
    if (!grid || scene === null) return;
    school.stageLeft = readStageLeft();
    const bounds = container.getBoundingClientRect();
    shade.fill(1);
    for (const element of document.querySelectorAll(SHADE_SELECTOR)) {
      dim(element.getBoundingClientRect(), bounds, 0.22, 36);
    }
    // Follow each line of text, so the space beside a short line keeps its full brightness.
    const range = document.createRange();
    for (const row of document.querySelectorAll(TEXT_SELECTOR)) {
      const box = row.getBoundingClientRect();
      if (box.bottom < bounds.top || box.top > bounds.bottom) continue;
      const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        if (!node.nodeValue?.trim()) continue;
        range.selectNodeContents(node);
        for (const line of range.getClientRects()) dim(line, bounds, 0.3, 12);
      }
    }
  }

  function addRipple(x: number, y: number, power: number): void {
    // Rapid clicks must not strobe.
    if (school.time - lastRipple < 0.35 || ripples.length >= MAX_RIPPLES - 1) return;
    lastRipple = school.time;
    const add = (dx: number, dy: number, delay: number, strength: number) =>
      ripples.push({
        x: x + dx,
        y: y + dy,
        born: school.time + delay,
        power: strength,
        speed: between(150, 215),
        life: between(2.8, 3.8),
        seed: between(0, 60),
      });
    add(0, 0, 0, power);
    if (power > 0.5 && Math.random() < 0.6) {
      const angle = between(0, Math.PI * 2);
      const distance = between(50, 130);
      add(
        Math.cos(angle) * distance,
        Math.sin(angle) * distance,
        between(0.3, 0.7),
        power * between(0.35, 0.55),
      );
    }
  }

  /** Brightness of the character stream falling through a cell; 1 at its head. */
  function stream(index: number, row: number, time: number): number {
    const { speed, period, offset, decay } = streams[index]!;
    const behind = (((time * speed + offset - row) % period) + period) % period;
    return Math.exp(-behind * decay);
  }

  function drawBodies({ columns, rows, cellWidth: tileWidth, cellHeight: tileHeight }: WaterGrid) {
    if (!context) return;
    const { time } = school;
    context.clearRect(0, 0, bodyCanvas.width, bodyCanvas.height);
    clearance.fill(1);
    const covered: number[] = [];
    // Smaller animals come last in the list and win a contested cell.
    for (let order = school.creatures.length - 1; order >= 0; order--) {
      const creature = school.creatures[order]!;
      const touched: number[] = [];
      for (const limb of school.limbs(creature, CELL_WIDTH * 0.72)) {
        const reach = Math.max(limb.startRadius, limb.endRadius);
        const dx = limb.bx - limb.ax;
        const dy = limb.by - limb.ay;
        const lengthSquared = dx * dx + dy * dy || 1;
        const firstColumn = Math.max(
          0,
          Math.floor((Math.min(limb.ax, limb.bx) - reach) / cellWidth),
        );
        const lastColumn = Math.min(
          columns - 1,
          Math.floor((Math.max(limb.ax, limb.bx) + reach) / cellWidth),
        );
        const firstRow = Math.max(0, Math.floor((Math.min(limb.ay, limb.by) - reach) / cellHeight));
        const lastRow = Math.min(
          rows - 1,
          Math.floor((Math.max(limb.ay, limb.by) + reach) / cellHeight),
        );
        for (let row = firstRow; row <= lastRow; row++) {
          const y = (row + 0.5) * cellHeight - limb.ay;
          for (let index = firstColumn; index <= lastColumn; index++) {
            const x = (index + 0.5) * cellWidth - limb.ax;
            const t = Math.min(1, Math.max(0, (x * dx + y * dy) / lengthSquared));
            const radius = limb.startRadius + (limb.endRadius - limb.startRadius) * t;
            const distance = Math.hypot(x - dx * t, y - dy * t) / radius;
            if (distance >= 1) continue;
            const value = Math.pow(1 - distance, 0.52) * limb.gain;
            const cell = row * columns + index;
            if (value <= heat[cell]!) continue;
            if (heat[cell] === 0) touched.push(cell);
            heat[cell] = value;
            along[cell] = limb.along + t * 0.04;
          }
        }
      }
      for (const cell of touched) {
        const value = heat[cell]!;
        heat[cell] = 0;
        if (clearance[cell] === 0) continue;
        clearance[cell] = 0;
        covered.push(cell);
        const index = cell % columns;
        const row = (cell - index) / columns;
        const flow = Math.max(stream(index, row, time), stream(index, row, time * 1.5 + 31));
        const alpha = (0.42 + value * 0.5) * (0.78 + flow * 0.55) * shade[cell]!;
        if (alpha < 0.02) continue;
        const density = value < 0.16 ? 0 : value < 0.28 ? 1 : value < 0.72 ? 2 : 3;
        const glyphs = BODY_GLYPH_INDEXES[density]!;
        const glyph = glyphs[Math.floor(seeds[cell]! * glyphs.length)]!;
        const color =
          flow > 0.93 && value > 0.35
            ? HIGHLIGHT_ROW
            : hueRow(creature.hue + along[cell]! * creature.hueSpan + time * 0.012);
        context.globalAlpha = Math.min(1, alpha);
        context.drawImage(
          atlas,
          glyph * tileWidth,
          color * tileHeight,
          tileWidth,
          tileHeight,
          index * tileWidth,
          row * tileHeight,
          tileWidth,
          tileHeight,
        );
      }
    }
    for (const cell of covered) {
      const index = cell % columns;
      const row = (cell - index) / columns;
      for (let y = Math.max(0, row - 2); y <= Math.min(rows - 1, row + 2); y++) {
        for (let x = Math.max(0, index - 3); x <= Math.min(columns - 1, index + 3); x++) {
          const near = y * columns + x;
          const value = 0.12 + 0.24 * Math.hypot((x - index) * 0.7, y - row);
          if (value < clearance[near]!) clearance[near] = value;
        }
      }
    }
  }

  function draw(): void {
    if (!grid) return;
    drawBodies(grid);
    if (!water) return;
    for (let cell = 0, offset = 0; cell < seeds.length; cell++, offset += 4) {
      cells[offset] = seeds[cell]! * WATER_GLYPHS.length;
      cells[offset + 1] = 255 * shade[cell]! * clearance[cell]!;
    }
    ripples = ripples.filter(({ born, life }) => school.time - born < life);
    water.draw(cells, school.time, ripples);
  }

  function drawStill(): void {
    if (scene === null) return;
    measure();
    draw();
  }

  function frame(now: number): void {
    frameHandle = 0;
    if (scene === null || document.hidden || calm.matches) return;
    frameHandle = requestAnimationFrame(frame);
    const interval = document.hasFocus() ? FRAME_MS[scene] : FRAME_MS.unfocused;
    if (now - lastFrame < interval - 2) return;
    const seconds = Math.min((now - lastFrame) / 1000, 0.1);
    lastFrame = now;
    school.advance(seconds);
    for (let count = Math.round(seeds.length * 0.16 * seconds); count > 0; count--) {
      seeds[Math.floor(Math.random() * seeds.length)] = Math.random();
    }
    if (school.time >= nextMeasure) {
      nextMeasure = school.time + MEASURE_INTERVAL_S;
      measure();
    }
    if (scene === "full" && school.time > nextWake) {
      nextWake = school.time + between(5, 9);
      const creature = school.creatures[Math.floor(Math.random() * school.creatures.length)];
      const tail = creature?.spine.at(-1);
      if (tail) addRipple(tail.x, tail.y, 0.34);
    }
    draw();
  }

  function start(): void {
    if (scene === null || document.hidden) return;
    if (calm.matches) {
      drawStill();
      return;
    }
    if (frameHandle !== 0) return;
    lastFrame = performance.now();
    frameHandle = requestAnimationFrame(frame);
  }

  const stopObserving = observeResize(container, () => {
    resize();
    // Resizing clears the canvases, and a paused or reduced-motion scene draws no next frame.
    drawStill();
  });
  const { signal } = events;
  document.addEventListener("visibilitychange", start, { signal });
  // Scroll events do not bubble. The dimmed cells must follow the text they sit behind.
  document.addEventListener("scroll", () => (nextMeasure = 0), {
    signal,
    capture: true,
    passive: true,
  });
  calm.addEventListener("change", start, { signal });
  window.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch") return;
      const bounds = container.getBoundingClientRect();
      school.pointer.x = event.clientX - bounds.left;
      school.pointer.y = event.clientY - bounds.top;
    },
    { signal, passive: true },
  );
  document.documentElement.addEventListener(
    "pointerleave",
    () => {
      school.pointer.x = school.pointer.y = -9999;
    },
    { signal },
  );
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (scene === null || calm.matches || !(event.target instanceof Element)) return;
      if (!event.target.closest(STAGE_SELECTOR)) return;
      const area = event.target.closest<HTMLElement>("[data-workspace-area]");
      if (!OPEN_WATER_AREAS.has(area?.dataset.workspaceArea)) return;
      if (event.target.closest(INTERACTIVE_SELECTOR)) return;
      addRipple(event.clientX, event.clientY, 0.8);
    },
    { signal, passive: true },
  );

  return {
    setScene(next) {
      scene = next;
      school.capacity = next === "quiet" ? 2 : 5;
      nextMeasure = 0;
      if (next === null) {
        cancelAnimationFrame(frameHandle);
        frameHandle = 0;
        return;
      }
      if (!grid) resize();
      start();
    },
    dispose() {
      cancelAnimationFrame(frameHandle);
      events.abort();
      stopObserving();
      water?.dispose();
      waterCanvas.remove();
      bodyCanvas.remove();
    },
  };
}
