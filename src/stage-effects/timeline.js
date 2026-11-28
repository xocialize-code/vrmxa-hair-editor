// The build-up reveal's timing, as plain numbers: no three.js, so it can be tested in Node.
//
// One reveal runs from t = 0 to t = 1 of its duration. Three things move:
//   wire   the glowing wireframe climbs from the floor to the top of the model
//   solid  the real model follows it up, a little behind; the glowing band sits where they meet
//   fade   the wireframe left above the band fades away at the end
// Each is 0 or 1 outside its own window and eased inside it.

export const WINDOWS = Object.freeze({
  wire: [0.0, 0.5],
  solid: [0.2, 0.92],
  fade: [0.8, 1.0],
});

export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const easeOutCubic = (x) => 1 - (1 - x) ** 3;
export const easeInOutCubic = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

const phase = ([a, b], t) => clamp01((t - a) / (b - a));

/** Where each layer stands at time t (0 to 1). */
export function revealState(t) {
  const tt = clamp01(t);
  const wire = easeOutCubic(phase(WINDOWS.wire, tt));
  const solid = easeInOutCubic(phase(WINDOWS.solid, tt));
  const fade = 1 - phase(WINDOWS.fade, tt);
  // the ring at the cut shows while the solid layer is climbing, and fades in and out with it
  const ring = Math.sin(Math.PI * phase(WINDOWS.solid, tt)) * fade;
  return { t: tt, wire, solid, fade, ring };
}

/**
 * The state for a reveal running in either direction. 'out' is the same reveal played backwards:
 * the wire appears over the model, the model comes apart from the top down, and the wire sinks
 * back into the floor.
 */
export function stateAt(t, direction = 'in') {
  return revealState(direction === 'out' ? 1 - t : t);
}

/**
 * Heights in world units for a model from minY to maxY.
 * The cuts start a little below the floor and end a little above the top, so nothing is left
 * half-shown at either end.
 */
export function revealHeights(state, minY, maxY) {
  const h = Math.max(maxY - minY, 1e-6);
  const pad = h * 0.03;
  const from = minY - pad;
  const span = h + 2 * pad;
  return {
    wireTop: from + state.wire * span,
    solidCut: from + state.solid * span,
    band: h * 0.035,
  };
}

/** How long a reveal lasts, in seconds, for the size of what changed. */
export function revealDuration(kind = 'model') {
  return kind === 'item' ? 0.9 : 1.6;
}
