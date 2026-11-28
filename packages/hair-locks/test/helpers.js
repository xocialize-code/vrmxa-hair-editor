// Shared mesh checks for the tests.
import assert from 'node:assert/strict';

const P = (m, i) => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];
const N = (m, i) => [m.normals[i * 3], m.normals[i * 3 + 1], m.normals[i * 3 + 2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

export const position = P;
export const normal = N;

/** Every face of the mesh as a list of vertex indices (quads then triangles). */
export function faces(mesh) {
  const out = [];
  for (let i = 0; i < mesh.quads.length; i += 4) out.push([...mesh.quads.subarray(i, i + 4)]);
  for (let i = 0; i < mesh.tris.length; i += 3) out.push([...mesh.tris.subarray(i, i + 3)]);
  return out;
}

/**
 * Checks that hold for every mesh this module makes. Returns counts for further assertions.
 * - all numbers finite; normals unit length
 * - no face has a repeated vertex or zero area (quads are checked as their two triangles)
 * - winding is consistent: an edge shared by two faces runs opposite ways in them, and no edge has more than two faces
 * - no face is flipped against the smooth normals of its own corners
 */
export function checkMesh(mesh, label = 'mesh', { allowFolds = false } = {}) {
  assert.ok(mesh.vertexCount > 0, `${label}: has vertices`);
  for (const arr of [mesh.positions, mesh.normals, mesh.uvs, mesh.along]) for (const v of arr) assert.ok(Number.isFinite(v), `${label}: finite`);
  for (let i = 0; i < mesh.vertexCount; i++) assert.ok(Math.abs(len(N(mesh, i)) - 1) < 1e-4, `${label}: unit normal at ${i}`);
  assert.equal(mesh.indices.length % 3, 0);
  assert.equal(mesh.indices.length / 3, mesh.quads.length / 4 * 2 + mesh.tris.length / 3, `${label}: triangulation covers every face`);

  const canon = mesh.canon;
  for (const f of faces(mesh)) {
    const ids = f.map((v) => canon[v]);
    assert.equal(new Set(ids).size, f.length, `${label}: face ${f} repeats a vertex`);
  }
  let minArea = Infinity, flipped = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
    const n = cross(sub(P(mesh, b), P(mesh, a)), sub(P(mesh, c), P(mesh, a)));
    const area = 0.5 * len(n);
    minArea = Math.min(minArea, area);
    assert.ok(area > 1e-14, `${label}: zero-area triangle ${a},${b},${c}`);
    for (const v of [a, b, c]) if (dot(n, N(mesh, v)) <= 0) flipped++;
  }
  // a surface drawn through itself folds, and no winding can face outward on both sides of a fold
  if (!allowFolds) assert.equal(flipped, 0, `${label}: faces flipped against their vertex normals`);

  // directed edges on welded vertex ids
  const edges = new Map();
  for (const f of faces(mesh)) {
    for (let k = 0; k < f.length; k++) {
      const a = canon[f[k]], b = canon[f[(k + 1) % f.length]];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const e = edges.get(key) || { fwd: 0, back: 0 };
      if (a < b) e.fwd++; else e.back++;
      edges.set(key, e);
    }
  }
  let boundary = 0;
  for (const [key, e] of edges) {
    assert.ok(e.fwd <= 1 && e.back <= 1, `${label}: edge ${key} is used ${e.fwd}+${e.back} times (inconsistent winding or more than two faces)`);
    if (e.fwd + e.back === 1) boundary++;
  }
  return { boundaryEdges: boundary, edges: edges.size, minArea, quads: mesh.quads.length / 4, tris: mesh.tris.length / 3 };
}

/** Signed volume of a sealed mesh (positive when faces point outward). */
export function signedVolume(mesh) {
  let v = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    v += dot(P(mesh, mesh.indices[i]), cross(P(mesh, mesh.indices[i + 1]), P(mesh, mesh.indices[i + 2]))) / 6;
  }
  return v;
}

/** UVs lie in [0, 1], and v never decreases from one loop to the next along any curve. */
export function checkUVs(mesh, label = 'mesh') {
  for (const v of mesh.uvs) assert.ok(v >= -1e-6 && v <= 1 + 1e-6, `${label}: uv ${v} outside 0..1`);
  for (const column of mesh.curveVerts) {
    for (let r = 1; r < column.length; r++) {
      assert.ok(mesh.uvs[column[r] * 2 + 1] > mesh.uvs[column[r - 1] * 2 + 1], `${label}: v must rise from loop ${r - 1} to ${r}`);
    }
    assert.equal(mesh.uvs[column[0] * 2 + 1], 0, `${label}: v is 0 at the root`);
    assert.ok(Math.abs(mesh.uvs[column[column.length - 1] * 2 + 1] - 1) < 1e-6, `${label}: v is 1 at the tip`);
  }
}
