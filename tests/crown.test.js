// The crown: V1's template placed on a head, its topology (loops from the lower connector to the parting, rings, the
// whorl fan), and locks meeting it loop to loop.
import { describe, it, expect } from 'vitest';
import { newDocument, addCrown, addCurveFrom, appendAnchor, addWall, removeItems, validateDocument, parseDocument, serializeDocument } from '../src/core/document.js';
import { placeCrown, crownMesh, CROWN_TEMPLATE, WHORL_IN } from '../src/core/crown.js';
import { sampleCurves, SAMPLES_PER_SPAN } from '../src/core/wall.js';
import { convertDocument } from '../src/core/convert.js';

const FIT = { scale: 0.0125, back: [0, 0.17, -0.1] }; // about Spec's head: 16.5 cm across at the connector
function crownDoc() {
  const doc = newDocument();
  const r = addCrown(doc, placeCrown(FIT), { step: 0.0094 });
  return { doc, ...r };
}
function windingBad(g) {
  const seen = new Map();
  for (const f of g.faces) f.forEach((a, k) => { const key = `${a}_${f[(k + 1) % f.length]}`; seen.set(key, (seen.get(key) || 0) + 1); });
  return [...seen.values()].filter((n) => n > 1).length;
}

describe('the crown', () => {
  it('places the template: its back point where asked, scaled, front towards +z', () => {
    const p = placeCrown(FIT);
    const back = p.rad[4][0]; // the crown curve at the back of the connector
    expect(back[2]).toBeLessThan(-0.09);
    const front = p.part[p.part.length - 1];
    expect(front[2]).toBeGreaterThan(back[2] + 0.1);
    expect(p.rad).toHaveLength(CROWN_TEMPLATE.rad.length);
  });

  it('makes a group with the parting line, nine crown curves and the lower connector sharing their anchors', () => {
    const { doc, crown, group } = crownDoc();
    expect(group.name).toBe('Crown 1');
    const low = doc.curves.find((c) => c.id === crown.low), part = doc.curves.find((c) => c.id === crown.part);
    const rads = doc.curves.filter((c) => c.group === group.id && c !== low && c !== part);
    expect(rads).toHaveLength(9);
    expect(low.anchors).toEqual(rads.map((c) => c.anchors[0]));
    for (const c of rads) expect(part.anchors).toContain(c.anchors[c.anchors.length - 1]);
    expect(validateDocument(doc).ok).toBe(true);
    expect(parseDocument(serializeDocument(doc)).ok).toBe(true);
  });

  it('builds clean topology: quads with a fan at the whorl, every face facing out the same way', () => {
    const { doc, crown } = crownDoc();
    const m = crownMesh(doc, crown, sampleCurves(doc), { step: 0.0094, perSpan: SAMPLES_PER_SPAN });
    expect(m.info.loops).toBeGreaterThan(20);
    expect(m.info.rings).toBeGreaterThan(2);
    const quads = m.faces.filter((f) => f.length === 4).length, tris = m.faces.filter((f) => f.length === 3).length;
    expect(quads).toBeGreaterThan(tris * 3);
    expect(tris).toBeGreaterThan(0);
    for (const f of m.faces) { expect(new Set(f).size).toBe(f.length); for (const i of f) expect(i).toBeLessThan(m.pos.length); }
    expect(windingBad(m)).toBe(0);
    // at most WHORL_IN loops reach one parting vertex... counted as faces of the top ring sharing a parting vertex
    const partVerts = m.info.part;
    const fan = new Map();
    for (const f of m.faces) for (const i of f) if (i < partVerts) fan.set(i, (fan.get(i) || 0) + 1);
    expect(Math.max(...fan.values())).toBeLessThanOrEqual(2 * WHORL_IN + 4);
  });

  it('faces outward: up and away from the head', () => {
    const { doc } = crownDoc();
    const [g] = convertDocument(doc);
    expect(g.crowns).toBe(1);
    // the first face's normal points up (the crown sits on top of the head)
    let up = 0;
    for (const f of g.faces) {
      const [a, b, c] = f.map((i) => g.pos[i]);
      const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
      up += Math.sign(n[1]);
    }
    expect(up).toBeGreaterThan(g.faces.length * 0.5);
  });

  it('gives a lock starting on the lower connector matching columns there', () => {
    const { doc, crown } = crownDoc();
    const low = doc.curves.find((c) => c.id === crown.low);
    const before = crownMesh(doc, crown, sampleCurves(doc), { step: 0.0094 }).info.loops;
    // two lock curves leaving the connector's 3rd and 4th anchors, downward, walled with 3 segments
    const mk = (a) => { const c = addCurveFrom(doc, a); const p = doc.anchors[a]; appendAnchor(doc, c.id, [p[0] * 1.15, p[1] - 0.06, p[2] * 1.1]); appendAnchor(doc, c.id, [p[0] * 1.25, p[1] - 0.12, p[2] * 1.15]); return c; };
    const a = mk(low.anchors[2]), b = mk(low.anchors[3]);
    addWall(doc, a.id, b.id, { segs: 3 });
    const m = crownMesh(doc, crown, sampleCurves(doc), { step: 0.0094 });
    expect(m).not.toBeNull();
    expect(m.info.loops).not.toBe(before); // the wall's two inner column lines replace the loops filled between its curves
  });

  it('goes when its parting line is deleted', () => {
    const { doc, crown } = crownDoc();
    removeItems(doc, [crown.part]);
    expect(doc.crowns).toHaveLength(0);
  });
});
