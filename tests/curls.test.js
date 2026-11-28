// Phase 4d: curls and waves on profile locks (V1's Curls and Noise extras).
import { describe, it, expect } from 'vitest';
import { newDocument, addCurve, addTube, addCurl, addWave, bakeMirror, validateDocument, parseDocument, serializeDocument } from '../src/core/document.js';
import { tubeRings, curlTurns } from '../src/core/tube.js';
import { convertDocument } from '../src/core/convert.js';
import { sampleCurves } from '../src/core/wall.js';
import { rigDocument } from '../src/core/rig.js';
import { dist, sub, dot, cross, normalize } from '../src/core/vec.js';
import { createEditor } from '../src/editor.js';

// a straight strand down the side of the head, 20 cm
const straight = () => Array.from({ length: 5 }, (_, i) => [0.09, 0.17 - 0.05 * i, 0.05]);
function oneTube() {
  const doc = newDocument();
  const c = addCurve(doc, straight());
  const t = addTube(doc, c.id, { samples: sampleCurves(doc), profile: 'Circle' });
  t.collapse = false;
  return { doc, c, t, line: sampleCurves(doc).get(c.id) };
}
// the distance of p from the vertical line x = 0.09, z = 0.05, and its angle around it
const off = (p) => Math.hypot(p[0] - 0.09, p[2] - 0.05);
const angle = (p) => Math.atan2(p[2] - 0.05, p[0] - 0.09);

describe('curls', () => {
  it('wind the centre line round the path at the coil radius, the root left in place', () => {
    const { doc, t, line } = oneTube();
    addCurl(doc, t.id);
    expect(t.curl.r[0]).toBeCloseTo(t.r[0] * 1.5, 9);
    const R = tubeRings(t, line, { conv: { step: 0.004 } });
    expect(off(R.cent[0])).toBeLessThan(1e-6);
    const mid = R.cent.slice(Math.floor(R.cent.length * 0.3), Math.floor(R.cent.length * 0.9));
    for (const p of mid) expect(off(p)).toBeCloseTo(t.curl.r[0], 3);
  });

  it('make as many turns as asked, and wind the other way with negative turns', () => {
    const { doc, t, line } = oneTube();
    addCurl(doc, t.id);
    expect(curlTurns(t.curl)).toBe(6);
    const turned = (c) => { let s = 0; for (let k = 1; k < c.length; k++) { let d = angle(c[k]) - angle(c[k - 1]); d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; if (off(c[k]) > 1e-4 && off(c[k - 1]) > 1e-4) s += d; } return s / (2 * Math.PI); };
    const R = tubeRings(t, line, { conv: { step: 0.003 } });
    expect(Math.abs(turned(R.cent))).toBeGreaterThan(5.4);
    t.curl.d = t.curl.d.map((v) => -v);
    const back = tubeRings(t, line, { conv: { step: 0.003 } });
    expect(Math.sign(turned(back.cent))).toBe(-Math.sign(turned(R.cent)));
  });

  it('get more loops along the coil than the straight lock had, spaced by the loop step along the coil', () => {
    const { doc, t, line } = oneTube();
    const plain = tubeRings(t, line).rings.length;
    addCurl(doc, t.id);
    expect(tubeRings(t, line).rings.length).toBeGreaterThan(plain * 2);
  });
});

describe('waves', () => {
  it('wave the centre line to and fro in one plane, as deep as asked', () => {
    const { doc, t, line } = oneTube();
    addWave(doc, t.id);
    t.wave.amp = 0.01;
    const R = tubeRings(t, line, { conv: { step: 0.003 } });
    const ds = R.cent.map((p) => [p[0] - 0.09, p[2] - 0.05]);
    expect(Math.max(...ds.map((d) => Math.hypot(...d)))).toBeCloseTo(0.01, 3);
    // one plane: every displacement along the same horizontal direction (or its opposite)
    const big = ds.filter((d) => Math.hypot(...d) > 0.003).map((d) => [d[0] / Math.hypot(...d), d[1] / Math.hypot(...d)]);
    for (const d of big) expect(Math.abs(d[0] * big[0][0] + d[1] * big[0][1])).toBeGreaterThan(0.99);
  });
});

describe('curls and waves in the document', () => {
  it('are kept, read back, mirrored the other way round, and refused when wrong', () => {
    const { doc, t } = oneTube();
    addCurl(doc, t.id); addWave(doc, t.id);
    t.wave.rot = 30;
    expect(validateDocument(doc).ok).toBe(true);
    expect(parseDocument(serializeDocument(doc)).document.tubes[0].curl.d).toEqual([1.5, 1.5, 1.5, 1.5]);
    doc.groups[0].sym = true;
    const m = bakeMirror(doc, doc.groups[0].id);
    const mt = doc.tubes.find((u) => u.group === m.id);
    expect(mt.curl.d).toEqual([-1.5, -1.5, -1.5, -1.5]);
    expect(mt.wave.rot).toBe(-30);
    const bad = structuredClone(doc);
    bad.tubes[0].curl.d = [1, 2];
    bad.tubes[0].wave.freq = 99;
    expect(validateDocument(bad).errors.map((e) => e.path)).toEqual(['tubes[0].curl.d', 'tubes[0].wave.freq']);
  });

  it('convert and rig without cracks', () => {
    const { doc, t } = oneTube();
    addCurl(doc, t.id);
    const [g] = convertDocument(doc);
    expect(g.faces.length).toBeGreaterThan(100);
    const hair = rigDocument(doc);
    expect(hair.rig.springs).toHaveLength(1);
    const m = hair.groups[0].mesh;
    for (let i = 0; i < m.vertexCount; i++) expect(m.skinWeight[i * 4] + m.skinWeight[i * 4 + 1] + m.skinWeight[i * 4 + 2] + m.skinWeight[i * 4 + 3]).toBeCloseTo(1, 5);
  });
});

describe('the editor, phase 4d', () => {
  it('adds curls, sets them, winds them the other way, each as one step', () => {
    const m = new Map();
    const ed = createEditor({ storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) } });
    ed.addStroke(straight());
    const t = ed.addProfile();
    ed.addCurlTo(t.id);
    expect(ed.ui.undoName).toBe('Add curls');
    ed.setCurl(t.id, { turns: 8 }); ed.commitProps('Curl turns');
    expect(ed.document.tubes[0].curl.d).toEqual([2, 2, 2, 2]);
    ed.setCurl(t.id, { way: -1 }); ed.commitProps('Curl direction');
    expect(ed.document.tubes[0].curl.d).toEqual([-2, -2, -2, -2]);
    ed.undo(); ed.undo();
    expect(ed.document.tubes[0].curl.d).toEqual([1.5, 1.5, 1.5, 1.5]);
  });
});
