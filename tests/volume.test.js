// Phase 4c: volume (hair lifted off the head), tapered profile locks, and the crown anchors locks root at.
import { describe, it, expect } from 'vitest';
import { newDocument, addCurve, addCurveFrom, appendAnchor, addWall, addTube, validateDocument } from '../src/core/document.js';
import { convertDocument } from '../src/core/convert.js';
import { sampleCurves, SPEC_HEAD } from '../src/core/wall.js';
import { lifted, VOLUME_RAMP } from '../src/core/volume.js';
import { rigDocument } from '../src/core/rig.js';
import { dist, sub } from '../src/core/vec.js';

const col = (x, n, len, z = 0.08) => Array.from({ length: n }, (_, i) => [x + 0.002 * i, 0.18 - (len * i) / (n - 1), z]);
const radial = (p) => dist(p, SPEC_HEAD.center);

describe('volume', () => {
  it('lifts a point away from the head, nothing at the root, the full amount from the ramp on', () => {
    const p = [0.08, 0.1, 0.05];
    expect(lifted(p, 0, 0.01, SPEC_HEAD.center)).toEqual(p);
    expect(radial(lifted(p, VOLUME_RAMP, 0.01, SPEC_HEAD.center)) - radial(p)).toBeCloseTo(0.01, 9);
    const half = radial(lifted(p, VOLUME_RAMP / 2, 0.01, SPEC_HEAD.center)) - radial(p);
    expect(half).toBeGreaterThan(0.002); expect(half).toBeLessThan(0.008);
  });

  it('lifts a group\'s lock off the head: its root stays, its tip half lifts out', () => {
    const doc = newDocument();
    const a = addCurve(doc, col(0.05, 4, 0.2)), b = addCurve(doc, col(0.08, 4, 0.2));
    addWall(doc, a.id, b.id, { segs: 2 });
    const plain = convertDocument(doc)[0];
    doc.groups[0].conv.volume = 0.012;
    expect(validateDocument(doc).ok).toBe(true);
    const lift = convertDocument(doc)[0];
    expect(lift.pos.length).toBe(plain.pos.length);
    const moved = lift.pos.map((p, i) => radial(p) - radial(plain.pos[i]));
    const top = plain.pos.reduce((k, p, i) => (p[1] > plain.pos[k][1] ? i : k), 0), low = plain.pos.reduce((k, p, i) => (p[1] < plain.pos[k][1] ? i : k), 0);
    expect(moved[top]).toBeLessThan(1e-6);
    expect(moved[low]).toBeGreaterThan(0.01);
  });

  it('keeps locks sharing a trunk stitched: no cracks in the rig', () => {
    const doc = newDocument();
    const a1 = addCurve(doc, col(0.03, 4, 0.24)), a2 = addCurve(doc, col(0.06, 4, 0.24));
    addWall(doc, a1.id, a2.id);
    const b1 = addCurveFrom(doc, a2.anchors[0]);
    b1.anchors.push(a2.anchors[1], a2.anchors[2]);
    appendAnchor(doc, b1.id, [0.1, -0.035, 0.085]);
    const b2 = addCurve(doc, [[0.09, 0.18, 0.08], [0.1, 0.11, 0.082], [0.11, 0.04, 0.085], [0.12, -0.035, 0.088]]);
    addWall(doc, b1.id, b2.id);
    doc.groups[0].conv.volume = 0.015;
    const m = rigDocument(doc).groups[0].mesh, at = new Map();
    let bad = 0;
    for (let i = 0; i < m.vertexCount; i++) {
      const key = [0, 1, 2].map((c) => Math.round(m.positions[i * 3 + c] / 2e-5)).join(',');
      const skin = Array.from(m.skinIndex.slice(i * 4, i * 4 + 4)).join(',') + Array.from(m.skinWeight.slice(i * 4, i * 4 + 4)).map((v) => v.toFixed(3)).join(',');
      if (at.has(key) && at.get(key) !== skin) bad++; else at.set(key, skin);
    }
    expect(bad).toBe(0);
  });

  it('lifts profile locks too, and refuses a volume past 5 cm', () => {
    const doc = newDocument();
    const c = addCurve(doc, col(0.06, 4, 0.15, 0.09));
    addTube(doc, c.id, { samples: sampleCurves(doc) });
    const plain = convertDocument(doc)[0];
    doc.groups[0].conv.volume = 0.01;
    const lift = convertDocument(doc)[0];
    expect(Math.max(...lift.pos.map((p, i) => radial(p) - radial(plain.pos[i])))).toBeGreaterThan(0.008);
    doc.groups[0].conv.volume = 0.2;
    expect(validateDocument(doc).errors.map((e) => e.path)).toEqual(['groups[0].conv.volume']);
  });
});

describe('tapered profile locks', () => {
  it('start with the end radius at 60 % of the start', () => {
    const doc = newDocument();
    const c = addCurve(doc, col(0.06, 4, 0.15, 0.09));
    const t = addTube(doc, c.id, { samples: sampleCurves(doc) });
    expect(t.r[1] / t.r[0]).toBeCloseTo(0.8, 9);
    expect(t.r[2] / t.r[0]).toBeCloseTo(0.6, 9);
  });
});
