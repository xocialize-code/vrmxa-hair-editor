import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { buildHair } from '../src/build.js';
import { writeHairGlb, encodePng, colorAtlas, HEAD_BONE_NAME } from '../src/glb.js';

const demo = () => JSON.parse(readFileSync(new URL('../demo/example.json', import.meta.url), 'utf8'));

function parseGlb(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(dv.getUint32(0, true), 0x46546c67, 'glTF magic');
  assert.equal(dv.getUint32(4, true), 2);
  assert.equal(dv.getUint32(8, true), bytes.length, 'declared length');
  const jsonLength = dv.getUint32(12, true);
  assert.equal(dv.getUint32(16, true), 0x4e4f534a);
  assert.equal(jsonLength % 4, 0);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  const binLength = dv.getUint32(20 + jsonLength, true);
  assert.equal(dv.getUint32(24 + jsonLength, true), 0x004e4942);
  assert.equal(28 + jsonLength + binLength, bytes.length);
  return { json, bin: bytes.subarray(28 + jsonLength) };
}
function read(json, bin, index) {
  const a = json.accessors[index], bv = json.bufferViews[a.bufferView];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
  const T = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array }[a.componentType];
  assert.equal(bv.byteOffset % 4, 0, 'aligned');
  return new T(bin.buffer.slice(bin.byteOffset + bv.byteOffset, bin.byteOffset + bv.byteOffset + a.count * n * T.BYTES_PER_ELEMENT));
}
const mul = (a, b) => { // column-major 4x4
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const trs = (t, q = [0, 0, 0, 1]) => {
  const [x, y, z, w] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, t[0], t[1], t[2], 1];
};

const HEAD = { headTranslation: [0, 1.3716, -0.0247], headRotation: [0.0054042625669787625, 0, 0, 0.9999853969] };

test('glb: the file has the shape of a HairDeck hair item', () => {
  const hair = buildHair(demo());
  const { json } = parseGlb(writeHairGlb(hair, HEAD));
  assert.equal(json.asset.version, '2.0');
  assert.deepEqual(json.extensionsUsed, ['VRMC_materials_mtoon', 'VRMC_springBone']);
  assert.equal(json.nodes[0].name, HEAD_BONE_NAME, 'node 0 is the head bone, named as the body names it');
  assert.deepEqual(json.nodes[0].translation, HEAD.headTranslation);
  const meshNode = json.nodes.length - 1;
  assert.deepEqual(json.scenes[0].nodes, [0, meshNode]);
  assert.deepEqual([json.nodes[meshNode].mesh, json.nodes[meshNode].skin], [0, 0]);
  assert.equal(json.meshes.length, 1);
  assert.equal(json.meshes[0].primitives.length, 1);
  assert.deepEqual(Object.keys(json.meshes[0].primitives[0].attributes).sort(), ['JOINTS_0', 'NORMAL', 'POSITION', 'TEXCOORD_0', 'WEIGHTS_0']);
  assert.equal(json.skins.length, 1);
  assert.equal(json.skins[0].joints.length, hair.rig.joints.length);
  assert.equal(json.skins[0].skeleton, 0);
  const material = json.materials[0];
  assert.equal(material.doubleSided, true);
  assert.equal(material.extensions.VRMC_materials_mtoon.specVersion, '1.0');
  assert.equal(material.pbrMetallicRoughness.baseColorTexture.index, 0);
  assert.equal(json.images[0].mimeType, 'image/png');
  const sb = json.extensions.VRMC_springBone;
  assert.equal(sb.specVersion, '1.0');
  assert.equal(sb.springs.length, hair.rig.springs.length);
  assert.equal(sb.colliders, undefined);
});

test('glb: springs are chains of nodes under the head; the tail has no settings', () => {
  const hair = buildHair(demo());
  const { json } = parseGlb(writeHairGlb(hair, HEAD));
  const parent = new Map();
  json.nodes.forEach((n, i) => (n.children || []).forEach((c) => parent.set(c, i)));
  const used = new Set();
  for (const s of json.extensions.VRMC_springBone.springs) {
    assert.ok(s.joints.length >= 2);
    s.joints.forEach((j, k) => {
      assert.ok(!used.has(j.node), 'a node is a joint of one spring only');
      used.add(j.node);
      assert.equal(parent.get(j.node), k === 0 ? 0 : s.joints[k - 1].node);
      if (k < s.joints.length - 1) {
        assert.deepEqual(Object.keys(j).sort(), ['dragForce', 'gravityDir', 'gravityPower', 'hitRadius', 'node', 'stiffness']);
        assert.ok(j.hitRadius > 0 && j.stiffness >= 0 && j.dragForce >= 0 && j.dragForce <= 1);
      } else assert.deepEqual(Object.keys(j), ['node']);
    });
  }
  for (const [i, n] of json.nodes.entries()) if (i > 0 && n.mesh === undefined) assert.equal(n.rotation, undefined, 'chain joints carry no rotation');
});

test('glb: skin data is sound: weights sum to 1, joints exist, bind matrices invert the joints', () => {
  const hair = buildHair(demo());
  const { json, bin } = parseGlb(writeHairGlb(hair, HEAD));
  const prim = json.meshes[0].primitives[0];
  const pos = read(json, bin, prim.attributes.POSITION), J = read(json, bin, prim.attributes.JOINTS_0), W = read(json, bin, prim.attributes.WEIGHTS_0);
  const uv = read(json, bin, prim.attributes.TEXCOORD_0), nrm = read(json, bin, prim.attributes.NORMAL), idx = read(json, bin, prim.indices);
  const V = json.accessors[prim.attributes.POSITION].count;
  assert.equal(V, hair.stats.vertices);
  assert.equal(idx.length, hair.stats.triangles * 3);
  for (const i of idx) assert.ok(i < V);
  for (let i = 0; i < V; i++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) { sum += W[i * 4 + k]; assert.ok(J[i * 4 + k] < json.skins[0].joints.length); if (W[i * 4 + k] === 0) assert.equal(J[i * 4 + k], 0); }
    assert.ok(Math.abs(sum - 1) < 1e-6, `weights of vertex ${i}`);
    assert.ok(Math.abs(Math.hypot(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]) - 1) < 1e-4);
    assert.ok(uv[i * 2] >= 0 && uv[i * 2] <= 1 && uv[i * 2 + 1] >= 0 && uv[i * 2 + 1] <= 1);
  }
  // declared bounds match the data
  const a = json.accessors[prim.attributes.POSITION];
  for (let c = 0; c < 3; c++) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < V; i++) { lo = Math.min(lo, pos[i * 3 + c]); hi = Math.max(hi, pos[i * 3 + c]); }
    assert.equal(a.min[c], lo); assert.equal(a.max[c], hi);
  }
  // world matrix of every joint times its inverse bind matrix is the identity
  const parent = new Map();
  json.nodes.forEach((n, i) => (n.children || []).forEach((c) => parent.set(c, i)));
  const world = (i) => { const n = json.nodes[i]; const local = trs(n.translation || [0, 0, 0], n.rotation); return parent.has(i) ? mul(world(parent.get(i)), local) : local; };
  const ibm = read(json, bin, json.skins[0].inverseBindMatrices);
  json.skins[0].joints.forEach((node, k) => {
    const m = mul(world(node), [...ibm.subarray(k * 16, k * 16 + 16)]);
    for (let e = 0; e < 16; e++) assert.ok(Math.abs(m[e] - (e % 5 === 0 ? 1 : 0)) < 1e-5, `joint ${k} element ${e}: ${m[e]}`);
  });
});

test('glb: the hair is written in the body\'s coordinates', () => {
  const hair = buildHair(demo());
  const plain = parseGlb(writeHairGlb(hair));
  const moved = parseGlb(writeHairGlb(hair, { headTranslation: [0.1, 1.4, -0.02], headRotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], headBoneName: 'Head' }));
  assert.equal(moved.json.nodes[0].name, 'Head');
  const p0 = read(plain.json, plain.bin, 0), p1 = read(moved.json, moved.bin, 0);
  // a quarter turn about Y takes (x, y, z) to (z, y, -x)
  for (let i = 0; i < p0.length; i += 3) {
    assert.ok(Math.abs(p1[i] - (p0[i + 2] + 0.1)) < 1e-5);
    assert.ok(Math.abs(p1[i + 1] - (p0[i + 1] + 1.4)) < 1e-5);
    assert.ok(Math.abs(p1[i + 2] - (-p0[i] - 0.02)) < 1e-5);
  }
  // in head space, positions are the built mesh itself
  const first = hair.groups[0].mesh.positions;
  for (let i = 0; i < first.length; i++) assert.equal(p0[i], first[i]);
});

test('glb: hair with no chains has no spring extension; empty hair is refused', () => {
  const doc = demo();
  for (const g of doc.groups) for (const piece of [...(g.locks || []), ...(g.strokes || [])]) piece.settings = { ...(piece.settings || {}), spring: { joints: 0 } };
  const hair = buildHair(doc);
  assert.equal(hair.rig.joints.length, 1);
  const { json } = parseGlb(writeHairGlb(hair));
  assert.deepEqual(json.extensionsUsed, ['VRMC_materials_mtoon']);
  assert.equal(json.extensions, undefined);
  assert.equal(json.skins[0].joints.length, 1, 'everything is bound to the head');
  assert.throws(() => writeHairGlb(buildHair({ format: 'vrmxa-hair-locks', version: 1, groups: [] })), RangeError);
});

test('png: the colour texture is a valid PNG with the group colours, root at the top', () => {
  const groups = [{ color: { root: [1, 0, 0], tip: [0, 0, 1] } }, { color: { root: [0, 1, 0] } }];
  const atlas = colorAtlas(groups, { band: 4, height: 8 });
  assert.equal(atlas.width, 8);
  const png = encodePng(atlas.width, atlas.height, atlas.rgba);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  // walk the chunks, check each CRC, and inflate the pixel data with zlib
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const types = [];
  let idat = null;
  for (let o = 8; o < png.length;) {
    const len = dv.getUint32(o), type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    assert.equal(dv.getUint32(o + 8 + len), crc(png.subarray(o + 4, o + 8 + len)), `${type} CRC`);
    if (type === 'IHDR') assert.deepEqual([dv.getUint32(o + 8), dv.getUint32(o + 12), png[o + 16], png[o + 17]], [8, 8, 8, 6]);
    if (type === 'IDAT') idat = png.subarray(o + 8, o + 8 + len);
    types.push(type);
    o += 12 + len;
  }
  assert.deepEqual(types, ['IHDR', 'IDAT', 'IEND']);
  const raw = inflateSync(idat);
  assert.equal(raw.length, (8 * 4 + 1) * 8);
  const pixel = (x, y) => [...raw.subarray(y * 33 + 1 + x * 4, y * 33 + 5 + x * 4)];
  assert.deepEqual(pixel(0, 0), [255, 0, 0, 255], 'group 1 root colour at the top');
  assert.deepEqual(pixel(3, 7), [0, 0, 255, 255], 'group 1 tip colour at the bottom');
  assert.deepEqual(pixel(4, 0), [0, 255, 0, 255]);
  assert.deepEqual(pixel(7, 7), [0, 255, 0, 255], 'no tip colour: the root colour all the way');
  // the UV mapping keeps each group inside its band, half a texel from the edges
  assert.deepEqual(atlas.uv(0, 0, 0), [0.5 / 8, 0.5 / 8]);
  assert.deepEqual(atlas.uv(1, 1, 1), [7.5 / 8, 7.5 / 8]);
});

test('png: a texture larger than one deflate block still decodes', () => {
  const w = 256, h = 128, rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 7) & 255;
  const png = encodePng(w, h, rgba);
  const dv = new DataView(png.buffer);
  const len = dv.getUint32(33);
  const raw = inflateSync(png.subarray(41, 41 + len));
  assert.equal(raw.length, (w * 4 + 1) * h);
  assert.equal(raw[1], rgba[0]);
  assert.equal(raw[raw.length - 1], rgba[rgba.length - 1]);
});
