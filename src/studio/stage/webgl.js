// Kept apart from engine.js so a screen can ask without loading three.js.
let webgl = null;
/** Whether this browser can draw the stage at all: WebGPU (the engine's first choice) or WebGL. */
export function hasGPU() {
  return !!globalThis.navigator?.gpu || hasWebGL();
}
/** Whether this browser can draw WebGL at all (happy-dom in the tests cannot). */
export function hasWebGL() {
  if (webgl !== null) return webgl;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    webgl = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webgl = false;
  }
  return webgl;
}
