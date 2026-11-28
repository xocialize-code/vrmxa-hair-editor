// The three.js side of the module. This is the only file that imports three.
//
//   buildHairGeometry(doc)      document in; a BufferGeometry per group, the bone and spring description, and stats out
//   createHairObjects(hair, headBone)  bones under the head bone and a SkinnedMesh per group, ready to render
//   exportHairGlb(hair, headBone)      the finished hair as a GLB hair item, placed by the head bone's rest transform
//
// Geometry is in the head bone's own space. Attributes follow three's names: position, normal, uv,
// skinIndex, skinWeight. Skin indices point into hair.rig.joints, where joint 0 is the head bone.

import * as THREE from 'three';
import { createHairBuilder } from './build.js';
import { writeHairGlb, HEAD_BONE_NAME } from './glb.js';

export { writeHairGlb, HEAD_BONE_NAME };

/** One group's joined mesh as a BufferGeometry. The typed arrays are shared with the build result, not copied. */
export function groupGeometry(group) {
  const m = group.mesh;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(m.skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(m.skinWeight, 4));
  geometry.setIndex(new THREE.BufferAttribute(m.indices, 1));
  geometry.computeBoundingSphere();
  geometry.name = group.id;
  return geometry;
}

/**
 * Document in, geometry out.
 * @param {object} doc  a hair document (validated here unless options.validate is false)
 * @param {{builder?: ReturnType<typeof createHairBuilder>, validate?: boolean}} [options]
 *   pass the same builder each time to rebuild only what changed
 * @returns {{groups: {id: string, name: string, color: object|null, geometry: THREE.BufferGeometry, pieces: object[]}[],
 *            rig: {joints: object[], springs: object[]}, stats: object, hair: object}}
 */
export function buildHairGeometry(doc, options = {}) {
  const builder = options.builder || createHairBuilder();
  const hair = builder.build(doc, { validate: options.validate });
  return {
    groups: hair.groups.map((g) => ({ id: g.id, name: g.name, color: g.color, pieces: g.pieces, geometry: groupGeometry(g) })),
    rig: hair.rig, stats: hair.stats, hair,
  };
}

/** A group's colours as a small texture: root colour at v = 0, tip colour at v = 1. Colours are sRGB values. */
export function groupTexture(group, height = 64) {
  const root = group.color?.root || [0.3, 0.22, 0.2], tip = group.color?.tip || group.color?.root || [0.46, 0.35, 0.31];
  const data = new Uint8Array(height * 4);
  for (let y = 0; y < height; y++) {
    const t = y / (height - 1);
    for (let c = 0; c < 3; c++) data[y * 4 + c] = Math.round(255 * (root[c] + (tip[c] - root[c]) * t));
    data[y * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, 1, height, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Put the hair on a head: chain bones under `headBone`, one SkinnedMesh per group.
 * @param {object} hair  a build result (or the `hair` field of buildHairGeometry's result)
 * @param {THREE.Object3D} headBone  the character's head bone
 * @param {{material?: (group: object, texture: THREE.Texture) => THREE.Material}} [options]
 * @returns {{bones: THREE.Object3D[], skeleton: THREE.Skeleton, meshes: THREE.SkinnedMesh[], dispose: () => void}}
 *   bones[k] is hair.rig.joints[k]; bones[0] is the head bone itself.
 */
export function createHairObjects(hair, headBone, options = {}) {
  const makeMaterial = options.material || ((group, map) => new THREE.MeshStandardMaterial({ map, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 }));
  const bones = [headBone];
  hair.rig.joints.forEach((j, k) => {
    if (k === 0) return;
    const bone = new THREE.Bone();
    bone.name = j.name;
    const parent = hair.rig.joints[j.parent].position;
    bone.position.set(j.position[0] - parent[0], j.position[1] - parent[1], j.position[2] - parent[2]);
    bones[j.parent].add(bone);
    bones.push(bone);
  });
  headBone.updateWorldMatrix(true, true);
  const skeleton = new THREE.Skeleton(bones); // bind matrices are taken from the bones as they stand now
  const meshes = [];
  for (const group of hair.groups) {
    if (!group.mesh.vertexCount) continue;
    const texture = groupTexture(group);
    const mesh = new THREE.SkinnedMesh(groupGeometry(group), makeMaterial(group, texture));
    mesh.name = `hair:${group.id}`;
    mesh.frustumCulled = false; // skinned hair leaves its rest bounds as soon as it sways
    headBone.add(mesh);        // the geometry is in head space
    mesh.updateWorldMatrix(true, false);
    mesh.bind(skeleton, mesh.matrixWorld);
    mesh.userData.hairTexture = texture;
    meshes.push(mesh);
  }
  const dispose = () => {
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.userData.hairTexture.dispose();
      for (const m of [].concat(mesh.material)) m.dispose();
    }
    for (const bone of bones.slice(1)) bone.removeFromParent();
    skeleton.dispose();
  };
  return { bones, skeleton, meshes, dispose };
}

/**
 * The finished hair as a GLB hair item, in the body's coordinates.
 * Call it with the character at rest: the head bone's world transform at this moment is written as
 * the head node, and a merge step expects that to be the body's rest transform.
 * @param {object} hair  a build result
 * @param {THREE.Object3D} headBone
 * @param {object} [options]  passed on to writeHairGlb (name, shadeColor, headBoneName; the bone's own name is the default)
 */
export function exportHairGlb(hair, headBone, options = {}) {
  headBone.updateWorldMatrix(true, false);
  const t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  headBone.matrixWorld.decompose(t, q, s);
  if (Math.abs(s.x - 1) > 1e-4 || Math.abs(s.y - 1) > 1e-4 || Math.abs(s.z - 1) > 1e-4) {
    throw new RangeError('the head bone is scaled; a hair item is written for an unscaled body');
  }
  return writeHairGlb(hair, {
    headBoneName: headBone.name || HEAD_BONE_NAME,
    headTranslation: [t.x, t.y, t.z], headRotation: [q.x, q.y, q.z, q.w],
    ...options,
  });
}
