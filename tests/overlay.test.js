// The overlay module's choices that don't need a GPU: which line classes a renderer takes, and the point layout.
// Drawing itself is checked in the browser on both backends (README: window.__hairEditor).
import { describe, it, expect } from 'vitest';
import { lineKind, flatten } from '../src/viewport/overlay.js';

describe('overlay', () => {
  it('takes the WebGPU lines on a WebGPURenderer and the classic ones otherwise', () => {
    expect(lineKind({ isWebGPURenderer: true })).toBe('webgpu');
    expect(lineKind({ isWebGLRenderer: true })).toBe('webgl');
    expect(lineKind(null)).toBe('webgl');
  });

  it('flattens head-space points for LineGeometry', () => {
    expect(flatten([[1, 2, 3], [4, 5, 6]])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(flatten([])).toEqual([]);
  });
});
