// Read what a hair item needs from a body .vrm: the head bone's name and its rest transform in the
// body's coordinates. Reads the JSON chunk only.

import { readFileSync } from 'node:fs';

export function readGlbJson(path) {
  const b = readFileSync(path);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(`${path} is not a GLB / VRM file`);
  const length = b.readUInt32LE(12);
  return JSON.parse(b.subarray(20, 20 + length).toString('utf8'));
}

const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qrot = (q, v) => {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
};

/** -> { headBoneName, headTranslation, headRotation } for a VRM 1.0 body. */
export function headOf(path) {
  const json = readGlbJson(path);
  const head = json.extensions?.VRMC_vrm?.humanoid?.humanBones?.head?.node;
  if (head === undefined) throw new Error(`${path} has no VRM 1.0 head bone`);
  const parent = new Map();
  json.nodes.forEach((n, i) => (n.children || []).forEach((c) => parent.set(c, i)));
  const world = (i) => {
    const n = json.nodes[i];
    if (n.matrix || (n.scale && n.scale.some((s) => Math.abs(s - 1) > 1e-6))) throw new Error(`node ${i} is scaled or uses a matrix; not handled`);
    const t = n.translation || [0, 0, 0], r = n.rotation || [0, 0, 0, 1];
    if (!parent.has(i)) return { t, r };
    const p = world(parent.get(i));
    const pt = qrot(p.r, t);
    return { t: [p.t[0] + pt[0], p.t[1] + pt[1], p.t[2] + pt[2]], r: qmul(p.r, r) };
  };
  const w = world(head);
  return { headBoneName: json.nodes[head].name, headTranslation: w.t, headRotation: w.r };
}
