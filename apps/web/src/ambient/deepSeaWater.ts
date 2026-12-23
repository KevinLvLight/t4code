/** The water of the deep sea backdrop: a WebGL grid of dim characters with drifting light. */

export const MAX_RIPPLES = 8;

const VERTEX = "attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }";

const FRAGMENT = `
precision highp float;
uniform sampler2D uCells;
uniform sampler2D uGlyphs;
uniform vec2 uRes, uCell, uGrid, uSeed;
uniform float uDpr, uTime, uCount;
uniform vec4 uWaves[${MAX_RIPPLES}];
uniform float uWaveSeed[${MAX_RIPPLES}];
uniform vec3 uSpectrum[6];

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Noise that forms and dissolves in place: cross-fades between unrelated fields. Dividing by the
// blend's deviation keeps its contrast steady halfway through.
float living(vec2 p, float t) {
  float k = floor(t), f = t - k;
  f = f * f * (3.0 - 2.0 * f);
  vec2 a = vec2(hash(vec2(k, 3.7)), hash(vec2(k, 9.1))) * 90.0 + uSeed;
  vec2 b = vec2(hash(vec2(k + 1.0, 3.7)), hash(vec2(k + 1.0, 9.1))) * 90.0 + uSeed;
  float v = (noise(p + a) - 0.5) * (1.0 - f) + (noise(p + b) - 0.5) * f;
  return 0.5 + v / sqrt((1.0 - f) * (1.0 - f) + f * f);
}
vec3 spectrum(float h) {
  float f = fract(h) * 6.0;
  vec3 c = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float d = abs(f - float(i));
    c += uSpectrum[i] * max(0.0, 1.0 - min(d, 6.0 - d));
  }
  return c;
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 cell = floor(px / uCell);
  vec4 data = texture2D(uCells, (cell + 0.5) / uGrid);
  if (data.g < 0.004) { gl_FragColor = vec4(0.0); return; }
  vec2 inside = px - cell * uCell;
  float glyph = floor(data.r * 255.0 + 0.5);
  float ink = texture2D(uGlyphs, vec2((glyph * uCell.x + inside.x) / (uCount * uCell.x), inside.y / uCell.y)).r;

  vec2 q = (cell + 0.5) * uCell / uDpr;
  float wide = smoothstep(0.46, 0.84, living(q / vec2(250.0, 140.0), uTime * 0.17));
  float small = smoothstep(0.56, 0.88, living(q / vec2(92.0, 56.0) + 17.0, uTime * 0.29 + 0.5));
  float grain = 0.45 + 0.55 * living(q / vec2(30.0, 22.0) + 41.0, uTime * 0.40);
  // Single characters light up now and then, each on its own schedule.
  float beat = uTime * (0.22 + 0.35 * hash(cell + uSeed)) + 20.0 * hash(cell + 5.0);
  float spark = step(0.962, hash(cell + floor(beat) * 7.31 + uSeed)) * sin(fract(beat) * 3.1415927);
  float level = 0.045 + 0.25 * max(wide, small * 0.8) * grain + 0.30 * spark;

  float tint = max(smoothstep(0.46, 0.74, living(q / 320.0 + 71.0, uTime * 0.11)), spark * 0.8);
  float hue = noise(q / 620.0 + uSeed + uTime * 0.02) * 1.5 + uTime * 0.008;
  vec3 color = mix(vec3(0.58, 0.61, 0.69), spectrum(hue), tint * 0.9);

  // Ripples are one wide, soft band each. Uneven speed and strength keep them from being circles.
  float crest = 0.0;
  vec3 glow = vec3(0.0);
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 w = uWaves[i];
    if (w.w <= 0.0) continue;
    vec2 away = q - w.xy;
    float dist = length(away);
    if (dist > w.z * 1.5 + 270.0) continue;
    vec2 dir = away / max(dist, 0.001);
    float id = uWaveSeed[i];
    float lean = noise(dir * 1.5 + id) - 0.5;
    float bump = noise(q / 110.0 + id * 1.7) - 0.5;
    float d = dist * (1.0 + 0.62 * lean) - w.z + bump * 120.0 * smoothstep(0.0, 170.0, dist);
    float force = 0.22 + 0.78 * smoothstep(0.22, 0.66, noise(dir * 1.7 + id * 3.1));
    float width = d > 0.0 ? 26.0 : 62.0;
    float k = w.w * force * exp(-d * d / (width * width));
    crest += k;
    glow += k * spectrum(id + lean * 0.35);
  }
  float swell = crest / (1.0 + 0.9 * crest);
  color = mix(color, glow / max(crest, 0.001), clamp(swell * 3.2, 0.0, 0.92));
  level += swell * 1.05;

  float a = ink * clamp(level, 0.0, 1.0) * data.g;
  gl_FragColor = vec4(color * a, a);
}
`;

export type Ripple = Readonly<{
  x: number;
  y: number;
  born: number;
  power: number;
  speed: number;
  life: number;
  seed: number;
}>;

export type WaterGrid = Readonly<{
  columns: number;
  rows: number;
  cellWidth: number;
  cellHeight: number;
  pixelRatio: number;
  font: string;
}>;

export type Water = Readonly<{
  resize: (grid: WaterGrid) => void;
  /** `cells` holds glyph index and brightness in red and green, one texel per character. */
  draw: (cells: Uint8Array, time: number, ripples: readonly Ripple[]) => void;
  dispose: () => void;
}>;

function compile(gl: WebGLRenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

/** Returns null where WebGL is unavailable; the animals still draw without the water. */
export function createWater(
  canvas: HTMLCanvasElement,
  glyphs: string,
  spectrum: ReadonlyArray<readonly [number, number, number]>,
): Water | null {
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: false,
    powerPreference: "low-power",
  });
  const program = gl ? compile(gl) : null;
  if (!gl || !program) return null;
  gl.useProgram(program);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const textures = [gl.TEXTURE0, gl.TEXTURE1].map((unit) => {
    const texture = gl.createTexture();
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  });
  const locations = new Map<string, WebGLUniformLocation | null>();
  const uniform = (name: string) => {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
    return locations.get(name) ?? null;
  };
  gl.uniform1i(uniform("uCells"), 0);
  gl.uniform1i(uniform("uGlyphs"), 1);
  gl.uniform1f(uniform("uCount"), glyphs.length);
  gl.uniform2f(uniform("uSeed"), Math.random() * 200, Math.random() * 200);
  gl.uniform3fv(uniform("uSpectrum"), new Float32Array(spectrum.flat().map((v) => v / 255)));
  const waves = new Float32Array(MAX_RIPPLES * 4);
  const waveSeeds = new Float32Array(MAX_RIPPLES);
  let columns = 0;
  let rows = 0;

  return {
    resize(grid) {
      columns = grid.columns;
      rows = grid.rows;
      const sheet = document.createElement("canvas");
      sheet.width = grid.cellWidth * glyphs.length;
      sheet.height = grid.cellHeight;
      const context = sheet.getContext("2d");
      if (!context) return;
      context.fillStyle = "#000";
      context.fillRect(0, 0, sheet.width, sheet.height);
      context.fillStyle = "#fff";
      context.font = grid.font;
      context.textAlign = "center";
      context.textBaseline = "middle";
      Array.from(glyphs).forEach((glyph, index) => {
        context.fillText(glyph, (index + 0.5) * grid.cellWidth, grid.cellHeight * 0.53);
      });
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniform("uRes"), canvas.width, canvas.height);
      gl.uniform2f(uniform("uCell"), grid.cellWidth, grid.cellHeight);
      gl.uniform2f(uniform("uGrid"), columns, rows);
      gl.uniform1f(uniform("uDpr"), grid.pixelRatio);
    },
    draw(cells, time, ripples) {
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, columns, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, cells);
      waves.fill(0);
      ripples.slice(0, MAX_RIPPLES).forEach((ripple, index) => {
        const age = time - ripple.born;
        if (age < 0) return;
        const strength = ripple.power * Math.min(1, age / 0.45) * (1 - age / ripple.life);
        waves.set([ripple.x, ripple.y, age * ripple.speed, strength], index * 4);
        waveSeeds[index] = ripple.seed;
      });
      gl.uniform4fv(uniform("uWaves"), waves);
      gl.uniform1fv(uniform("uWaveSeed"), waveSeeds);
      gl.uniform1f(uniform("uTime"), time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      for (const texture of textures) gl.deleteTexture(texture);
      gl.deleteBuffer(quad);
      gl.deleteProgram(program);
    },
  };
}
