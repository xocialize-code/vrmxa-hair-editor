// Phase 4b: flat locks (V1's Lock mode) and zip.
import { describe, it, expect } from 'vitest';
import { newDocument, addCurve, addCurveFrom, appendAnchor, addWall, addRibbon, convertRibbon, followEnds, removeItems, bakeMirror, validateDocument, parseDocument, serializeDocument, ribbonOfCurve, getWall } from '../src/core/document.js';
import { ribFrame, ribbonMesh, ribAnchorVals, anchorSamples } from '../src/core/ribbon.js';
import { zipParts, zipAt } from '../src/core/zip.js';
import { convertDocument } from '../src/core/convert.js';
import { sampleCurves, SAMPLES_PER_SPAN } from '../src/core/wall.js';
import { rigDocument } from '../src/core/rig.js';
import { dist, dot, sub, cross } from '../src/core/vec.js';
import { createEditor } from '../src/editor.js';

const strand = (x = 0.06, z = 0.09) => Array.from({ length: 4 }, (_, i) => [x + 0.01 * i, 0.16 - 0.05 * i, z + 0.004 * i]);
function flat(opts = {}) {
  const doc = newDocument();
  const c = addCurve(doc, strand());
  const r = addRibbon(doc, c.id, { w: 0.006, view: [0, 0, 1], ...opts });
  return { doc, c, r };
}

describe('flat locks', () => {
  it('take a width at each anchor, filling the ones without from their neighbours', () => {
    const { c, r } = flat();
    delete r.k[c.anchors[1]];
    r.k[c.anchors[2]].w = 0.01;
    const v = ribAnchorVals(r, c.anchors);
    expect(v[1].w).toBeCloseTo(0.008, 9);
  });

  it('frame the strip: the across axis square to the line, narrowing to a point over the tip share', () => {
    const { doc, c, r } = flat();
    const line = sampleCurves(doc).get(c.id);
    const F = ribFrame(r, line, ribAnchorVals(r, c.anchors), anchorSamples(c.anchors.length, SAMPLES_PER_SPAN));
    for (const f of F) expect(Math.abs(dot(f.A, f.T))).toBeLessThan(1e-6);
    expect(F.at(-1).w).toBeLessThan(1e-6);
    expect(F[Math.floor(F.length * 0.4)].w).toBeCloseTo(0.006, 4);
    // facing the view it was drawn in: the across axis lies across the screen, not into it
    expect(Math.abs(F[0].A[2])).toBeLessThan(0.3);
  });

  it('mesh a two-edge strip spaced by the loop step, its front away from the head, the tip one vertex', () => {
    const { doc, c, r } = flat();
    const m = ribbonMesh(r, sampleCurves(doc).get(c.id), c.anchors, { conv: { step: 0.0094 } });
    expect(m.cols).toBe(2);
    expect(m.rows).toBeGreaterThan(10);
    const f = m.faces[3], [a, b, cc] = f.map((i) => m.pos[i]);
    expect(dot(cross(sub(b, a), sub(cc, a)), m.cent[3])).toBeGreaterThan(0);
    const [g] = convertDocument(doc);
    expect(g.ribbons).toBe(1);
    expect(g.pos.length).toBe(m.pos.length - 1);
  });

  it('start a branch between two anchors: the root halfway, as wide as their gap, following them when they move', () => {
    const doc = newDocument();
    const a = addCurve(doc, strand(0.03)), b = addCurve(doc, strand(0.05));
    const [ea, eb] = [a.anchors[1], b.anchors[1]];
    const mid = [0, 1, 2].map((q) => (doc.anchors[ea][q] + doc.anchors[eb][q]) / 2);
    const c = addCurve(doc, [mid, [0.05, 0.02, 0.1], [0.06, -0.02, 0.1]]);
    const r = addRibbon(doc, c.id, { ends: [ea, eb] });
    expect(r.k[c.anchors[0]].w).toBeCloseTo(dist(doc.anchors[ea], doc.anchors[eb]) / 2, 9);
    doc.anchors[ea] = [doc.anchors[ea][0] - 0.01, doc.anchors[ea][1], doc.anchors[ea][2]];
    followEnds(doc);
    expect(doc.anchors[c.anchors[0]][0]).toBeCloseTo((doc.anchors[ea][0] + doc.anchors[eb][0]) / 2, 9);
    // converted: the two edges start on the end anchors and continue their host curves back to the root
    const res = convertRibbon(doc, r.id, sampleCurves(doc));
    expect(res.left.anchors.slice(0, 2)).toEqual([a.anchors[0], ea]);
    expect(res.right.anchors.slice(0, 2)).toEqual([b.anchors[0], eb]);
    expect(validateDocument(doc).ok).toBe(true);
  });

  it('convert to two curves and a wall with no bulge, sharing one tip anchor', () => {
    const { doc, c, r } = flat();
    const res = convertRibbon(doc, r.id, sampleCurves(doc));
    expect(getWall(doc, res.wall.id).bulge).toBe(0);
    expect(res.left.anchors.at(-1)).toBe(res.right.anchors.at(-1));
    expect(res.left.anchors.length).toBe(c.anchors.length * 2 - 1); // under six anchors: halfway ones too
    expect(doc.curves.find((x) => x.id === c.id)).toBeUndefined();
    expect(doc.ribbons).toHaveLength(0);
  });

  it('are rigged with a chain of their own and pass the reader', () => {
    const { doc } = flat();
    expect(rigDocument(doc).rig.springs.map((s) => s.name)).toEqual(['HairFlat 01']);
    expect(parseDocument(serializeDocument(doc)).ok).toBe(true);
    const bad = structuredClone(doc);
    bad.ribbons[0].view = [0, 1];
    bad.ribbons[0].ends = ['a999', 'a998'];
    expect(validateDocument(bad).errors.map((e) => e.path)).toEqual(['ribbons[0].view', 'ribbons[0].ends']);
  });

  it('go with their curve, and turn over in a mirror made real', () => {
    const { doc, c, r } = flat();
    r.k[c.anchors[1]].r = 30;
    doc.groups[0].sym = true;
    const m = bakeMirror(doc, doc.groups[0].id);
    const mr = doc.ribbons.find((x) => x.group === m.id);
    expect(Object.values(mr.k).map((v) => v.r)).toContain(-30);
    removeItems(doc, [c.id]);
    expect(ribbonOfCurve(doc, c.id)).toBeNull();
  });
});

describe('zip', () => {
  // three curves from one root anchor J, fanning out downward
  function fan() {
    const doc = newDocument();
    const c1 = addCurve(doc, [[0.05, 0.17, 0.08], [0.06, 0.12, 0.085], [0.065, 0.07, 0.09], [0.07, 0.02, 0.09]]);
    const J = c1.anchors[0];
    const mk = (dx) => { const c = addCurveFrom(doc, J); for (const p of [[0.06 + dx, 0.12, 0.085], [0.065 + dx, 0.07, 0.09], [0.07 + dx, 0.02, 0.09]]) appendAnchor(doc, c.id, p); return c; };
    return { doc, J, cs: [c1, mk(0.01), mk(0.02)] };
  }
  it('finds the parts above and below an anchor', () => {
    const { doc, J } = fan();
    const parts = zipParts(doc, J, sampleCurves(doc));
    expect(parts.filter((p) => !p.up)).toHaveLength(3);
  });
  it('pulls the curves into one trunk on that side: the same anchors, on their average line', () => {
    const { doc, J, cs } = fan();
    const r = zipAt(doc, J, 'down', sampleCurves(doc));
    expect(r.trunk).toHaveLength(4);
    for (const c of cs) expect(c.anchors).toEqual(r.trunk);
    expect(doc.anchors[r.trunk[1]][0]).toBeCloseTo(0.07, 2);
    expect(zipAt(doc, J, 'up', sampleCurves(doc))).toBeNull();
    expect(validateDocument(doc).ok).toBe(true);
  });
});

describe('the editor, phase 4b', () => {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
  it('draws flat locks in Lock mode, sets their width, converts them, each as one step', () => {
    const ed = createEditor({ storage: store() });
    ed.ui.lock = true;
    const c = ed.addStroke(strand());
    const r = ed.document.ribbons[0];
    expect(r.curve).toBe(c.id);
    expect(ed.ui.undoName).toBe(`Draw ${r.name}`);
    ed.setRibbonAt(r.id, [c.anchors[1]], { width: 0.02 });
    ed.commitProps('Flat lock width');
    expect(ed.document.ribbons[0].k[c.anchors[1]].w).toBe(0.01);
    ed.convertFlatLock(r.id);
    expect(ed.document.walls).toHaveLength(1);
    ed.undo();
    expect(ed.document.ribbons).toHaveLength(1);
  });
  it('starts a flat lock between two selected anchors', () => {
    const ed = createEditor({ storage: store() });
    const a = ed.addStroke(strand(0.03)), b = ed.addStroke(strand(0.05));
    ed.ui.lock = true;
    ed.select('anchor', a.anchors[1]); ed.select('anchor', b.anchors[1], { add: true });
    ed.drawPoint([0.05, 0.02, 0.1]);
    ed.drawPoint([0.06, -0.02, 0.1]);
    ed.finishDrawing();
    expect(ed.document.ribbons[0].ends).toEqual([a.anchors[1], b.anchors[1]]);
  });
});
