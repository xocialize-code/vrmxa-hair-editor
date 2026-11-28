import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createHairBuilder, buildHair } from '../src/build.js';
import { groupTogether, lineGap, SHARE_DEFAULTS } from '../src/share.js';
import { rigShared, rigPiece } from '../src/rig.js';
import { buildStroke } from '../src/stroke.js';
import { validateDocument } from '../src/document.js';
import { writeHairGlb } from '../src/glb.js';
import { createHairObjects } from '../src/three-adapter.js';

const bundle = () => JSON.parse(readFileSync(new URL('../fixtures/stroke-bundle.json', import.meta.url), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const chainsOf = (hair) => hair.groups[0].pieces.map((p) => `${p.id}>${p.chain}`);

// straight strokes hanging side by side, `gap` metres apart
function row(count, gap, extra = () => ({})) {
  return {
    format: 'vrmxa-hair-locks', version: 1,
    groups: [{ id: 'g', strokes: Array.from({ length: count }, (_, k) => ({ id: `s${k}`, anchors: [[0.12, 0.1, k * gap], [0.125, 0.0, k * gap], [0.12, -0.1, k * gap]], ...extra(k) })) }],
  };
}

test('share: strokes that lie together share a chain, three to a chain', () => {
  const hair = buildHair(bundle());
  assert.deepEqual([hair.stats.pieces, hair.stats.chains, hair.stats.sharedChains], [14, 6, 4]);
  const left = hair.groups[0].pieces.filter((p) => p.mirrored === false);
  assert.deepEqual(left.map((p) => p.chain), ['wisp-1+2', 'wisp-1+2', 'wisp-1+2', 'wisp-4+2', 'wisp-4+2', 'wisp-4+2', 'wisp-7']);
  assert.deepEqual(left.map((p) => p.sharesChain), [true, true, true, true, true, true, false]);
  // the three pieces of a tuft point at the same joints
  assert.equal(left[0].jointOffset, left[1].jointOffset);
  assert.equal(left[0].jointOffset, left[2].jointOffset);
  assert.notEqual(left[0].jointOffset, left[3].jointOffset);
  assert.equal(left[0].rig.joints, left[2].rig.joints, 'one joint list, shared');
  // one spring per chain; without sharing there would be 14
  assert.equal(hair.rig.springs.length, 6);
  assert.equal(hair.rig.joints.length, 1 + 6 * left[0].rig.joints.length);
});

test('share: the shared chain runs along the average line of its strokes', () => {
  const hair = buildHair(bundle());
  const each = buildHair({ ...bundle(), groups: bundle().groups.map((g) => ({ ...g, strokeChains: { mode: 'each' } })) });
  const tuft = hair.groups[0].pieces.filter((p) => p.chain === 'wisp-1+2');
  const own = each.groups[0].pieces.filter((p) => ['wisp-1', 'wisp-2', 'wisp-3'].includes(p.id));
  tuft[0].rig.joints.forEach((j, k) => {
    const mean = [0, 1, 2].map((c) => (own[0].rig.joints[k].position[c] + own[1].rig.joints[k].position[c] + own[2].rig.joints[k].position[c]) / 3);
    assert.ok(dist(j.position, mean) < 0.003, `joint ${k} is ${dist(j.position, mean)} from the mean of the three own chains`);
    // and it is nearest the middle stroke
    assert.ok(dist(j.position, own[1].rig.joints[k].position) < dist(j.position, own[0].rig.joints[k].position));
  });
  // the chain's hit radius covers the tuft, not one stroke
  assert.ok(tuft[0].rig.spring.hitRadius > own[0].rig.spring.hitRadius);
});

test('share: weights on a shared chain are sound and go by each stroke\'s own length', () => {
  const hair = buildHair(bundle());
  const g = hair.groups[0];
  for (const piece of g.pieces) {
    const count = piece.rig.joints.length;
    const m = piece.mesh;
    for (let i = 0; i < m.vertexCount; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = piece.rig.skinWeight[i * 4 + k], j = piece.rig.skinIndex[i * 4 + k];
        sum += w;
        if (w > 0) assert.ok(j <= count - 1, `${piece.id}: the tail carries no weight`);
      }
      assert.ok(Math.abs(sum - 1) < 1e-6);
    }
    // root on the head, tip on the last moving joint, on every member
    const rootV = m.curveVerts[0][0], tipV = m.curveVerts[0][m.rows - 1];
    assert.deepEqual([piece.rig.skinIndex[rootV * 4], piece.rig.skinWeight[rootV * 4]], [0, 1]);
    assert.deepEqual([piece.rig.skinIndex[tipV * 4], piece.rig.skinWeight[tipV * 4]], [count - 1, 1]);
  }
  // the group mesh points every tuft member at the same skeleton joints
  for (const piece of g.pieces) {
    const r = g.mesh.ranges.find((x) => x.id === piece.id);
    for (let i = r.vertexStart * 4; i < (r.vertexStart + r.vertexCount) * 4; i++) {
      const j = g.mesh.skinIndex[i];
      if (g.mesh.skinWeight[i] > 0 && j !== 0) assert.ok(j >= piece.jointOffset && j < piece.jointOffset + piece.rig.joints.length - 1);
    }
  }
});

test('share: mode "each" gives every stroke its own chain', () => {
  const doc = bundle();
  doc.groups[0].strokeChains = { mode: 'each' };
  const hair = buildHair(doc);
  assert.deepEqual([hair.stats.chains, hair.stats.sharedChains], [14, 0]);
  assert.ok(hair.groups[0].pieces.every((p) => p.chain === p.id && !p.sharesChain));
});

test('share: a stroke may ask for a chain of its own', () => {
  const doc = bundle();
  doc.groups[0].strokes[1].settings.spring = { shared: false };
  const left = buildHair(doc).groups[0].pieces.filter((p) => !p.mirrored);
  assert.deepEqual(left.map((p) => p.chain), ['wisp-1+2', 'wisp-2', 'wisp-1+2', 'wisp-1+2', 'wisp-5+2', 'wisp-5+2', 'wisp-5+2']);
});

test('share: size and reach are settings of the group', () => {
  const two = bundle(); two.groups[0].strokeChains = { size: 2 };
  assert.deepEqual(buildHair(two).groups[0].pieces.filter((p) => !p.mirrored).map((p) => p.chain), ['wisp-1+1', 'wisp-1+1', 'wisp-3+1', 'wisp-3+1', 'wisp-5+1', 'wisp-5+1', 'wisp-7']);
  const seven = bundle(); seven.groups[0].strokeChains = { size: 7, reach: 0.06 };
  assert.equal(buildHair(seven).stats.chains, 2, 'one chain a side');
  // neighbours are about 8 mm apart: a reach of 5 mm joins nothing
  const tight = bundle(); tight.groups[0].strokeChains = { reach: 0.005 };
  assert.deepEqual([buildHair(tight).stats.chains, buildHair(tight).stats.sharedChains], [14, 0]);
});

test('share: strokes far apart, pointing apart, or of very different length do not share', () => {
  assert.equal(buildHair(row(3, 0.01)).stats.chains, 1, 'three close strokes: one chain');
  assert.equal(buildHair(row(3, 0.05)).stats.chains, 3, '5 cm apart: three chains');
  // same root, but one hangs down and one sticks out sideways
  const apart = row(2, 0);
  apart.groups[0].strokes[1].anchors = [[0.12, 0.1, 0], [0.2, 0.1, 0], [0.3, 0.1, 0]];
  assert.equal(buildHair(apart).stats.chains, 2);
  // side by side, but one is a third of the length
  const short = row(2, 0.008);
  short.groups[0].strokes[1].anchors = [[0.12, 0.1, 0.008], [0.122, 0.07, 0.008], [0.123, 0.035, 0.008]];
  assert.equal(buildHair(short).stats.chains, 2);
  // the radial fixture's three strokes point three ways
  const radial = JSON.parse(readFileSync(new URL('../fixtures/radial-stroke.json', import.meta.url), 'utf8'));
  assert.equal(buildHair(radial).stats.sharedChains, 0);
});

test('share: strokes with different spring settings keep apart; fixed strokes stay fixed', () => {
  const stiff = row(3, 0.008, (k) => (k === 1 ? { settings: { spring: { stiffness: 1.2 } } } : {}));
  assert.deepEqual(chainsOf(buildHair(stiff)), ['s0>s0+1', 's1>s1', 's2>s0+1']);
  const fixed = row(3, 0.008, (k) => (k === 1 ? { settings: { spring: { joints: 0 } } } : {}));
  assert.deepEqual(chainsOf(buildHair(fixed)), ['s0>s0+1', 's1>null', 's2>s0+1']);
  // the spring of a shared chain is the strokes' common setting
  const soft = row(3, 0.008, () => ({ settings: { spring: { stiffness: 0.3, dragForce: 0.2 } } }));
  const spring = buildHair(soft).rig.springs[0].joints[0];
  assert.deepEqual([spring.stiffness, spring.dragForce], [0.3, 0.2]);
});

test('share: locks never share; a lock among strokes is left alone', () => {
  const doc = row(3, 0.008);
  doc.groups[0].locks = [{ id: 'card', anchors: [[0.12, 0.1, 0.004], [0.12, -0.1, 0.004], [0.12, 0.1, 0.012], [0.12, -0.1, 0.012]], curves: [{ anchors: [0, 1] }, { anchors: [2, 3] }] }];
  const hair = buildHair(doc);
  assert.deepEqual(chainsOf(hair), ['card>card', 's0>s0+2', 's1>s0+2', 's2>s0+2']);
});

test('share: both sides of the head come out alike', () => {
  const hair = buildHair(bundle());
  const pieces = hair.groups[0].pieces;
  for (const p of pieces.filter((x) => x.mirrored === false)) {
    const m = pieces.find((x) => x.id === `${p.id}~m`);
    assert.equal(m.rig.joints.length, p.rig.joints.length);
    p.rig.joints.forEach((j, k) => assert.deepEqual(m.rig.joints[k].position, [-j.position[0], j.position[1], j.position[2]], `${p.id} joint ${k}`));
    assert.deepEqual([...m.rig.skinWeight], [...p.rig.skinWeight]);
    assert.equal(m.chain, p.chain.replace(/^(wisp-\d)/, '$1~m'));
  }
  // gravity that leans sideways leans the other way on the mirror side
  const windy = bundle();
  for (const s of windy.groups[0].strokes) s.settings.spring = { gravityPower: 0.3, gravityDir: [0.5, -1, 0] };
  const springs = buildHair(windy).rig.springs;
  assert.deepEqual(springs.find((s) => s.name === 'HairLock wisp-1+2').joints[0].gravityDir, [0.5, -1, 0]);
  assert.deepEqual(springs.find((s) => s.name === 'HairLock wisp-1~m+2').joints[0].gravityDir, [-0.5, -1, 0]);
});

test('share: moving one stroke rebuilds that stroke and its own tuft\'s chain only', () => {
  const builder = createHairBuilder();
  const doc = bundle();
  const before = builder.build(doc);
  const edited = clone(doc);
  edited.groups[0].strokes[4].anchors[3][1] -= 0.004; // wisp-5, in the second tuft
  const after = builder.build(edited);
  assert.deepEqual([after.stats.built, after.stats.reused], [1, 6]);
  const joints = (hair, id) => hair.groups[0].pieces.find((p) => p.id === id).rig.joints;
  assert.equal(joints(after, 'wisp-1'), joints(before, 'wisp-1'), 'the first tuft keeps the very same chain');
  assert.equal(joints(after, 'wisp-7'), joints(before, 'wisp-7'));
  assert.notEqual(joints(after, 'wisp-4'), joints(before, 'wisp-4'), 'the second tuft has a new chain');
  assert.deepEqual(chainsOf(after), chainsOf(before), 'a small move does not regroup');
  // and an unchanged document rebuilds nothing, chains included
  const again = builder.build(clone(edited));
  assert.equal(again.stats.built, 0);
  assert.equal(joints(again, 'wisp-4'), joints(after, 'wisp-4'));
});

test('share: grouping is repeatable and every piece lands in exactly one group', () => {
  const meshes = Array.from({ length: 9 }, (_, k) => ({ id: k, mesh: buildStroke({ anchors: [[0.12, 0.1, k * 0.007], [0.12, -0.1, k * 0.007]] }) }));
  const a = groupTogether(meshes, SHARE_DEFAULTS), b = groupTogether(meshes, SHARE_DEFAULTS);
  assert.deepEqual(a.map((g) => g.map((p) => p.id)), [[0, 1, 2], [3, 4, 5], [6, 7, 8]]);
  assert.deepEqual(a.map((g) => g.map((p) => p.id)), b.map((g) => g.map((p) => p.id)));
  assert.equal(a.flat().length, 9);
  assert.ok(Math.abs(lineGap(meshes[0].mesh, meshes[2].mesh) - 0.014) < 1e-6);
  assert.equal(lineGap(meshes[3].mesh, meshes[3].mesh), 0);
  // nearest first: with room for one neighbour, stroke 0 takes stroke 1, not stroke 2
  assert.deepEqual(groupTogether(meshes.slice(0, 3), { size: 2, reach: 0.03 }).map((g) => g.map((p) => p.id)), [[0, 1], [2]]);
  // a group of one is its own chain: rigShared on one piece equals its own rig's joints
  const one = rigShared([meshes[0].mesh]), own = rigPiece(meshes[0].mesh);
  assert.equal(one.joints.length, own.joints.length);
  one.joints.forEach((j, k) => assert.ok(dist(j.position, own.joints[k].position) < 1e-6));
});

test('share: the hair item has one spring per chain, and turning a shared joint moves all its strokes', () => {
  const hair = buildHair(bundle());
  const glb = writeHairGlb(hair);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer).getUint32(12, true))));
  assert.equal(json.extensions.VRMC_springBone.springs.length, 6);
  assert.equal(json.skins[0].joints.length, hair.rig.joints.length);
  assert.ok(json.nodes.some((n) => n.name === 'HairLock_wisp-1+2_00'));

  const head = new THREE.Bone();
  head.position.set(0, 1.4, 0);
  const objects = createHairObjects(hair, head);
  head.updateWorldMatrix(true, true);
  const mesh = objects.meshes[0], g = hair.groups[0];
  const first = objects.bones[g.pieces.find((p) => p.id === 'wisp-1').jointOffset];
  const moved = (id) => {
    const r = g.mesh.ranges.find((x) => x.id === id), p = mesh.geometry.getAttribute('position');
    const v = new THREE.Vector3(), rest = new THREE.Vector3();
    let n = 0;
    for (let i = r.vertexStart; i < r.vertexStart + r.vertexCount; i++) { mesh.getVertexPosition(i, v); rest.fromBufferAttribute(p, i); if (v.distanceTo(rest) > 1e-4) n++; }
    return n;
  };
  for (const id of ['wisp-1', 'wisp-2', 'wisp-3', 'wisp-4']) assert.equal(moved(id), 0, `${id} is at rest`);
  first.rotation.x = 0.4;
  head.updateWorldMatrix(true, true);
  for (const id of ['wisp-1', 'wisp-2', 'wisp-3']) assert.ok(moved(id) > 20, `${id} follows the shared chain`);
  assert.equal(moved('wisp-4'), 0, 'the next tuft does not');
  objects.dispose();
});

test('share: the settings are validated', () => {
  const ok = bundle();
  ok.groups[0].strokeChains = { mode: 'shared', size: 4, reach: 0.02 };
  ok.groups[0].strokes[0].settings.spring = { shared: false };
  assert.deepEqual(validateDocument(ok).errors, []);
});
