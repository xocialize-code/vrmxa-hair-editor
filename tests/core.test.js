// The editor's core, in Node: curves through anchors, the document and its validator, walls, the undo list.
import { describe, it, expect } from 'vitest';
import { sampleCurve, curveSegs, resample, polylineLength, autoTangent, circleThrough } from '../src/core/curve.js';
import { newDocument, addCurve, addWall, appendAnchor, moveAnchor, removeItems, locksOf, validateDocument, parseDocument, serializeDocument, fillDefaults, addGroup, LIMITS } from '../src/core/document.js';
import { buildWalls, curveContext, SPEC_HEAD, headFrame } from '../src/core/wall.js';
import { createHistory } from '../src/core/history.js';
import { dist, sub, dot, add, scale } from '../src/core/vec.js';

const near = (a, b, eps = 1e-9) => dist(a, b) < eps;

// two locks' worth of curves on the right side of a head, root at the top, 15 cm long
const side = (x, z = 0.08) => [[x, 0.17, z], [x + 0.02, 0.1, z + 0.01], [x + 0.025, 0.02, z]];

describe('curves', () => {
  it('pass through every anchor', () => {
    const doc = newDocument();
    const c = addCurve(doc, side(0.06));
    const s = sampleCurve(c, curveContext(doc), 8);
    for (const id of c.anchors) expect(s.some((q) => near(q.p, doc.anchors[id]))).toBe(true);
    expect(curveSegs(c, curveContext(doc))).toHaveLength(2);
  });

  it('are straight through two anchors', () => {
    const doc = newDocument();
    const c = addCurve(doc, [[0, 0, 0], [0, -0.1, 0]]);
    for (const { p } of sampleCurve(c, curveContext(doc), 10)) { expect(Math.abs(p[0])).toBeLessThan(1e-12); expect(Math.abs(p[2])).toBeLessThan(1e-12); }
  });

  it('take the Bessel tangent at an inner anchor', () => {
    const t = autoTangent([[0, 0, 0], [1, 1, 0], [2, 0, 0]], 1);
    expect(near(t, [1, 0, 0])).toBe(true);
  });

  it('find the circle through three points', () => {
    const c = circleThrough([1, 0, 0], [0, 1, 0], [-1, 0, 0]);
    expect(near(c.o, [0, 0, 0])).toBe(true);
    expect(c.r).toBeCloseTo(1, 12);
    expect(circleThrough([0, 0, 0], [1, 0, 0], [2, 0, 0])).toBeNull();
  });

  it('resample evenly by length', () => {
    const r = resample([[0, 0, 0], [1, 0, 0], [1, 1, 0]], 5);
    expect(r).toHaveLength(5);
    expect(near(r[2], [1, 0, 0])).toBe(true);
    expect(polylineLength(r)).toBeCloseTo(2, 12);
  });

  it('share an anchor between curves', () => {
    const doc = newDocument();
    const a = addCurve(doc, side(0.06));
    const b = addCurve(doc, [[0.1, 0.17, 0.08]]);
    b.anchors.unshift(a.anchors[2]);
    moveAnchor(doc, a.anchors[2], [0.09, 0.01, 0.08]);
    const ctx = curveContext(doc);
    expect(near(sampleCurve(b, ctx, 4)[0].p, [0.09, 0.01, 0.08])).toBe(true);
  });
});

describe('the document', () => {
  it('starts with one group and writes its defaults', () => {
    const doc = newDocument();
    expect(doc.groups).toHaveLength(1);
    const c = addCurve(doc, side(0.06));
    expect(c).toMatchObject({ round: 0.6, fair: 0.5, closed: false, name: 'Curve 1', group: doc.groups[0].id });
    const w = addWall(doc, c.id, addCurve(doc, side(0.09)).id);
    expect(w).toMatchObject({ bulge: 0.15, segs: 1, flip: false, name: 'Wall 1' });
  });

  it('refuses a second wall between the same curves, and a wall to itself', () => {
    const doc = newDocument();
    const a = addCurve(doc, side(0.06)), b = addCurve(doc, side(0.09));
    expect(addWall(doc, a.id, b.id)).not.toBeNull();
    expect(addWall(doc, b.id, a.id)).toBeNull();
    expect(addWall(doc, a.id, a.id)).toBeNull();
  });

  it('removes a curve with its walls and its anchors', () => {
    const doc = newDocument();
    const a = addCurve(doc, side(0.06)), b = addCurve(doc, side(0.09));
    addWall(doc, a.id, b.id);
    removeItems(doc, [a.id]);
    expect(doc.curves.map((c) => c.id)).toEqual([b.id]);
    expect(doc.walls).toHaveLength(0);
    expect(Object.keys(doc.anchors)).toHaveLength(3);
  });

  it('removes a curve left with one anchor', () => {
    const doc = newDocument();
    const a = addCurve(doc, [[0, 0, 0], [0, -0.1, 0]]);
    removeItems(doc, [a.anchors[1]]);
    expect(doc.curves).toHaveLength(0);
    expect(Object.keys(doc.anchors)).toHaveLength(0);
  });

  it('groups walled curves into locks', () => {
    const doc = newDocument();
    const [a, b, c, d] = [0.03, 0.06, 0.09, -0.06].map((x) => addCurve(doc, side(x)));
    addWall(doc, a.id, b.id); addWall(doc, b.id, c.id);
    const locks = locksOf(doc);
    expect(locks).toHaveLength(1);
    expect(locks[0].curves.sort()).toEqual([a.id, b.id, c.id].sort());
    expect(locks[0].walls).toHaveLength(2);
    expect(locks.flatMap((l) => l.curves)).not.toContain(d.id);
  });

  it('saves and reads back the same', () => {
    const doc = newDocument();
    const a = addCurve(doc, side(0.06)), b = addCurve(doc, side(0.09));
    addWall(doc, a.id, b.id, { bulge: -0.3, segs: 3 });
    appendAnchor(doc, a.id, [0.09, -0.02, 0.08]);
    addGroup(doc, { name: 'Fringe' });
    const back = parseDocument(serializeDocument(doc));
    expect(back.ok).toBe(true);
    expect(back.document).toEqual(fillDefaults(doc));
  });

  it('refuses what is not a document', () => {
    expect(parseDocument('not json').ok).toBe(false);
    expect(parseDocument('[]').ok).toBe(false);
    expect(parseDocument(JSON.stringify({ format: 'x' })).ok).toBe(false);
    expect(parseDocument('x'.repeat(LIMITS.bytes + 1)).ok).toBe(false);
  });

  it('refuses broken references and far points', () => {
    const doc = newDocument();
    const a = addCurve(doc, side(0.06)), b = addCurve(doc, side(0.09));
    addWall(doc, a.id, b.id);
    const bad = structuredClone(doc);
    bad.curves[0].anchors.push('a999');
    bad.walls[0].b = 'c999';
    bad.anchors[a.anchors[0]] = [0, 5, 0];
    bad.walls[0].segs = 99;
    const v = validateDocument(bad);
    expect(v.ok).toBe(false);
    const msgs = v.errors.map((e) => `${e.path} ${e.message}`).join('\n');
    expect(msgs).toMatch(/no such anchor/);
    expect(msgs).toMatch(/not there/);
    expect(msgs).toMatch(/farther than/);
    expect(msgs).toMatch(/segs/);
  });
});

describe('walls', () => {
  function twoCurveLock(settings = {}) {
    const doc = newDocument();
    const a = addCurve(doc, side(0.05)), b = addCurve(doc, side(0.09));
    addWall(doc, a.id, b.id, settings);
    return doc;
  }

  it('make a quad grid between two curves', () => {
    const [w] = buildWalls(twoCurveLock({ segs: 3 }));
    expect(w.cols).toBe(4);
    expect(w.faces).toHaveLength((w.rows - 1) * 3);
    expect(w.pos).toHaveLength(w.rows * 4);
    for (const q of w.faces) expect(q).toHaveLength(4);
  });

  it('bulge away from the head, and the other way when flipped', () => {
    const out = (settings) => {
      const [w] = buildWalls(twoCurveLock({ segs: 2, ...settings }));
      const k = Math.floor(w.rows / 2), mid = w.pos[k * 3 + 1], chord = scale(add(w.pos[k * 3], w.pos[k * 3 + 2]), 0.5);
      return dot(sub(mid, chord), sub(chord, SPEC_HEAD.center));
    };
    expect(out({})).toBeGreaterThan(0);
    expect(out({ flip: true })).toBeLessThan(0);
    expect(Math.abs(out({ bulge: 0 }))).toBeLessThan(1e-12);
  });

  it('line up curves drawn the opposite way', () => {
    const doc = newDocument();
    const a = addCurve(doc, side(0.05)), b = addCurve(doc, side(0.09).reverse());
    addWall(doc, a.id, b.id);
    const [w] = buildWalls(doc);
    // the first row joins the two roots: about 4 cm wide, not the length of the lock
    expect(dist(w.pos[0], w.pos[1])).toBeLessThan(0.05);
  });

  it('face one way: every quad agrees with the wall normal', () => {
    const [w] = buildWalls(twoCurveLock({ segs: 2, bulge: 0.3 }));
    const votes = w.faces.map((q, i) => { const k = Math.floor(i / 2); const [p0, , p2] = [w.pos[q[0]], w.pos[q[1]], w.pos[q[2]]]; const p3 = w.pos[q[3]], p1 = w.pos[q[1]]; const fn = [ (p2[1]-p0[1])*(p3[2]-p1[2]) - (p2[2]-p0[2])*(p3[1]-p1[1]), (p2[2]-p0[2])*(p3[0]-p1[0]) - (p2[0]-p0[0])*(p3[2]-p1[2]), (p2[0]-p0[0])*(p3[1]-p1[1]) - (p2[1]-p0[1])*(p3[0]-p1[0]) ]; return Math.sign(dot(fn, w.normals[k])); });
    expect(new Set(votes).size).toBe(1);
  });

  it('measure a head', () => {
    const f = headFrame([[-0.1, 0, -0.1], [0.1, 0.2, 0.1]]);
    expect(f.scale).toBeCloseTo(0.2, 12);
    expect(near(f.center, [0, 0.1, 0])).toBe(true);
  });
});

describe('undo', () => {
  it('steps back and forward by name', () => {
    const doc = newDocument();
    const h = createHistory(doc);
    addCurve(doc, side(0.05));
    expect(h.commit(doc, 'Draw Curve 1')).toBe(true);
    expect(h.commit(doc, 'Nothing')).toBe(false);
    expect(h.undoName).toBe('Draw Curve 1');
    const before = h.undo();
    expect(before.curves).toHaveLength(0);
    expect(h.redoName).toBe('Draw Curve 1');
    expect(h.redo().curves).toHaveLength(1);
  });

  it('forgets the redo list after a new step', () => {
    const doc = newDocument();
    const h = createHistory(doc);
    addCurve(doc, side(0.05)); h.commit(doc, 'A');
    const back = h.undo();
    addCurve(back, side(0.09)); h.commit(back, 'B');
    expect(h.redoName).toBeNull();
    expect(h.undoName).toBe('B');
  });
});
