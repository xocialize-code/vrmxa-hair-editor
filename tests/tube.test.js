// Phase 4a: profile locks (a profile swept along one curve) and twist painted along them.
import { describe, it, expect } from 'vitest';
import { newDocument, addCurve, addWall, addTube, addTwist, removeItems, bakeMirror, validateDocument, parseDocument, serializeDocument, tubeOfCurve } from '../src/core/document.js';
import { tubeMesh, tubeRings, framesAlong, insertProfilePoint, removeProfilePoint, paintMask, maskAt, tri, PROFILES, MASK_N } from '../src/core/tube.js';
import { convertDocument } from '../src/core/convert.js';
import { sampleCurves } from '../src/core/wall.js';
import { rigDocument } from '../src/core/rig.js';
import { dist, sub, dot, cross } from '../src/core/vec.js';
import { createEditor } from '../src/editor.js';

const strand = (x = 0.06) => Array.from({ length: 4 }, (_, i) => [x + 0.01 * i, 0.16 - 0.05 * i, 0.09 + 0.004 * i]);
function oneTube(opts = {}) {
  const doc = newDocument();
  const c = addCurve(doc, strand());
  const t = addTube(doc, c.id, { samples: sampleCurves(doc), ...opts });
  return { doc, c, t };
}
const center = (ring) => ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length, a[2] + p[2] / ring.length], [0, 0, 0]);

describe('profile locks', () => {
  it('go on a curve without walls, one per curve, with a radius from the drawing', () => {
    const { doc, c, t } = oneTube();
    expect(t.profs).toHaveLength(3);
    expect(t.profs[0]).toEqual(PROFILES.Quad);
    expect(t.r[0]).toBeGreaterThan(0.002);
    expect(addTube(doc, c.id)).toBeNull();
    const d = addCurve(doc, strand(0.1));
    addWall(doc, c.id, d.id);
    expect(addTube(doc, d.id)).toBeNull();
    expect(validateDocument(doc).ok).toBe(true);
    expect(parseDocument(serializeDocument(doc)).ok).toBe(true);
  });

  it('carry frames along the curve without twisting, the first normal away from the head axis', () => {
    const P = Array.from({ length: 20 }, (_, i) => [0.08, 0.15 - 0.01 * i, 0.05]);
    const F = framesAlong(P, [0, 0, 0]);
    const h = Math.hypot(0.08, 0.05);
    expect(dist(F[0].N, [0.08 / h, 0, 0.05 / h])).toBeLessThan(1e-9); // outward, horizontal, away from the axis
    for (const f of F) { expect(Math.abs(dot(f.N, f.T))).toBeLessThan(1e-9); expect(dist(f.N, F[0].N)).toBeLessThan(1e-9); }
  });

  it('mesh closed rings of the profile, spaced by the loop step, facing outward, the tip collapsed to a point', () => {
    const { doc, t } = oneTube({ profile: 'Circle' });
    const line = sampleCurves(doc).get(t.curve);
    const m = tubeMesh(t, line, { conv: { step: 0.0094 } });
    expect(m.cols).toBe(8);
    expect(m.rows).toBeGreaterThan(10);
    // every face's normal points away from its ring's centre line
    let out = 0;
    for (const f of m.faces) {
      const [a, b, c] = f.map((i) => m.pos[i]);
      const n = cross(sub(b, a), sub(c, a));
      out += Math.sign(dot(n, sub(a, m.cent[Math.floor(f[0] / m.cols)])));
    }
    expect(out).toBeGreaterThan(m.faces.length * 0.9);
    const last = m.pos.slice(-m.cols);
    for (const p of last) expect(dist(p, last[0])).toBeLessThan(1e-9);
    const [g] = convertDocument(doc);
    expect(g.tubes).toBe(1);
    expect(g.pos.length).toBe(m.pos.length - m.cols + 1); // the collapsed tip welds into one vertex
  });

  it('blend start, middle and end smoothly, and narrow with radius and rotation', () => {
    expect(tri(1, 2, 3, 0)).toBe(1); expect(tri(1, 2, 3, 0.5)).toBe(2); expect(tri(1, 2, 3, 1)).toBe(3);
    const { doc, t } = oneTube();
    t.collapse = false; t.r = [0.01, 0.01, 0.002];
    const R = tubeRings(t, sampleCurves(doc).get(t.curve));
    const width = (ring) => Math.max(...ring.map((p) => dist(p, center(ring))));
    expect(width(R.rings.at(-1))).toBeLessThan(width(R.rings[0]) * 0.4);
  });

  it('turn the profile where twist is painted: weight 1 at 90° turns it a quarter, clockwise from the root', () => {
    const { doc, t } = oneTube();
    t.collapse = false;
    const line = sampleCurves(doc).get(t.curve);
    const plain = tubeRings(t, line);
    addTwist(doc, t.id);
    t.twist.deg = 90;
    t.twist.mask = new Array(MASK_N).fill(1);
    const turned = tubeRings(t, line);
    const k = Math.floor(plain.rings.length / 2);
    const a = sub(plain.rings[k][0], plain.cent[k]), b = sub(turned.rings[k][0], turned.cent[k]);
    expect(Math.abs(dot(a, b)) / (Math.hypot(...a) * Math.hypot(...b))).toBeLessThan(0.02); // a quarter turn
    expect(maskAt(t.twist.mask, 0.3)).toBe(1);
  });

  it('keep the profiles the same size when a point is added or taken away', () => {
    const profs = [PROFILES.Quad, PROFILES.Trapezoid, PROFILES.Quad].map((P) => P.map((q) => [...q]));
    const more = insertProfilePoint(profs, 1);
    expect(more.map((P) => P.length)).toEqual([5, 5, 5]);
    expect(more[0][2]).toEqual([1, 0]);
    expect(removeProfilePoint(more, 2).map((P) => P.length)).toEqual([4, 4, 4]);
    expect(removeProfilePoint([PROFILES.Triangle, PROFILES.Triangle, PROFILES.Triangle], 0)[0]).toHaveLength(3);
  });

  it('paint twist toward a target within the brush, smooth it, and keep weights in −1…1', () => {
    const m = paintMask(null, (i) => (i < 48 ? 1 : 0), { target: 1, amount: 0.5 });
    expect(m[10]).toBe(0.5); expect(m[60]).toBe(0);
    const again = paintMask(m, (i) => (i < 48 ? 1 : 0), { target: 1, amount: 1 });
    expect(again[10]).toBe(1);
    const s = paintMask(again, () => 1, { smooth: true });
    expect(s[47]).toBeLessThan(1); expect(s[48]).toBeGreaterThan(0);
  });

  it('go with their curve, and turn over in a mirror made real', () => {
    const { doc, c, t } = oneTube();
    addTwist(doc, t.id); t.twist.deg = 120; t.rot = [10, 0, 0];
    doc.groups[0].sym = true;
    const m = bakeMirror(doc, doc.groups[0].id);
    const mt = doc.tubes.find((u) => u.group === m.id);
    expect(mt.twist.deg).toBe(-120);
    expect(mt.rot[0]).toBe(-10);
    expect(mt.profs[0][0]).toEqual([-PROFILES.Quad[3][0], PROFILES.Quad[3][1]]);
    removeItems(doc, [c.id]);
    expect(tubeOfCurve(doc, c.id)).toBeNull();
    expect(doc.tubes).toHaveLength(1);
  });

  it('are rigged with a chain of their own, the root on the head', () => {
    const { doc } = oneTube();
    const hair = rigDocument(doc);
    expect(hair.rig.springs.map((s) => s.name)).toEqual(['HairProfile 01']);
    const m = hair.groups[0].mesh;
    for (let i = 0; i < m.vertexCount; i++) expect(m.skinWeight[i * 4] + m.skinWeight[i * 4 + 1] + m.skinWeight[i * 4 + 2] + m.skinWeight[i * 4 + 3]).toBeCloseTo(1, 5);
  });

  it('refuse bad tubes when read', () => {
    const { doc } = oneTube();
    const bad = structuredClone(doc);
    bad.tubes[0].profs[1].pop();
    bad.tubes[0].twist = { deg: 90, mask: [2] };
    expect(validateDocument(bad).errors.map((e) => e.path)).toEqual(['tubes[0].profs', 'tubes[0].twist.mask']);
  });
});

describe('the editor, phase 4a', () => {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
  it('adds a profile to the selected curve and a twist to it, each as one step', () => {
    const ed = createEditor({ storage: store() });
    const c = ed.addStroke(strand());
    const t = ed.addProfile();
    expect(t.curve).toBe(c.id);
    expect(ed.ui.undoName).toBe(`Add ${t.name}`);
    ed.addTwistTo(t.id);
    expect(ed.ui.undoName).toBe('Add twist');
    ed.undo();
    expect(ed.document.tubes[0].twist).toBeNull();
  });
});
