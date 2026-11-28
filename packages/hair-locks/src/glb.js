// Write finished hair as a GLB hair item. No three.js, no other dependency.
//
// The file has the shape of the HairDeck plugin's hair item, so the step that merges a hair item
// into an avatar takes either:
//   - node 0 is the head bone, named as the body names it, carrying the body's head transform;
//   - the chain joints hang under it; one skin lists the head and every chain joint;
//   - one skinned mesh in the body's coordinates, one MToon material, one small colour texture;
//   - VRMC_springBone holds one spring per chain; the last joint of each is its tail.
// The file is plain glTF 2.0 with two VRM extensions; it is an item, not an avatar.

export const HEAD_BONE_NAME = 'J_Bip_C_Head';

/** The colour ramp of a group that names no colour (sRGB, 0 to 1). */
export const DEFAULT_COLOR = Object.freeze({ root: [0.3, 0.22, 0.2], tip: [0.46, 0.35, 0.31] });

// ---- a minimal PNG encoder (no compression: the texture is a few hundred pixels) ---------------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function adler32(bytes) {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length; i++) { a = (a + bytes[i]) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}

/** RGBA pixels (top row first) to PNG bytes. */
export function encodePng(width, height, rgba) {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const z = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  const zv = new DataView(z.buffer);
  z[0] = 0x78; z[1] = 0x01;
  let o = 2;
  for (let b = 0; b < blocks; b++) {
    const chunk = raw.subarray(b * 65535, Math.min(raw.length, (b + 1) * 65535));
    z[o] = b === blocks - 1 ? 1 : 0;
    zv.setUint16(o + 1, chunk.length, true);
    zv.setUint16(o + 3, ~chunk.length & 0xffff, true);
    z.set(chunk, o + 5);
    o += 5 + chunk.length;
  }
  zv.setUint32(o, adler32(raw));
  const chunkOf = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width); iv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6; // 8 bits, RGBA
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunkOf('IHDR', ihdr), chunkOf('IDAT', z), chunkOf('IEND', new Uint8Array(0))];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { png.set(p, at); at += p.length; }
  return png;
}

/**
 * The colour texture: one vertical band per group, root colour at the top, tip colour at the
 * bottom. Colours are sRGB values 0..1, as a colour picker shows them.
 * `uv(groupIndex, u, v)` maps a piece's own UV into its band, half a texel in from the edges.
 */
export function colorAtlas(groups, { band = 8, height = 64 } = {}) {
  const count = Math.max(1, groups.length);
  const width = count * band;
  const rgba = new Uint8Array(width * height * 4);
  for (let g = 0; g < count; g++) {
    const color = groups[g]?.color || DEFAULT_COLOR;
    const root = color.root, tip = color.tip || color.root;
    for (let y = 0; y < height; y++) {
      const t = y / (height - 1);
      const px = [0, 1, 2].map((c) => Math.round(255 * Math.min(1, Math.max(0, root[c] + (tip[c] - root[c]) * t))));
      for (let x = g * band; x < (g + 1) * band; x++) rgba.set([px[0], px[1], px[2], 255], (y * width + x) * 4);
    }
  }
  const uv = (g, u, v) => [(g + (0.5 + u * (band - 1)) / band) / count, (0.5 + v * (height - 1)) / height];
  return { width, height, rgba, uv };
}

// ---- GLB -----------------------------------------------------------------------------------------

function rotationMatrix([x, y, z, w]) {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

/**
 * @param {{groups: object[], rig: {joints: object[], springs: object[]}}} hair  the result of a build
 * @param {{headBoneName?: string, headTranslation?: number[], headRotation?: number[], name?: string,
 *          shadeColor?: number[], generator?: string}} [options]
 *   headTranslation / headRotation: where the body's head bone is in the body's coordinates at rest
 *   (translation in metres, rotation as a quaternion x, y, z, w). The hair is written in those coordinates.
 * @returns {Uint8Array} the .glb file
 */
export function writeHairGlb(hair, options = {}) {
  const {
    headBoneName = HEAD_BONE_NAME, headTranslation = [0, 0, 0], headRotation = [0, 0, 0, 1],
    name = 'Hair_locks', shadeColor = [0.68, 0.64, 0.72], generator = 'vrmxa-hair-locks',
  } = options;
  const groups = hair.groups.filter((g) => g.mesh.vertexCount > 0);
  const V = groups.reduce((n, g) => n + g.mesh.vertexCount, 0);
  const I = groups.reduce((n, g) => n + g.mesh.indices.length, 0);
  if (!V || !I) throw new RangeError('there is no hair to write');

  const Rm = rotationMatrix(headRotation), t = headTranslation;
  const rotate = (p) => [0, 1, 2].map((r) => Rm[r][0] * p[0] + Rm[r][1] * p[1] + Rm[r][2] * p[2]);

  // ---- one mesh in the body's coordinates -----------------------------------------------------
  const atlas = colorAtlas(groups);
  const positions = new Float32Array(V * 3), normals = new Float32Array(V * 3), uvs = new Float32Array(V * 2);
  const jointIdx = new Uint16Array(V * 4), weights = new Float32Array(V * 4), indices = new Uint32Array(I);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let v0 = 0, i0 = 0;
  groups.forEach((g, gi) => {
    const m = g.mesh;
    for (let i = 0; i < m.vertexCount; i++) {
      const p = rotate([m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]);
      const n = rotate([m.normals[i * 3], m.normals[i * 3 + 1], m.normals[i * 3 + 2]]);
      for (let c = 0; c < 3; c++) {
        const value = Math.fround(p[c] + t[c]);
        positions[(v0 + i) * 3 + c] = value;
        normals[(v0 + i) * 3 + c] = n[c];
        if (value < min[c]) min[c] = value;
        if (value > max[c]) max[c] = value;
      }
      uvs.set(atlas.uv(gi, m.uvs[i * 2], m.uvs[i * 2 + 1]), (v0 + i) * 2);
    }
    jointIdx.set(m.skinIndex, v0 * 4);
    weights.set(m.skinWeight, v0 * 4);
    for (let k = 0; k < m.indices.length; k++) indices[i0 + k] = m.indices[k] + v0;
    v0 += m.vertexCount; i0 += m.indices.length;
  });

  // ---- nodes: the head, the chains, the mesh ---------------------------------------------------
  const joints = hair.rig.joints;
  const nodes = joints.map((j, k) => {
    if (k === 0) return { name: headBoneName, translation: [...t], rotation: [...headRotation] };
    const parent = joints[j.parent].position;
    return { name: j.name, translation: [j.position[0] - parent[0], j.position[1] - parent[1], j.position[2] - parent[2]] };
  });
  joints.forEach((j, k) => { if (k > 0) (nodes[j.parent].children ||= []).push(k); });
  const meshNode = nodes.length;
  nodes.push({ name, mesh: 0, skin: 0 });

  // inverse bind matrices: joint world = head rotation, at (R p + t); column-major
  const ibm = new Float32Array(joints.length * 16);
  const Rt = [0, 1, 2].map((r) => Rm[0][r] * t[0] + Rm[1][r] * t[1] + Rm[2][r] * t[2]); // R^T t
  joints.forEach((j, k) => {
    const o = k * 16;
    for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) ibm[o + col * 4 + row] = Rm[col][row];
    for (let row = 0; row < 3; row++) ibm[o + 12 + row] = -(j.position[row] + Rt[row]);
    ibm[o + 15] = 1;
  });

  // ---- binary buffer ---------------------------------------------------------------------------
  const png = encodePng(atlas.width, atlas.height, atlas.rgba);
  const chunks = [], bufferViews = [];
  let length = 0;
  const view = (typed, target) => {
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    const pad = (4 - (length % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...(target ? { target } : {}) });
    chunks.push(bytes);
    length += bytes.length;
    return bufferViews.length - 1;
  };
  const accessors = [
    { bufferView: view(positions, 34962), componentType: 5126, count: V, type: 'VEC3', min, max },
    { bufferView: view(normals, 34962), componentType: 5126, count: V, type: 'VEC3' },
    { bufferView: view(uvs, 34962), componentType: 5126, count: V, type: 'VEC2' },
    { bufferView: view(jointIdx, 34962), componentType: 5123, count: V, type: 'VEC4' },
    { bufferView: view(weights, 34962), componentType: 5126, count: V, type: 'VEC4' },
    { bufferView: view(indices, 34963), componentType: 5125, count: I, type: 'SCALAR' },
    { bufferView: view(ibm), componentType: 5126, count: joints.length, type: 'MAT4' },
  ];
  const imageView = view(png);
  const bin = new Uint8Array(length + ((4 - (length % 4)) % 4));
  let at = 0;
  for (const c of chunks) { bin.set(c, at); at += c.length; }

  // ---- JSON ------------------------------------------------------------------------------------
  const extensionsUsed = ['VRMC_materials_mtoon'];
  const json = {
    asset: { generator, version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, meshNode] }],
    nodes,
    skins: [{ name, skeleton: 0, joints: joints.map((_, k) => k), inverseBindMatrices: 6 }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, JOINTS_0: 3, WEIGHTS_0: 4 }, indices: 5, material: 0, mode: 4 }] }],
    materials: [{
      name: `${name}_MToon`,
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 },
      extensions: { VRMC_materials_mtoon: { specVersion: '1.0', shadeColorFactor: [...shadeColor], shadeMultiplyTexture: { index: 0 } } },
    }],
    textures: [{ sampler: 0, source: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 }],
    images: [{ name: `${name}_colors`, mimeType: 'image/png', bufferView: imageView }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
    extensionsUsed,
  };
  if (hair.rig.springs.length) {
    extensionsUsed.push('VRMC_springBone');
    json.extensions = {
      VRMC_springBone: {
        specVersion: '1.0',
        springs: hair.rig.springs.map((s) => ({
          name: s.name,
          joints: s.joints.map((j) => ('stiffness' in j
            ? { node: j.joint, hitRadius: j.hitRadius, stiffness: j.stiffness, gravityPower: j.gravityPower, gravityDir: [...j.gravityDir], dragForce: j.dragForce }
            : { node: j.joint })),
        })),
      },
    };
  }

  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = text.length + ((4 - (text.length % 4)) % 4);
  const total = 12 + 8 + jsonLength + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLength, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.length, 20 + jsonLength);
  dv.setUint32(20 + jsonLength, bin.length, true); dv.setUint32(24 + jsonLength, 0x004e4942, true);
  out.set(bin, 28 + jsonLength);
  return out;
}
