import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLock } from '../src/lock.js';
import { arcPoint, arcLength } from '../src/surface.js';
import { checkMesh, checkUVs, signedVolume, position, normal, faces } from './helpers.js';

const HEAD = [0, 0.09, 0];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const ctx = { headCenter: HEAD };

/** A lock from a list of curves given as point lists (each curve gets its own anchors). */
function lockOf(curves, extra = {}) {
  const anchors = [], refs = [];
  for (const c of curves) { refs.push({ anchors: c.map((p) => anchors.push(p) - 1) }); }
  return { anchors, curves: refs, ...extra };
}

// A card on the right side of the head: two curves running down, 3 cm apart at the root.
const cardCurves = [
  [[0.085, 0.17, 0.045], [0.11, 0.1, 0.05], [0.112, 0.03, 0.04], [0.1, -0.04, 0.035]],
  [[0.095, 0.17, 0.015], [0.118, 0.1, 0.015], [0.12, 0.03, 0.012], [0.105, -0.04, 0.02]],
];

// A tube hanging down behind the head: four curves round a centre line, with a quarter turn of twist.
function tubeCurves(count = 4, { twist = Math.PI / 2, radius = 0.02, tipRadius = 0.004, steps = 5 } = {}) {
  const curves = Array.from({ length: count }, () => []);
  for (let k = 0; k < steps; k++) {
    const t = k / (steps - 1);
    const centre = [0.01 * Math.sin(t * 3), 0.12 - 0.3 * t, -0.13 - 0.03 * Math.sin(t * Math.PI)];
    const r = radius + (tipRadius - radius) * t * t;
    for (let i = 0; i < count; i++) {
      const a = (2 * Math.PI * i) / count + twist * t;
      curves[i].push([centre[0] + r * Math.cos(a), centre[1], centre[2] + r * Math.sin(a)]);
    }
  }
  return curves;
}

test('arc: a wall bowed by half its width is a half circle', () => {
  const a = [0, 0, 0], b = [2, 0, 0], out = [0, 1, 0];
  const mid = arcPoint(a, b, out, 1, 0.5);
  assert.ok(dist(mid, [1, 1, 0]) < 1e-12);
  for (const w of [0, 0.1, 0.25, 0.7, 1]) assert.ok(Math.abs(dist(arcPoint(a, b, out, 1, w), [1, 0, 0]) - 1) < 1e-12, 'on the circle');
  assert.ok(dist(arcPoint(a, b, out, 1, 0), a) < 1e-12 && dist(arcPoint(a, b, out, 1, 1), b) < 1e-12, 'ends stay on the curves');
  assert.ok(Math.abs(arcLength(2, 1) - Math.PI) < 1e-12);
  assert.ok(dist(arcPoint(a, b, out, -0.5, 0.5), [1, -0.5, 0]) < 1e-12, 'negative bulge bows the other way');
  assert.deepEqual(arcPoint(a, b, out, 0, 0.25), [0.5, 0, 0]);
});

test('lock: an open two-curve lock is a sheet with the same number of loops on both curves', () => {
  const mesh = buildLock(lockOf(cardCurves, { walls: [{ columns: 3, bulge: 0.15 }], settings: { merge: false } }), ctx);
  const info = checkMesh(mesh, 'card');
  checkUVs(mesh, 'card');
  assert.equal(mesh.closed, false);
  assert.equal(mesh.curveVerts.length, 2);
  assert.equal(mesh.curveVerts[0].length, mesh.rows);
  assert.equal(mesh.curveVerts[1].length, mesh.rows);
  assert.equal(info.tris, 0);
  assert.equal(info.quads, 3 * (mesh.rows - 1), 'rows x columns quads');
  assert.equal(info.boundaryEdges, 2 * (mesh.rows - 1) + 2 * 3, 'only the outline is open');
  // normals face away from the head
  for (let i = 0; i < mesh.vertexCount; i++) {
    const p = position(mesh, i), n = normal(mesh, i);
    assert.ok(n[0] * (p[0] - HEAD[0]) + n[1] * (p[1] - HEAD[1]) + n[2] * (p[2] - HEAD[2]) > 0, `normal ${i} faces away from the head`);
  }
  // the curves' own vertices sit on the anchors at root and tip
  assert.ok(dist(position(mesh, mesh.curveVerts[0][0]), cardCurves[0][0]) < 1e-6);
  assert.ok(dist(position(mesh, mesh.curveVerts[1][mesh.rows - 1]), cardCurves[1][3]) < 1e-6);
});

test('lock: positive bulge bows a sheet away from the head, negative towards it', () => {
  const build = (bulge) => buildLock(lockOf(cardCurves, { walls: [{ columns: 2, bulge }], settings: { merge: false } }), ctx);
  const flat = build(0), outward = build(0.2), inward = build(-0.2);
  // with 2 columns, vertex 1 of each row is the middle of the wall
  const r = Math.floor(flat.rows / 2);
  const mid = (m) => position(m, m.curveVerts[0][r] + 1);
  const d = (p) => dist(p, HEAD);
  assert.ok(d(mid(outward)) > d(mid(flat)) + 0.003, 'bowed out');
  assert.ok(d(mid(inward)) < d(mid(flat)) - 0.003, 'bowed in');
  checkMesh(outward, 'bowed out');
  checkMesh(inward, 'bowed in');
});

test('lock: three curves open make two walls; rib matching follows the anchors', () => {
  const third = cardCurves[1].map((p) => [p[0] - 0.012, p[1], p[2] - 0.03]);
  const mesh = buildLock(lockOf([...cardCurves, third], { settings: { merge: false } }), ctx);
  const info = checkMesh(mesh, 'three-curve sheet');
  checkUVs(mesh, 'three-curve sheet');
  assert.equal(mesh.curveVerts.length, 3);
  assert.ok(mesh.curveVerts.every((c) => c.length === mesh.rows), 'equal loop counts on all three curves');
  assert.equal(info.quads, 6 * (mesh.rows - 1));
  // u rises across the lock
  const u = (i) => mesh.uvs[mesh.curveVerts[i][2] * 2];
  assert.ok(u(0) === 0 && u(1) > 0.2 && u(1) < 0.8 && u(2) === 1);
});

test('lock: curves with different numbers of anchors still get equal loop counts', () => {
  const a = cardCurves[0];
  const b = [cardCurves[1][0], cardCurves[1][3]]; // two anchors against four
  const mesh = buildLock(lockOf([a, b]), ctx);
  checkMesh(mesh, 'uneven anchors');
  checkUVs(mesh, 'uneven anchors');
  assert.equal(mesh.curveVerts[0].length, mesh.curveVerts[1].length);
});

test('lock: a curve drawn tip to root is turned round', () => {
  const reversed = cardCurves[1].slice().reverse();
  const a = buildLock(lockOf(cardCurves), ctx);
  const b = buildLock(lockOf([cardCurves[0], reversed]), ctx);
  assert.equal(a.vertexCount, b.vertexCount);
  for (let i = 0; i < a.positions.length; i++) assert.ok(Math.abs(a.positions[i] - b.positions[i]) < 1e-5);
  checkMesh(b, 'reversed curve');
});

test('lock: loops crowd on a bend', () => {
  const bent = [
    [[0.1, 0.1, 0.03], [0.1, 0.0, 0.03], [0.14, -0.04, 0.03], [0.24, -0.04, 0.03]],
    [[0.1, 0.1, 0.0], [0.1, 0.0, 0.0], [0.14, -0.04, 0.0], [0.24, -0.04, 0.0]],
  ];
  const mesh = buildLock(lockOf(bent, { settings: { merge: false } }), ctx);
  checkMesh(mesh, 'bent card');
  const gaps = [];
  for (let r = 1; r < mesh.rows; r++) gaps.push(mesh.spine.along[r] - mesh.spine.along[r - 1]);
  const straightGap = gaps[1], tightest = Math.min(...gaps);
  assert.ok(tightest < straightGap * 0.75, `tightest ${tightest.toFixed(4)} vs straight ${straightGap.toFixed(4)}`);
  assert.ok(Math.max(...gaps) <= 0.012 + 1e-6, 'never wider than the spacing');
});

test('lock: closed tubes of 3 and 4 curves, twisted, capped: sealed, outward, quads only', () => {
  for (const count of [3, 4, 6]) {
    const lock = lockOf(tubeCurves(count), { closed: true, settings: { root: 'cap', tip: 'cap', merge: false }, walls: Array.from({ length: count }, () => ({ columns: 2, bulge: 0.2 })) });
    const mesh = buildLock(lock, ctx);
    const info = checkMesh(mesh, `tube ${count}`);
    checkUVs(mesh, `tube ${count}`);
    assert.equal(info.boundaryEdges, 0, `tube ${count} is watertight`);
    assert.ok(mesh.sealed);
    assert.ok(signedVolume(mesh) > 0, `tube ${count} faces outward`);
    assert.equal(info.tris, 0, `tube ${count}: even rim, so the caps are quads too`);
    assert.ok(mesh.curveVerts.every((c) => c.length === mesh.rows), 'equal loop counts');
    // bulge is outward: a mid-wall vertex is farther from the spine than the straight chord midpoint
    const r = 3, a = position(mesh, mesh.curveVerts[0][r]), b = position(mesh, mesh.curveVerts[1][r]);
    const mid = position(mesh, mesh.curveVerts[0][r] + 1), c = mesh.spine.points[r];
    const chordMid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    assert.ok(dist(mid, c) > dist(chordMid, c) + 1e-4, 'wall bows away from the spine');
  }
});

test('lock: an uncapped tube is open at both ends only, and still faces outward', () => {
  const mesh = buildLock(lockOf(tubeCurves(4), { closed: true, settings: { root: 'open', tip: 'open', merge: false }, walls: [{ columns: 2 }, { columns: 2 }, { columns: 2 }, { columns: 2 }] }), ctx);
  const info = checkMesh(mesh, 'open tube');
  assert.equal(info.boundaryEdges, 16, 'two rims of 8 edges');
  // every normal points away from the spine
  for (let r = 0; r < mesh.rows; r++) {
    const i = mesh.curveVerts[0][r], p = position(mesh, i), n = normal(mesh, i), c = mesh.spine.points[r];
    assert.ok(n[0] * (p[0] - c[0]) + n[1] * (p[1] - c[1]) + n[2] * (p[2] - c[2]) > 0);
  }
});

test('lock: two curves closed make a lens-shaped tube', () => {
  const lock = lockOf(cardCurves, { closed: true, walls: [{ columns: 4, bulge: 0.25 }, { columns: 4, bulge: 0.12 }], settings: { root: 'cap', tip: 'cap', merge: false } });
  const mesh = buildLock(lock, ctx);
  const info = checkMesh(mesh, 'lens');
  checkUVs(mesh, 'lens');
  assert.equal(info.boundaryEdges, 0);
  assert.ok(signedVolume(mesh) > 1e-7, 'encloses volume, faces outward');
  // wall 0 bows away from the head, wall 1 towards it
  const r = Math.floor(mesh.rows / 2), first = mesh.curveVerts[0][r];
  const front = position(mesh, first + 2), back = position(mesh, mesh.curveVerts[1][r] + 2);
  assert.ok(dist(front, HEAD) > dist(back, HEAD));
});

test('lock: curves that share a tip anchor end in triangles, not degenerate quads', () => {
  const lock = lockOf(cardCurves, { walls: [{ columns: 2, bulge: 0.1 }], settings: { merge: false } });
  // make both curves end on one shared anchor
  lock.curves[1].anchors[3] = lock.curves[0].anchors[3];
  const mesh = buildLock(lock, ctx);
  const info = checkMesh(mesh, 'shared tip');
  assert.equal(info.tris, 2, 'the last band is two triangles');
  assert.equal(info.quads, 2 * (mesh.rows - 2));
  checkUVs(mesh, 'shared tip');
});

test('lock: tip "point" closes a tube to a point and stays sealed', () => {
  const lock = lockOf(tubeCurves(4), { closed: true, settings: { root: 'cap', tip: 'point', merge: false }, walls: [{ columns: 2 }, { columns: 2 }, { columns: 2 }, { columns: 2 }] });
  const mesh = buildLock(lock, ctx);
  const info = checkMesh(mesh, 'pointed tube');
  assert.equal(info.boundaryEdges, 0);
  assert.equal(info.tris, 8, 'a fan of 8 triangles at the point');
  assert.ok(signedVolume(mesh) > 0);
});

test('lock: columns merge towards a narrowing tip with quads only', () => {
  const walls = Array.from({ length: 4 }, () => ({ columns: 5, bulge: 0.2 }));
  const lock = lockOf(tubeCurves(4, { radius: 0.03, tipRadius: 0.002, steps: 6 }), { closed: true, walls, settings: { root: 'cap', tip: 'cap' } });
  const merged = buildLock(lock, ctx);
  const plain = buildLock({ ...lock, settings: { root: 'cap', tip: 'cap', merge: false } }, ctx);
  const info = checkMesh(merged, 'merged tube');
  checkUVs(merged, 'merged tube');
  assert.equal(info.boundaryEdges, 0, 'still watertight');
  assert.equal(info.tris, 0, 'merging adds no triangles');
  assert.ok(signedVolume(merged) > 0);
  assert.ok(info.quads < checkMesh(plain, 'plain tube').quads, 'fewer faces than without merging');
  // vertices across the first loop and across the last: 20 columns at the root, 4 at the tip
  const across = (mesh, r) => new Set(faces(mesh).flat().filter((v) => Math.abs(mesh.along[v] - mesh.spine.along[r]) < 1e-7).map((v) => mesh.canon[v])).size;
  assert.equal(across(merged, 0) - 1, 20, 'root loop: 20 columns plus the cap hub');
  assert.equal(across(merged, merged.rows - 1) - 1, 4, 'tip loop: 4 columns plus the cap hub');
  // every curve still has one vertex on every loop
  assert.ok(merged.curveVerts.every((c) => c.length === merged.rows));
  // the smallest face is not a sliver: merging keeps tip quads from getting needle thin
  assert.ok(info.minArea > 1e-9, `smallest triangle ${info.minArea}`);
});

test('lock: taper narrows the lock about its spine', () => {
  const lock = lockOf(cardCurves, { walls: [{ columns: 3, bulge: 0 }], settings: { taper: { start: 0.5, tip: 0.1 } } });
  const mesh = buildLock(lock, ctx);
  checkMesh(mesh, 'tapered card');
  const w = (r) => dist(position(mesh, mesh.curveVerts[0][r]), position(mesh, mesh.curveVerts[1][r]));
  const full = dist(cardCurves[0][3], cardCurves[1][3]);
  assert.ok(Math.abs(w(mesh.rows - 1) - full * 0.1) < 1e-5, 'tip is a tenth of the drawn width');
});

test('lock: settings are bounded: an absurd spacing cannot explode the loop count', () => {
  const mesh = buildLock(lockOf(cardCurves, { settings: { spacing: 0.00001 } }), ctx);
  assert.ok(mesh.rows <= 256);
  checkMesh(mesh, 'dense card');
});
