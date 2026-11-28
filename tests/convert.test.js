// Conversion: loops placed along the lock, shared rows welding the walls, point tips, and welding anchors.
import { describe, it, expect } from 'vitest';
import { newDocument, addCurve, addCurveFrom, appendAnchor, addWall, addGroup, weldAnchors, validateDocument, parseDocument, serializeDocument, addGuide, splitCurve, splitWall, bakeMirror, removeItems } from '../src/core/document.js';
import { spineRows, lockRows, CONV_DEFAULTS, orientLock } from '../src/core/rows.js';
import { convertDocument, weld, lockTables, pointAt, wallMiddle } from '../src/core/convert.js';
import { sampleCurves } from '../src/core/wall.js';
import { createEditor } from '../src/editor.js';
import { dist } from '../src/core/vec.js';

const side = (x, z = 0.08) => [[x, 0.17, z], [x + 0.02, 0.1, z + 0.01], [x + 0.025, 0.02, z]];
const line = (n, f) => Array.from({ length: n }, (_, i) => f(i / (n - 1)));

function lock(curves = [0.05, 0.08], settings = {}) {
  const doc = newDocument();
  Object.assign(doc.groups[0].conv, settings);
  const cs = curves.map((x) => addCurve(doc, side(x)));
  for (let i = 0; i < cs.length - 1; i++) addWall(doc, cs[i].id, cs[i + 1].id, { segs: 1 });
  return { doc, cs };
}

describe('loops along a lock', () => {
  it('are spaced by the loop step on a straight lock', () => {
    const sp = line(160, (t) => [0, -0.15 * t, 0]);
    const rows = spineRows(sp, { ...CONV_DEFAULTS, step: 0.01 });
    expect(rows.length).toBe(16); // 15 cm at 1 cm: 15 gaps
    expect(rows[0].f).toBe(0);
    expect(rows.at(-1).f).toBe(159);
  });

  it('come closer on bends', () => {
    const straight = line(160, (t) => [0, -0.15 * t, 0]);
    const bent = line(160, (t) => { const a = t * Math.PI; return [0.15 / Math.PI * (1 - Math.cos(a)), -0.15 / Math.PI * Math.sin(a), 0]; }); // a half circle, same length
    const s = { ...CONV_DEFAULTS, step: 0.01, dev: 1 };
    expect(spineRows(bent, s).length).toBeGreaterThan(spineRows(straight, s).length);
    expect(spineRows(bent, { ...s, dev: 0 }).length).toBe(spineRows(straight, { ...s, dev: 0 }).length);
  });

  it('halve their spacing when the step halves', () => {
    const sp = line(160, (t) => [0, -0.15 * t, 0]);
    expect(spineRows(sp, { ...CONV_DEFAULTS, step: 0.005 }).length).toBe(31);
  });

  it('run root first: the tip is where most curves end, as they are drawn root to tip', () => {
    const down = (x) => line(10, (t) => [x, 0.17 - 0.15 * t, 0.08]), up = (x) => line(10, (t) => [x, 0.02 + 0.15 * t, 0.08]);
    // two of three drawn downward: the root is at the top
    let [A, B, C] = orientLock([down(0), up(0.03), down(0.06)]);
    for (const l of [A, B, C]) expect(l[0][1]).toBeGreaterThan(l.at(-1)[1]);
    // a spike drawn upward from the scalp: the root stays at the bottom
    [A, B] = orientLock([up(0), up(0.03)]);
    for (const l of [A, B]) expect(l[0][1]).toBeLessThan(l.at(-1)[1]);
  });

  it('are shared by every curve of the lock', () => {
    const { doc, cs } = lock([0.04, 0.07, 0.1]);
    const t = lockRows(cs.map((c) => c.id), sampleCurves(doc));
    for (const c of cs) expect(t.rows.get(c.id)).toHaveLength(t.count);
  });
});

describe('conversion', () => {
  it('makes one welded mesh per group, with quads and a point tip', () => {
    const { doc } = lock([0.04, 0.07, 0.1]);
    const [g] = convertDocument(doc);
    const [L] = lockTables(doc);
    const R = L.table.count;
    // three curves, one segment each wall: every loop has 3 vertices, the tip one
    expect(g.pos.length).toBe((R - 1) * 3 + 1);
    expect(g.quads).toBe((R - 2) * 2);
    expect(g.tris).toBe(2);
    for (const f of g.faces) expect(new Set(f).size).toBe(f.length);
  });

  it('leaves the tip open when asked', () => {
    const { doc } = lock([0.04, 0.07], { tip: 'open' });
    const [g] = convertDocument(doc);
    expect(g.tris).toBe(0);
    expect(g.quads).toBe(g.faces.length);
  });

  it('makes nothing for curves without walls, and one mesh per group', () => {
    const doc = newDocument();
    addCurve(doc, side(0.05));
    expect(convertDocument(doc)).toEqual([]);
  });

  it('welds near vertices and cleans the faces', () => {
    const w = weld([[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1e-6], [0, 1, 0]], [[0, 1, 2, 3], [0, 2, 3, 4]], 1e-4);
    expect(w.pos).toHaveLength(4);
    expect(w.faces).toEqual([[0, 1, 2], [0, 2, 3]]);
  });

  it('follows the group step', () => {
    const fine = convertDocument(lock([0.04, 0.07], { step: 0.005 }).doc)[0];
    const coarse = convertDocument(lock([0.04, 0.07], { step: 0.02 }).doc)[0];
    expect(fine.quads).toBeGreaterThan(coarse.quads * 3);
  });
});

// every edge shared by two faces must run opposite ways in them: the faces of a welded mesh all face one side
function consistentWinding(g) {
  const seen = new Map();
  for (const f of g.faces) f.forEach((a, k) => { const b = f[(k + 1) % f.length]; const key = `${a}_${b}`; seen.set(key, (seen.get(key) || 0) + 1); });
  let bad = 0, shared = 0;
  for (const [key, n] of seen) { const [a, b] = key.split('_'); if (n > 1) bad++; if (seen.has(`${b}_${a}`)) shared++; }
  return { bad, shared };
}

describe('the converted surface', () => {
  const cases = {
    'two curves': () => lock([0.04, 0.07]).doc,
    'three curves side by side': () => lock([0.04, 0.07, 0.1]).doc,
    'three curves on an arc round the head (a sheet hanging below it)': () => {
      const doc = newDocument();
      const cs = [-0.4, 0, 0.4].map((a) => addCurve(doc, line(4, (t) => [0.11 * Math.sin(a), 0.05 - 0.2 * t, 0.11 * Math.cos(a)])));
      addWall(doc, cs[0].id, cs[1].id); addWall(doc, cs[1].id, cs[2].id);
      return doc;
    },
    'a closed tube of four curves': () => {
      const doc = newDocument();
      const cs = [0, 1, 2, 3].map((k) => { const a = (k * Math.PI) / 2; return addCurve(doc, line(4, (t) => [0.08 + 0.01 * Math.cos(a), 0.15 - 0.12 * t, 0.06 + 0.01 * Math.sin(a)])); });
      for (let k = 0; k < 4; k++) addWall(doc, cs[k].id, cs[(k + 1) % 4].id, { bulge: 0 });
      return doc;
    },
  };
  for (const [name, make] of Object.entries(cases)) {
    it(`faces one way across its walls: ${name}`, () => {
      const [g] = convertDocument(make());
      const w = consistentWinding(g);
      expect(w.shared).toBeGreaterThan(0);
      expect(w.bad).toBe(0);
    });
  }

  it('makes one mesh per group from all its locks, with every index in range', () => {
    const doc = newDocument();
    const g2 = addGroup(doc, { name: 'Back' });
    const pairs = [[0.03, 0.06, null], [-0.06, -0.03, null], [0.08, 0.11, g2.id]];
    for (const [x0, x1, group] of pairs) {
      const a = addCurve(doc, side(x0), { group: group || undefined }), b = addCurve(doc, side(x1), { group: group || undefined });
      addWall(doc, a.id, b.id);
    }
    const out = convertDocument(doc);
    expect(out.map((g) => [g.group, g.locks])).toEqual([[doc.groups[0].id, 2], [g2.id, 1]]);
    for (const g of out) for (const f of g.faces) for (const i of f) { expect(i).toBeGreaterThanOrEqual(0); expect(i).toBeLessThan(g.pos.length); }
  });

  it('builds a Y fork: a branch lock starting on the middle of a curve of another lock lines up with it', () => {
    const doc = newDocument();
    // the host lock: two curves down the side of the head
    const h1 = addCurve(doc, line(5, (t) => [0.06, 0.18 - 0.16 * t, 0.07])), h2 = addCurve(doc, line(5, (t) => [0.09, 0.18 - 0.16 * t, 0.06]));
    addWall(doc, h1.id, h2.id);
    // the branch lock: one curve leaving h2's middle anchor, one of its own beside it, walled together
    const fork = h2.anchors[2];
    const b1 = addCurveFrom(doc, fork); for (const p of line(4, (t) => [0.09 + 0.05 * t, 0.1 - 0.08 * t, 0.06])) if (p !== null) appendAnchor(doc, b1.id, p);
    b1.anchors.splice(1, 1); // (the first sample of the line repeats the fork's place)
    const b2 = addCurve(doc, line(4, (t) => [0.12 + 0.03 * t, 0.12 - 0.1 * t, 0.05]));
    addWall(doc, b1.id, b2.id);
    const tables = lockTables(doc);
    const branch = tables.find((t) => t.curves.includes(b1.id));
    // the branch curve was continued back along h2, so its root row sits above the fork, near b2's root, not on the fork
    const root = branch.table.rows.get(b1.id)[0];
    expect(root[1]).toBeGreaterThan(doc.anchors[fork][1] + 0.01);
    const [g] = convertDocument(doc);
    expect(g.locks).toBe(2);
    expect(consistentWinding(g).bad).toBe(0);
  });
});

describe('welding anchors', () => {
  it('joins two curves at their tips', () => {
    const doc = newDocument();
    const a = addCurve(doc, side(0.04)), b = addCurve(doc, side(0.07));
    const keep = weldAnchors(doc, [a.anchors[2], b.anchors[2]]);
    expect(a.anchors[2]).toBe(keep);
    expect(b.anchors[2]).toBe(keep);
    expect(Object.keys(doc.anchors)).toHaveLength(5);
    expect(doc.anchors[keep][0]).toBeCloseTo((0.065 + 0.095) / 2, 12);
  });

  it('drops a curve welded onto itself', () => {
    const doc = newDocument();
    const a = addCurve(doc, [[0, 0, 0], [0, -0.1, 0]]);
    weldAnchors(doc, a.anchors);
    expect(doc.curves).toHaveLength(0);
  });

  it('closes a point tip by itself once the curves share it', () => {
    const doc = newDocument();
    const a = addCurve(doc, side(0.04)), b = addCurve(doc, side(0.07));
    weldAnchors(doc, [a.anchors[2], b.anchors[2]]);
    addWall(doc, a.id, b.id);
    doc.groups[0].conv.tip = 'open';
    const [g] = convertDocument(doc);
    expect(g.tris).toBe(1);
  });
});

describe('the editor', () => {
  it('draws a fork from an existing anchor and welds selected anchors', () => {
    const m = new Map(), storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
    const ed = createEditor({ storage });
    const a = ed.addStroke(side(0.04));
    ed.drawPoint(null, { anchor: a.anchors[1] });
    ed.drawPoint([0.1, 0.05, 0.09]);
    const b = ed.finishDrawing();
    expect(b.anchors[0]).toBe(a.anchors[1]);
    const c = ed.addStroke(side(0.08));
    ed.select('anchor', a.anchors[2]); ed.select('anchor', c.anchors[2], { add: true });
    ed.weldSelected();
    expect(ed.document.curves.find((x) => x.id === c.id).anchors[2]).toBe(a.anchors[2]);
    expect(ed.ui.undoName).toBe('Weld 2 anchors');
    ed.setConv(ed.document.groups[0].id, { step: 0.006 }, 'Loop step');
    expect(ed.document.groups[0].conv.step).toBe(0.006);
  });
});

describe('the document with conversion settings', () => {
  it('writes them out and reads them back', () => {
    const { doc } = lock();
    const back = parseDocument(serializeDocument(doc));
    expect(back.ok).toBe(true);
    expect(back.document.groups[0].conv).toEqual(CONV_DEFAULTS);
  });

  it('refuses a loop step that would make thousands of loops', () => {
    const { doc } = lock();
    doc.groups[0].conv.step = 0.0001;
    doc.groups[0].conv.tip = 'spiky';
    const v = validateDocument(doc);
    expect(v.errors.map((e) => e.path)).toEqual(['groups[0].conv.step', 'groups[0].conv.tip']);
  });
});

describe('phase 3b: guides, cutting, gradual tips, symmetry', () => {
  it('puts a loop exactly through a guide on every curve it crosses', () => {
    const { doc, cs } = lock([0.04, 0.07]);
    const g = addGuide(doc, [{ curve: cs[0].id, t: 0.37 }, { curve: cs[1].id, t: 0.52 }]);
    expect(g).toMatchObject({ density: 1, radius: 4, blend: 1, name: 'Guide 1' });
    const samples = sampleCurves(doc);
    const [L] = lockTables(doc, { samples });
    const k = L.table.guideRows[0];
    expect(k).toBeGreaterThan(0);
    expect(dist(L.table.rows.get(cs[0].id)[k], pointAt(samples.get(cs[0].id), 0.37))).toBeLessThan(1e-3);
    expect(dist(L.table.rows.get(cs[1].id)[k], pointAt(samples.get(cs[1].id), 0.52))).toBeLessThan(1e-3);
  });

  it('makes more loops around a guide with density', () => {
    const plain = lock([0.04, 0.07]);
    const base = lockTables(plain.doc)[0].table.count;
    addGuide(plain.doc, [{ curve: plain.cs[0].id, t: 0.5 }, { curve: plain.cs[1].id, t: 0.5 }], { density: 3, radius: 5 });
    expect(lockTables(plain.doc)[0].table.count).toBeGreaterThan(base + 3);
  });

  it('drops a guide when one of its two curves goes, and validates guides', () => {
    const { doc, cs } = lock([0.04, 0.07]);
    addGuide(doc, [{ curve: cs[0].id, t: 0.5 }, { curve: cs[1].id, t: 0.5 }]);
    expect(validateDocument(doc).ok).toBe(true);
    const bad = structuredClone(doc);
    bad.guides[0].hits[0].t = 2;
    bad.guides[0].density = 9;
    expect(validateDocument(bad).errors.map((e) => e.path)).toEqual(['guides[0].hits[0]', 'guides[0].density']);
    removeItems(doc, [cs[0].id]);
    expect(doc.guides).toHaveLength(0);
    expect(addGuide(doc, [{ curve: cs[1].id, t: 0.2 }, { curve: cs[1].id, t: 0.6 }])).toBeNull();
  });

  it('cuts a curve at an anchor, but not a curve with walls', () => {
    const doc = newDocument();
    const c = addCurve(doc, side(0.04));
    const n = splitCurve(doc, c.id, c.anchors[1]);
    expect(c.anchors).toHaveLength(2);
    expect(n.anchors[0]).toBe(c.anchors[1]);
    expect(splitCurve(doc, c.id, c.anchors[0])).toBeNull();
    const w = lock([0.04, 0.07]);
    expect(splitCurve(w.doc, w.cs[0].id, w.cs[0].anchors[1])).toBeNull();
  });

  it('splits a wall along its middle into two flat walls', () => {
    const { doc, cs } = lock([0.04, 0.08]);
    const wid = doc.walls[0].id;
    const mid = wallMiddle(doc, wid);
    expect(mid).toHaveLength(3);
    const r = splitWall(doc, wid, mid);
    expect(doc.walls.map((w) => [w.a, w.b, w.bulge])).toEqual([[cs[0].id, r.curve.id, 0], [r.curve.id, cs[1].id, 0]]);
    const [g] = convertDocument(doc);
    expect(g.locks).toBe(1);
  });

  it('tapers a point tip gradually: fewer faces meet at the tip', () => {
    const make = (tip) => { const L = lock([0.03, 0.05, 0.07, 0.09, 0.11], { tip }); const [t] = lockTables(L.doc); return { g: convertDocument(L.doc)[0], tip: t.table.cent.at(-1) }; };
    const atTip = ({ g, tip }) => { let v = 0, bd = Infinity; g.pos.forEach((p, i) => { const d = dist(p, tip); if (d < bd) { bd = d; v = i; } }); return g.faces.filter((f) => f.includes(v)).length; };
    const fan = make('point'), grad = make('gradual');
    expect(atTip(fan)).toBe(4); // every wall's last quad closes on the tip
    expect(atTip(grad)).toBeLessThan(atTip(fan));
    expect(grad.g.faces.length).toBeLessThan(fan.g.faces.length);
    for (const f of grad.g.faces) expect(new Set(f).size).toBe(f.length);
  });

  it('mirrors a group across the head at conversion, and bakes the mirror into curves', () => {
    const { doc } = lock([0.04, 0.07]);
    const one = convertDocument(doc)[0];
    doc.groups[0].sym = true;
    const two = convertDocument(doc)[0];
    expect(two.faces).toHaveLength(one.faces.length * 2);
    expect(two.mirrored).toBe(true);
    const m = bakeMirror(doc, doc.groups[0].id);
    expect(doc.groups[0].sym).toBe(false);
    expect(doc.groups[1]).toBe(m);
    expect(doc.curves.filter((c) => c.group === m.id)).toHaveLength(2);
    expect(doc.walls.filter((w) => w.group === m.id)).toHaveLength(1);
    const back = convertDocument(doc);
    expect(back.map((g) => g.faces.length)).toEqual([one.faces.length, one.faces.length]);
    expect(validateDocument(doc).ok).toBe(true);
  });
});

describe('phase 3c: welded trunks', () => {
  it('a lock sharing a trunk with a longer one takes its loops there, vertex for vertex', () => {
    const doc = newDocument();
    // lock A: two curves 18 cm long; lock B: two curves 14 cm long, B's first curve running along A's second for its
    // first two spans (the same anchors), then parting from it
    const col = (x, n, len, z = 0.08) => Array.from({ length: n }, (_, i) => [x + 0.002 * i, 0.18 - (len * i) / (n - 1), z]);
    const a1 = addCurve(doc, col(0.03, 4, 0.18)), a2 = addCurve(doc, col(0.06, 4, 0.18));
    addWall(doc, a1.id, a2.id);
    const b1 = addCurveFrom(doc, a2.anchors[0]);
    b1.anchors.push(a2.anchors[1], a2.anchors[2]);
    appendAnchor(doc, b1.id, [0.1, 0.04, 0.085]);
    const b2 = addCurve(doc, [[0.09, 0.18, 0.08], [0.1, 0.13, 0.082], [0.11, 0.08, 0.085], [0.12, 0.04, 0.088]]);
    addWall(doc, b1.id, b2.id);
    const tables = lockTables(doc);
    const A = tables.find((t) => t.curves.includes(a1.id)), B = tables.find((t) => t.curves.includes(b1.id));
    expect(tables[0]).toBe(A); // the longer lock first
    expect(B.trunk).toBeGreaterThan(2);
    // every A loop on the shared run (above A's third anchor) has a B loop at the same place on the trunk
    const yFork = doc.anchors[a2.anchors[2]][1];
    const onTrunk = A.table.rows.get(a2.id).filter((p) => p[1] > yFork + 1e-4);
    const mine = B.table.rows.get(b1.id);
    for (const q of onTrunk) expect(Math.min(...mine.map((p) => dist(p, q)))).toBeLessThan(5e-4);
  });
});
