// Colours that must show as they are (the heat map's legend, the lines drawn over the model) under the stage's Neutral
// tone mapping. WebGLRenderer honours a material's `toneMapped: false`; three r187's WebGPURenderer doesn't: with tone
// mapping or an output colour space it draws into a framebuffer target and maps the whole frame in one output pass
// (Renderer.needsFrameBufferTarget), so a material's flag changes nothing there. On that renderer such colours are given
// pre-compensated: the linear colour that three's Neutral curve (Khronos PBR Neutral, ToneMappingFunctions.js) maps onto
// the wanted one. No three.js here, so it can be tested on its own.

const START = 0.8 - 0.04;
const DESAT = 0.15;
const D = 1 - START;

/** three's neutralToneMapping on linear RGB (exposure 1): for the tests, and to check an inverse. */
export function neutral([r, g, b]) {
  const x = Math.min(r, g, b);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  let c = [r - offset, g - offset, b - offset];
  const peak = Math.max(...c);
  if (peak < START) return c;
  const newPeak = 1 - (D * D) / (peak + D - START);
  c = c.map((v) => (v * newPeak) / peak);
  const k = 1 - 1 / (DESAT * (peak - newPeak) + 1);
  return c.map((v) => v + (newPeak - v) * k);
}

/** The brightest peak the inverse aims for: the curve only reaches 1 at infinity, so a channel at 1 asks for the endless. */
export const MAX_PEAK = 0.98;

/**
 * The linear RGB that neutral() maps onto `want` (linear RGB, each 0–1). Exact for every colour the curve can give up to
 * a peak of MAX_PEAK; a brighter colour is aimed at that peak, keeping its hue (a light colour with a channel at 1 would
 * otherwise come back hundreds of times too bright). A channel that would have to go below zero is clamped.
 */
export function unneutral([r, g, b]) {
  let c = [r, g, b];
  const top = Math.max(...c);
  if (top > MAX_PEAK) c = c.map((v) => (v * MAX_PEAK) / top);
  const newPeak = Math.max(...c);
  if (newPeak >= START) {
    // undo the desaturation and the compression of the peak
    const peak = Math.min((D * D) / Math.max(1e-6, 1 - newPeak) - D + START, 1e3);
    const k = 1 - 1 / (DESAT * (peak - newPeak) + 1);
    c = c.map((v) => (v - newPeak * k) / (1 - k));
    c = c.map((v) => (v * peak) / newPeak);
  }
  // undo the toe: the offset taken off every channel, set by the smallest one before it was taken
  const m1 = Math.min(...c);
  const m = m1 < 0.04 ? Math.sqrt(Math.max(0, m1) / 6.25) : m1 + 0.04; // m - offset(m) = 6.25 m² below 0.08, else m - 0.04
  const offset = m - m1;
  return c.map((v) => Math.max(0, v + offset));
}

/**
 * For a renderer that tone-maps every pixel (WebGPURenderer): set `color` (a THREE.Color, linear working space) to what
 * shows as it is now. A no-op where `toneMapping` isn't Neutral. → the color
 */
export function untone(color, { neutralMapping = true } = {}) {
  if (!neutralMapping) return color;
  const [r, g, b] = unneutral([color.r, color.g, color.b]);
  return color.setRGB(r, g, b);
}
