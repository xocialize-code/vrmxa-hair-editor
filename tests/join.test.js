// Phase 4b: joining locks that grow together. Volume locks sharing a trunk: their facing walls are left out along the
// shared run, their bulge fades towards it, and the two locks' trunk vertices are welded into one surface (join.js,
// convert.js). Judged by the converted mesh: open edges (one face) and overfull edges (more than two faces).
import { describe, it, expect } from 'vitest';
import { newDocument, addCurve, addCurveFrom, appendAnchor, addWall } from '../src/core/document.js';
import { sharedRun, facingWalls } from '../src/core/join.js';
import { convertDocument, dedupeFaces } from '../src/core/convert.js';
import { wallMesh } from '../src/core/wall.js';
import { rigDocument } from '../src/core/rig.js';

function edgesOf(g) {
  const edges = new Map();
  for (const f of g.faces) f.forEach((a, k) => { const b = f[(k + 1) % f.length]; const key = a < b ? `${a}_${b}` : `${b}_${a}`; edges.set(key, (edges.get(key) || 0) + 1); });
  return { open: [...edges.values()].filter((n) => n === 1).length, over: [...edges.values()].filter((n) => n > 2).length };
}
const from = (doc, host, k, rest) => { const c = addCurveFrom(doc, host.anchors[0]); c.anchors.push(...host.anchors.slice(1, k)); for (const p of rest) appendAnchor(doc, c.id, p); return c; };
const ring = (doc, cs) => cs.map((c, i) => addWall(doc, c.id, cs[(i + 1) % cs.length].id));

// two volume locks (three curves each, a ring of walls) sharing a trunk from the root (a Y); `slant`: the back edge
// leaves the trunk one anchor later than the front
function yDoc({ segs = 1, bulge = 0.15, slant = false } = {}) {
  const doc = newDocument();
  const trunk = (z) => [[0.06, 0.17, z], [0.062, 0.13, z], [0.064, 0.09, z], [0.066, 0.05, z]];
  const af = addCurve(doc, [...trunk(0.095), [0.05, 0.0, 0.095]]);
  const ak = addCurve(doc, [...trunk(0.075), [0.05, 0.0, 0.075]]);
  const bf = from(doc, af, 3, [[0.08, 0.04, 0.095], [0.09, -0.01, 0.095]]);
  const bk = from(doc, ak, slant ? 4 : 3, slant ? [[0.09, 0.0, 0.075]] : [[0.08, 0.04, 0.075], [0.09, -0.01, 0.075]]);
  const ao = addCurve(doc, [[0.045, 0.17, 0.085], [0.045, 0.13, 0.085], [0.045, 0.09, 0.085], [0.04, 0.05, 0.085], [0.03, 0.0, 0.085]]);
  const bo = addCurve(doc, [[0.075, 0.17, 0.085], [0.078, 0.13, 0.085], [0.08, 0.09, 0.085], [0.095, 0.04, 0.085], [0.105, -0.01, 0.085]]);
  const A = ring(doc, [af, ak, ao]), B = ring(doc, [bf, bk, bo]);
  for (const w of [A[0], B[0]]) { w.segs = segs; w.bulge = bulge; }
  return { doc, af, bf, A, B };
}

describe('joining locks', () => {
  it('finds the run two curves share, and the facing walls of two volume locks on it', () => {
    const { doc, af, bf, A, B } = yDoc();
    expect(sharedRun(af, bf)).toEqual({ i0: 0, i1: 2, j0: 0, j1: 2 });
    const f = facingWalls(doc);
    expect([...f.keys()].sort()).toEqual([A[0].id, B[0].id].sort());
  });

  for (const [segs, bulge] of [[1, 0.15], [2, 0.15], [3, 0.15], [2, 0]]) {
    it(`joins a Y into one closed surface (facing walls ${segs} segment${segs > 1 ? 's' : ''}, bulge ${bulge}): open only at the roots`, () => {
      const g = convertDocument(yDoc({ segs, bulge }).doc)[0];
      const e = edgesOf(g);
      expect(e.over).toBe(0);
      expect(e.open).toBeLessThanOrEqual(4 + 2 * (segs - 1)); // the root ring of the joined lock
    });
  }

  it('joins a slanted fork without holes (the edges leaving the trunk apart meet in a pinch along it)', () => {
    const e = edgesOf(convertDocument(yDoc({ slant: true }).doc)[0]);
    expect(e.open).toBeLessThanOrEqual(4);
  });

  it('joins an X: two locks sharing a run in the middle, open only at their roots', () => {
    const doc = newDocument();
    const col = (x0, x1, z) => [0, 1, 2, 3, 4].map((i) => [x0 + ((x1 - x0) * i) / 4, 0.17 - 0.045 * i, z]);
    const af = addCurve(doc, col(0.04, 0.08, 0.095)), ak = addCurve(doc, col(0.04, 0.08, 0.075)), ao = addCurve(doc, col(0.025, 0.065, 0.085));
    const crossing = (host, z) => { const c = addCurve(doc, [[0.085, 0.17, z]]); c.anchors.push(host.anchors[1], host.anchors[2]); appendAnchor(doc, c.id, [0.04, 0.035, z]); appendAnchor(doc, c.id, [0.03, -0.01, z]); return c; };
    const bf = crossing(af, 0.095), bk = crossing(ak, 0.075);
    const bo = addCurve(doc, [[0.1, 0.17, 0.085], [0.085, 0.125, 0.085], [0.07, 0.08, 0.085], [0.055, 0.035, 0.085], [0.045, -0.01, 0.085]]);
    ring(doc, [af, ak, ao]); ring(doc, [bf, bk, bo]);
    const e = edgesOf(convertDocument(doc)[0]);
    expect(e.over).toBe(0);
    expect(e.open).toBe(6);
  });

  it('keeps the trunk of two flat locks lying on it, flipped or not', () => {
    for (const flip of [false, true]) {
      const doc = newDocument();
      const t0 = (x) => [[x, 0.17, 0.09], [x + 0.002, 0.13, 0.092], [x + 0.004, 0.09, 0.094]];
      const a1 = addCurve(doc, [...t0(0.05), [0.04, 0.04, 0.095], [0.03, -0.01, 0.095]]), a2 = addCurve(doc, [...t0(0.07), [0.06, 0.04, 0.095], [0.05, -0.01, 0.095]]);
      const b1 = from(doc, a1, 3, [[0.07, 0.04, 0.095], [0.08, -0.01, 0.095]]), b2 = from(doc, a2, 3, [[0.09, 0.04, 0.095], [0.1, -0.01, 0.095]]);
      addWall(doc, a1.id, a2.id); addWall(doc, b1.id, b2.id, { flip });
      expect(facingWalls(doc).size).toBe(0); // flat locks: no inside to leave out
      const g = convertDocument(doc)[0];
      expect(g.faces.filter((f) => f.every((i) => g.pos[i][1] > 0.095)).length).toBeGreaterThan(2);
    }
  });

  it('leaves the rig without cracks', () => {
    const hair = rigDocument(yDoc({ segs: 2 }).doc);
    const m = hair.groups[0].mesh, at = new Map();
    let bad = 0;
    for (let i = 0; i < m.vertexCount; i++) {
      const key = [0, 1, 2].map((c) => Math.round(m.positions[i * 3 + c] / 2e-5)).join(',');
      const skin = Array.from(m.skinIndex.slice(i * 4, i * 4 + 4)).join(',') + Array.from(m.skinWeight.slice(i * 4, i * 4 + 4)).map((v) => v.toFixed(3)).join(',');
      if (at.has(key) && at.get(key) !== skin) bad++; else at.set(key, skin);
    }
    expect(bad).toBe(0);
  });
});

describe('facing walls and doubled faces', () => {
  it('leave a wall\'s trunk rows out, its bulge fading towards them', () => {
    const A = Array.from({ length: 10 }, (_, k) => [0, -0.01 * k, 0]);
    const B = A.map((p) => [0.01, p[1], 0]);
    const plain = wallMesh(A, B, null, { segs: 2, bulge: 0.5 }), joined = wallMesh(A, B, null, { segs: 2, bulge: 0.5 }, undefined, new Set([0, 1, 2, 3]));
    expect(joined.faces.length).toBe(plain.faces.length - 3 * 2);
    const lift = (m, k) => Math.abs(m.pos[k * 3 + 1][2]);
    expect(lift(joined, 4)).toBeLessThan(lift(plain, 4) * 0.5);
    expect(lift(joined, 9)).toBeCloseTo(lift(plain, 9), 9);
  });
  it('drop faces doubled the opposite way, keep one doubled the same way', () => {
    expect(dedupeFaces([[4, 5, 6], [5, 6, 4], [7, 8, 9]])).toEqual([[4, 5, 6], [7, 8, 9]]);
    // opposite: both go inside volume locks, one stays between open surfaces
    expect(dedupeFaces([[0, 1, 2, 3], [3, 2, 1, 0]], () => true)).toEqual([]);
    expect(dedupeFaces([[0, 1, 2, 3], [3, 2, 1, 0]])).toEqual([[0, 1, 2, 3]]);
  });
});
