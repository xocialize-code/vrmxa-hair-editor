import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildLock } from '../src/lock.js';
import { buildStroke } from '../src/stroke.js';
import { rigPiece, heldLength, SPRING_DEFAULTS, RIG_LIMITS } from '../src/rig.js';
import { joinWithMirror, mirrorMesh, PLANE_SNAP } from '../src/mirror.js';
import { buildHair } from '../src/build.js';
import { checkMesh, checkUVs, signedVolume, position } from './helpers.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)));
const HEAD = [0, 0.09, 0];
const ctx = { headCenter: HEAD };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const longStroke = { anchors: [[0.1, 0.12, 0], [0.12, 0.02, 0], [0.12, -0.1, 0.01], [0.11, -0.2, 0.02]] };

function checkWeights(mesh, rig, label) {
  const jointCount = rig.joints.length; // local indices: 0 head, 1..jointCount chain (the last is the tail)
  for (let i = 0; i < mesh.vertexCount; i++) {
    let sum = 0, bound = 0;
    for (let k = 0; k < 4; k++) {
      const w = rig.skinWeight[i * 4 + k], j = rig.skinIndex[i * 4 + k];
      assert.ok(w >= 0 && w <= 1, `${label}: weight in range`);
      if (w > 0) {
        bound++;
        assert.ok(j <= Math.max(0, jointCount - 1), `${label}: vertex ${i} is weighted to joint ${j}, but only the head and ${jointCount - 1} moving joints may carry weight`);
      } else assert.equal(j, 0, `${label}: an unused slot points at joint 0`);
      sum += w;
    }
    assert.ok(Math.abs(sum - 1) < 1e-6, `${label}: weights of vertex ${i} sum to ${sum}`);
    assert.ok(bound >= 1, `${label}: vertex ${i} is bound`);
  }
}

test('rig: weights sum to 1, every vertex is bound, the tail carries no weight', () => {
  const mesh = buildStroke(longStroke, ctx);
  const rig = rigPiece(mesh);
  checkWeights(mesh, rig, 'stroke');
  assert.ok(rig.joints.length >= 3);
});

test('rig: weights go by loop: a whole loop shares one set of weights, the root follows the head, the tip the last bone', () => {
  const mesh = buildLock({
    anchors: [[0.1, 0.15, 0.03], [0.12, 0.0, 0.03], [0.12, -0.15, 0.03], [0.1, 0.15, 0], [0.12, 0.0, 0], [0.12, -0.15, 0]],
    curves: [{ anchors: [0, 1, 2] }, { anchors: [3, 4, 5] }], settings: { merge: false },
  }, ctx);
  const rig = rigPiece(mesh);
  checkWeights(mesh, rig, 'card');
  const key = (i) => [0, 1, 2, 3].map((k) => `${rig.skinIndex[i * 4 + k]}:${rig.skinWeight[i * 4 + k].toFixed(6)}`).join(' ');
  for (let r = 0; r < mesh.rows; r++) assert.equal(key(mesh.curveVerts[0][r]), key(mesh.curveVerts[1][r]), `loop ${r} moves as one`);
  assert.equal(key(mesh.curveVerts[0][0]), '0:1.000000 0:0.000000 0:0.000000 0:0.000000', 'the root is held by the head');
  const tip = mesh.curveVerts[0][mesh.rows - 1];
  assert.equal(rig.skinIndex[tip * 4], rig.joints.length - 1, 'the tip follows the last moving joint');
  assert.equal(rig.skinWeight[tip * 4], 1);
});

test('rig: joints sit on the spine in order, one per 4.5 cm past the held root', () => {
  const mesh = buildStroke(longStroke, ctx);
  const rig = rigPiece(mesh);
  const L = mesh.spine.length;
  const expected = Math.min(RIG_LIMITS.maxJoints, Math.round((L - heldLength(L)) / RIG_LIMITS.jointSpacing));
  assert.equal(rig.joints.length, expected + 1, 'moving joints plus the tail');
  for (let k = 1; k < rig.joints.length; k++) assert.ok(rig.joints[k].along > rig.joints[k - 1].along);
  assert.ok(Math.abs(rig.joints[0].along - heldLength(L)) < 1e-9);
  assert.ok(dist(rig.joints[rig.joints.length - 1].position, mesh.spine.points[mesh.rows - 1]) < 1e-6, 'the tail is at the tip');
  for (const j of rig.joints) {
    const nearest = Math.min(...mesh.spine.points.map((p) => dist(p, j.position)));
    assert.ok(nearest < 0.012, 'joint lies on the spine');
  }
});

test('rig: spring defaults, overrides, and pieces fixed to the head', () => {
  const mesh = buildStroke(longStroke, ctx);
  const d = rigPiece(mesh).spring;
  assert.equal(d.stiffness, 0.6); assert.equal(d.dragForce, 0.4); assert.equal(d.gravityPower, 0);
  assert.deepEqual(d.gravityDir, [0, -1, 0]);
  assert.ok(d.hitRadius >= 0.004 && d.hitRadius <= 0.03, `hit radius ${d.hitRadius} comes from the piece's width`);
  const o = rigPiece(mesh, { stiffness: 1.5, gravityPower: 0.2, dragForce: 0.1, hitRadius: 0.05, joints: 2, hold: 0.3 });
  assert.deepEqual([o.spring.stiffness, o.spring.gravityPower, o.spring.dragForce, o.spring.hitRadius], [1.5, 0.2, 0.1, 0.05]);
  assert.equal(o.joints.length, 3);
  checkWeights(mesh, o, 'override');

  const fixed = rigPiece(mesh, { joints: 0 });
  assert.equal(fixed.joints.length, 0); assert.equal(fixed.spring, null);
  checkWeights(mesh, fixed, 'fixed');

  const stub = buildStroke({ anchors: [[0.1, 0.1, 0], [0.1, 0.075, 0]] }, ctx);
  assert.equal(rigPiece(stub).joints.length, 0, 'a 2.5 cm stub has no chain');
  checkWeights(stub, rigPiece(stub), 'stub');
});

test('rig: the assembled skeleton is one tree under the head, and every group mesh points into it', () => {
  for (const name of ['fringe', 'twisted-tube', 'mirrored-pair', 'radial-stroke', 'stroke-bundle']) {
    const hair = buildHair(fixture(name));
    const { joints, springs } = hair.rig;
    assert.equal(joints[0].parent, -1);
    assert.deepEqual(joints[0].position, [0, 0, 0]);
    joints.forEach((j, k) => { if (k) assert.ok(j.parent >= 0 && j.parent < k, 'parents come first'); });
    assert.equal(new Set(joints.slice(1).map((j) => j.name)).size, joints.length - 1, 'joint names are unique');
    const sprung = new Set();
    for (const s of springs) {
      s.joints.forEach((j, k) => {
        assert.ok(!sprung.has(j.joint), 'a joint belongs to one spring only');
        sprung.add(j.joint);
        if (k) assert.equal(joints[j.joint].parent, s.joints[k - 1].joint, 'a spring is a parent-to-child chain');
        else assert.equal(joints[j.joint].parent, 0, 'a chain hangs under the head');
        if (k < s.joints.length - 1) assert.ok('stiffness' in j && 'hitRadius' in j && 'dragForce' in j && 'gravityPower' in j);
        else assert.deepEqual(Object.keys(j), ['joint'], 'the tail has no settings');
      });
    }
    assert.equal(sprung.size, joints.length - 1, 'every chain joint is in a spring');
    for (const g of hair.groups) {
      for (const piece of g.pieces) {
        const range = g.mesh.ranges.find((r) => r.id === piece.id);
        for (let i = range.vertexStart; i < range.vertexStart + range.vertexCount; i++) {
          let sum = 0;
          for (let k = 0; k < 4; k++) {
            const w = g.mesh.skinWeight[i * 4 + k], j = g.mesh.skinIndex[i * 4 + k];
            sum += w;
            if (w > 0 && j !== 0) assert.ok(j >= piece.jointOffset && j < piece.jointOffset + piece.rig.joints.length - 1, `${name}/${piece.id}: joint ${j} belongs to this piece's chain`);
          }
          assert.ok(Math.abs(sum - 1) < 1e-6);
        }
      }
    }
  }
});

test('mirror: a mirrored piece is the exact reflection, wound the right way', () => {
  const hair = buildHair(fixture('mirrored-pair'));
  const pieces = hair.groups[0].pieces;
  const a = pieces.find((p) => p.id === 'side'), b = pieces.find((p) => p.id === 'side~m');
  assert.ok(a && b);
  assert.equal(a.mesh.vertexCount, b.mesh.vertexCount);
  for (let i = 0; i < a.mesh.vertexCount; i++) {
    assert.equal(b.mesh.positions[i * 3], -a.mesh.positions[i * 3]);
    assert.equal(b.mesh.positions[i * 3 + 1], a.mesh.positions[i * 3 + 1]);
    assert.equal(b.mesh.positions[i * 3 + 2], a.mesh.positions[i * 3 + 2]);
    assert.equal(b.mesh.normals[i * 3], -a.mesh.normals[i * 3]);
  }
  checkMesh(a.mesh, 'side');
  checkMesh(b.mesh, 'side mirrored'); // includes: faces agree with the (reflected) normals
  b.rig.joints.forEach((j, k) => assert.deepEqual(j.position, [-a.rig.joints[k].position[0], a.rig.joints[k].position[1], a.rig.joints[k].position[2]]));
  // normals of both halves point away from the head
  for (const piece of [a, b]) {
    const m = piece.mesh;
    let outward = 0;
    for (let i = 0; i < m.vertexCount; i++) {
      const p = position(m, i), c = m.spine.points[Math.min(m.rows - 1, Math.round((m.along[i] / m.spine.length) * (m.rows - 1)))];
      if (m.normals[i * 3] * (p[0] - c[0]) + m.normals[i * 3 + 1] * (p[1] - c[1]) + m.normals[i * 3 + 2] * (p[2] - c[2]) > 0) outward++;
    }
    assert.ok(outward > m.vertexCount * 0.9, `${piece.id}: normals point away from the spine`);
  }
});

test('mirror: a sealed tube stays outward-facing when reflected', () => {
  const doc = fixture('twisted-tube');
  doc.groups[0].locks[0].mirror = true;
  const [a, b] = buildHair(doc).groups[0].pieces;
  assert.equal(b.id, 'twin-tail~m');
  assert.ok(signedVolume(a.mesh) > 0 && signedVolume(b.mesh) > 0);
  assert.ok(Math.abs(signedVolume(a.mesh) - signedVolume(b.mesh)) < 1e-9);
  assert.equal(checkMesh(b.mesh, 'mirrored tube').boundaryEdges, 0);
});

test('mirror: a lock with an edge curve on the centre plane joins its image into one symmetric lock', () => {
  const hair = buildHair(fixture('mirrored-pair'));
  const pieces = hair.groups[0].pieces.filter((p) => p.source === 'centre');
  assert.equal(pieces.length, 1, 'one piece, not two');
  const m = pieces[0].mesh;
  assert.equal(pieces[0].mirrored, 'joined');
  checkMesh(m, 'centre');
  checkUVs(m, 'centre');
  assert.equal(m.curveVerts.length, 3, 'three curves: left, centre, right');
  for (let r = 0; r < m.rows; r++) {
    assert.ok(Math.abs(m.positions[m.curveVerts[1][r] * 3]) < 1e-7, 'the shared curve is on the plane');
    const l = position(m, m.curveVerts[0][r]), rr = position(m, m.curveVerts[2][r]);
    assert.ok(dist(l, [-rr[0], rr[1], rr[2]]) < 2e-5, `loop ${r} is symmetric`);
  }
  // every vertex has a twin across the plane
  for (let i = 0; i < m.vertexCount; i++) {
    const p = position(m, i);
    let best = Infinity;
    for (let j = 0; j < m.vertexCount; j++) best = Math.min(best, dist(position(m, j), [-p[0], p[1], p[2]]));
    assert.ok(best < 2e-5, `vertex ${i} has a mirror twin (${best})`);
  }
  // one chain, on the plane
  for (const j of pieces[0].rig.joints) assert.ok(Math.abs(j.position[0]) < 1e-6, 'joints are on the plane');
});

test('mirror: anchors near the plane are snapped onto it and shared', () => {
  const lock = {
    anchors: [[0.04, 0.2, 0.05], [0.05, 0.15, 0.1], [PLANE_SNAP * 0.6, 0.2, 0.06], [-PLANE_SNAP * 0.9, 0.15, 0.11]],
    curves: [{ anchors: [0, 1] }, { anchors: [2, 3] }], mirror: true,
  };
  const joined = joinWithMirror(lock);
  assert.ok(joined, 'the second curve counts as on the plane');
  assert.equal(joined.anchors.length, 6, 'two anchors are shared, two get twins');
  assert.equal(joined.curves.length, 3);
  assert.deepEqual(joined.anchors[2], [0, 0.2, 0.06]);
  assert.deepEqual(joined.curves[2].anchors.map((i) => joined.anchors[i]), [[-0.04, 0.2, 0.05], [-0.05, 0.15, 0.1]]);
  // an anchor outside the tolerance is not shared: the lock is mirrored as a second piece instead
  const apart = { ...lock, anchors: lock.anchors.map((p, i) => (i === 3 ? [0.002, 0.15, 0.11] : p)) };
  assert.equal(joinWithMirror(apart), null);
});

test('mirror: which locks join, and how', () => {
  const P = (x, y) => [[x, y, 0.1], [x, y - 0.1, 0.12]];
  const make = (xs, closed = false) => {
    const anchors = [], curves = [];
    xs.forEach((x) => { const [a, b] = P(x, 0.2); curves.push({ anchors: [anchors.push(a) - 1, anchors.push(b) - 1] }); });
    return { anchors, curves, closed, walls: xs.slice(0, closed ? xs.length : xs.length - 1).map((_, i) => ({ columns: i + 1 })) };
  };
  const xs = (lock) => lock.curves.map((c) => lock.anchors[c.anchors[0]][0]);
  const cols = (lock) => lock.walls.map((w) => w.columns);

  const last = joinWithMirror(make([0.06, 0.03, 0]));
  assert.deepEqual(xs(last), [0.06, 0.03, 0, -0.03, -0.06]);
  assert.deepEqual(cols(last), [1, 2, 2, 1]);
  assert.equal(last.closed, false);

  const first = joinWithMirror(make([0, 0.03, 0.06]));
  assert.deepEqual(xs(first), [-0.06, -0.03, 0, 0.03, 0.06]);
  assert.deepEqual(cols(first), [2, 1, 1, 2]);

  assert.equal(joinWithMirror(make([0.06, 0.03])), null, 'no curve on the plane');
  assert.equal(joinWithMirror(make([0.06, 0, 0.03])), null, 'an inner curve on the plane cannot be an edge');
  assert.equal(joinWithMirror(make([0, 0])), null, 'wholly on the plane');
});

test('mirror: a half shell with both edges on the plane becomes a closed tube', () => {
  // half a tube: front and back edge curves on the plane, one curve bulging to the side
  const lock = {
    anchors: [[0, 0.2, 0.13], [0, 0.05, 0.14], [0.03, 0.2, 0.1], [0.03, 0.05, 0.11], [0, 0.2, 0.07], [0, 0.05, 0.08]],
    curves: [{ anchors: [0, 1] }, { anchors: [2, 3] }, { anchors: [4, 5] }],
    walls: [{ columns: 2, bulge: 0.2 }, { columns: 2, bulge: 0.2 }],
    settings: { root: 'cap', tip: 'cap' }, mirror: true,
  };
  const joined = joinWithMirror(lock);
  assert.equal(joined.closed, true);
  assert.equal(joined.curves.length, 4);
  const mesh = buildLock(joined, ctx);
  assert.equal(checkMesh(mesh, 'shell').boundaryEdges, 0);
  assert.ok(signedVolume(mesh) > 0);

  // the same from a closed lock whose in-plane wall is dropped
  const closed = { ...lock, closed: true, walls: [...lock.walls, { columns: 1, bulge: 0 }] };
  const fromClosed = joinWithMirror(closed);
  assert.equal(fromClosed.closed, true);
  assert.equal(fromClosed.curves.length, 4);
  assert.equal(fromClosed.walls.length, 4);
  const mesh2 = buildLock(fromClosed, ctx);
  assert.equal(checkMesh(mesh2, 'shell from closed').boundaryEdges, 0);
  assert.ok(Math.abs(signedVolume(mesh2) - signedVolume(mesh)) < 1e-9, 'the same tube either way');
});

test('mirror: a stroke lying on the plane is its own image', () => {
  const doc = fixture('radial-stroke');
  doc.groups[0].strokes.forEach((s) => { s.mirror = true; });
  const ids = buildHair(doc).groups[0].pieces.map((p) => p.id);
  assert.deepEqual(ids, ['spike-front', 'spike-top', 'spike-top~m', 'flick', 'flick~m']);
});

test('mirror: reflecting twice gives the mesh back', () => {
  const mesh = buildStroke(longStroke, ctx);
  const twice = mirrorMesh(mirrorMesh(mesh));
  assert.deepEqual([...twice.positions], [...mesh.positions]);
  assert.deepEqual([...twice.indices], [...mesh.indices]);
  assert.deepEqual([...twice.quads], [...mesh.quads]);
});

test('rig: left to itself, the head holds half a piece, and never more than 20 cm', () => {
  assert.equal(SPRING_DEFAULTS.hold, null);
  assert.equal(heldLength(0.1), 0.05);
  assert.equal(heldLength(0.3), 0.15);
  assert.equal(heldLength(0.4), 0.2);
  assert.equal(heldLength(0.9), 0.2, 'long hair: the held stretch stops at 20 cm');
  assert.equal(heldLength(0.9, 0.5), 0.45, 'a hold that is asked for is taken as a share, without the limit');
  assert.equal(heldLength(0.3, 0), 0);
  // a 60 cm stroke: 20 cm held, 40 cm free on the most joints allowed
  const long = buildStroke({ anchors: [[0.1, 0.15, 0], [0.12, -0.05, 0], [0.12, -0.25, 0.02], [0.11, -0.44, 0.03]] }, ctx);
  const rig = rigPiece(long);
  assert.ok(Math.abs(rig.joints[0].along - 0.2) < 1e-9);
  assert.equal(rig.joints.length, RIG_LIMITS.maxJoints + 1);
  // a 20 cm piece: 10 cm held, 2 moving joints 5 cm apart, like most VRoid chains
  const mid = buildStroke({ anchors: [[0.1, 0.15, 0], [0.11, 0.05, 0], [0.11, -0.05, 0]] }, ctx);
  const r2 = rigPiece(mid);
  assert.equal(r2.joints.length, 3);
  assert.ok(Math.abs(r2.joints[0].along - mid.spine.length / 2) < 1e-9);
  // vertices on the held half follow the head only
  for (let i = 0; i < mid.vertexCount; i++) if (mid.along[i] <= mid.spine.length / 2) assert.deepEqual([r2.skinIndex[i * 4], r2.skinWeight[i * 4]], [0, 1]);
});
