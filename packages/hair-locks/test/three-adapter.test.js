import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { buildHairGeometry, createHairObjects, exportHairGlb, groupTexture } from '../src/three-adapter.js';
import { createHairBuilder } from '../src/build.js';

const demo = () => JSON.parse(readFileSync(new URL('../demo/example.json', import.meta.url), 'utf8'));

function head() {
  const root = new THREE.Group();
  const bone = new THREE.Bone();
  bone.name = 'J_Bip_C_Head';
  bone.position.set(0, 1.37, -0.02);
  bone.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.01);
  root.add(bone);
  root.updateWorldMatrix(true, true);
  return bone;
}

test('three is imported by the adapter only', () => {
  const dir = new URL('../src/', import.meta.url);
  const walk = (url) => readdirSync(url, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(`${e.name}/`, url)) : [new URL(e.name, url)]));
  const users = walk(dir).filter((f) => /from\s+['"]three['"/]|import\(['"]three/.test(readFileSync(f, 'utf8'))).map((f) => f.pathname.split('/src/')[1]);
  assert.deepEqual(users, ['three-adapter.js']);
});

test('adapter: document in, a BufferGeometry per group and the rig description out', () => {
  const out = buildHairGeometry(demo());
  assert.equal(out.groups.length, 6);
  for (const g of out.groups) {
    const geo = g.geometry;
    assert.ok(geo instanceof THREE.BufferGeometry);
    const count = geo.getAttribute('position').count;
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['skinIndex', 4], ['skinWeight', 4]]) {
      assert.equal(geo.getAttribute(name).itemSize, size);
      assert.equal(geo.getAttribute(name).count, count, name);
    }
    assert.equal(geo.index.count % 3, 0);
    assert.ok(geo.boundingSphere.radius > 0.01 && geo.boundingSphere.radius < 0.5);
  }
  assert.ok(out.rig.joints.length > 1 && out.rig.springs.length > 0);
  assert.equal(out.stats.built, 20);
});

test('adapter: the same builder rebuilds only what changed', () => {
  const builder = createHairBuilder();
  const doc = demo();
  buildHairGeometry(doc, { builder });
  doc.groups[0].locks[0].anchors[0][1] += 0.005;
  assert.deepEqual([buildHairGeometry(doc, { builder }).stats.built, buildHairGeometry(doc, { builder }).stats.built], [1, 0]);
});

test('adapter: bones and skinned meshes on a head; at rest the skin leaves every vertex where it was built', () => {
  const bone = head();
  const { hair } = buildHairGeometry(demo());
  const objects = createHairObjects(hair, bone);
  assert.equal(objects.bones.length, hair.rig.joints.length);
  assert.equal(objects.bones[0], bone);
  assert.equal(objects.meshes.length, 6);
  bone.updateWorldMatrix(true, true);
  for (const mesh of objects.meshes) {
    assert.ok(mesh.isSkinnedMesh && mesh.skeleton === objects.skeleton);
    const p = mesh.geometry.getAttribute('position'), v = new THREE.Vector3(), rest = new THREE.Vector3();
    for (let i = 0; i < p.count; i += 7) {
      mesh.getVertexPosition(i, v);          // skinned, in the mesh's own space
      rest.fromBufferAttribute(p, i);
      assert.ok(v.distanceTo(rest) < 1e-5, `vertex ${i} moved ${v.distanceTo(rest)} at rest`);
    }
  }
  // turning a chain joint moves the vertices bound to it and not the root
  const spring = hair.rig.springs[0];
  const first = objects.bones[spring.joints[0].joint];
  first.rotation.z = 0.5;
  bone.updateWorldMatrix(true, true);
  const mesh = objects.meshes[0], p = mesh.geometry.getAttribute('position');
  const range = hair.groups[0].mesh.ranges[0];
  let moved = 0, still = 0;
  const v = new THREE.Vector3(), rest = new THREE.Vector3();
  for (let i = range.vertexStart; i < range.vertexStart + range.vertexCount; i++) {
    mesh.getVertexPosition(i, v); rest.fromBufferAttribute(p, i);
    if (v.distanceTo(rest) > 1e-4) moved++; else still++;
  }
  assert.ok(moved > 0 && still > 0, `moved ${moved}, still ${still}`);
  objects.dispose();
  assert.equal(bone.children.length, 0, 'dispose removes the hair from the head');
});

test('adapter: export takes the head bone\'s name and rest transform', () => {
  const bone = head();
  const { hair } = buildHairGeometry(demo());
  const glb = exportHairGlb(hair, bone, { name: 'Hair_test' });
  const dv = new DataView(glb.buffer);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + dv.getUint32(12, true))));
  assert.equal(json.nodes[0].name, 'J_Bip_C_Head');
  assert.ok(Math.abs(json.nodes[0].translation[1] - 1.37) < 1e-6);
  assert.ok(Math.abs(json.nodes[0].rotation[0] - Math.sin(0.005)) < 1e-6);
  assert.equal(json.meshes[0].name, 'Hair_test');
  bone.scale.set(2, 2, 2);
  assert.throws(() => exportHairGlb(hair, bone), RangeError);
});

test('adapter: group texture runs root colour to tip colour', () => {
  const tex = groupTexture({ color: { root: [1, 0, 0], tip: [0, 0, 1] } }, 4);
  assert.deepEqual([...tex.image.data.subarray(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...tex.image.data.subarray(12, 16)], [0, 0, 255, 255]);
});
