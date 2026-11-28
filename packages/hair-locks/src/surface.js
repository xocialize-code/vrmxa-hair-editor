// Cross-sections in, finished surface out.
//
// Both kinds of hair end up here. A piece is described as a stack of cross-sections ("rows"), each
// with one point per curve, and walls between neighbouring curves. This file:
//   - bows each wall outward as a circular arc,
//   - decides how many columns each wall has at each row, merging columns towards a narrowing tip
//     with an all-quad pattern (three columns become one across a band of four quads),
//   - lays down vertices with UVs (u across the piece, v from root to tip),
//   - closes the ends of a tube with caps,
//   - turns coinciding vertices into triangles instead of leaving degenerate quads,
//   - makes the winding face outward everywhere, and computes smooth normals.
//
// The output is plain typed arrays: quads and triangles as authored, plus a full triangulation.

import { add, sub, scale, madd, dot, cross, length, distance, lerp, unit } from './math/vec.js';

/** Vertices of one row closer than this are one vertex (metres). */
const WELD = 1e-6;
/** A face smaller than this is dropped (square metres): a tenth of a millimetre by a micron. */
const MIN_AREA = 1e-13;

/** A point on the circular arc from a to b that bows by `sagitta` along the unit vector `out`. w runs 0..1. */
export function arcPoint(a, b, out, sagitta, w) {
  const chord = distance(a, b);
  const s = Math.abs(sagitta);
  if (chord < 1e-12 || s < chord * 1e-6 || !out) return lerp(a, b, w);
  const half = chord / 2;
  const radius = (half * half + s * s) / (2 * s);
  const halfAngle = 2 * Math.atan(s / half);
  const phi = (2 * w - 1) * halfAngle;
  const along = scale(sub(b, a), 1 / chord);
  const dir = sagitta > 0 ? out : scale(out, -1);
  const centre = madd(lerp(a, b, 0.5), dir, -(radius - s));
  return add(centre, add(scale(along, radius * Math.sin(phi)), scale(dir, radius * Math.cos(phi))));
}

/** Length of that arc. */
export function arcLength(chord, sagitta) {
  const s = Math.abs(sagitta);
  if (chord < 1e-12 || s < chord * 1e-6) return chord;
  const half = chord / 2;
  return 2 * ((half * half + s * s) / (2 * s)) * 2 * Math.atan(s / half);
}

class Builder {
  constructor() {
    this.pos = []; this.uv = []; this.along = []; this.ref = [];
    this.parent = []; this.quads = []; this.tris = [];
  }
  vertex(p, u, v, along, ref) {
    const i = this.pos.length;
    this.pos.push(p); this.uv.push([u, v]); this.along.push(along); this.ref.push(ref); this.parent.push(i);
    return i;
  }
  find(i) {
    while (this.parent[i] !== i) { this.parent[i] = this.parent[this.parent[i]]; i = this.parent[i]; }
    return i;
  }
  weld(a, b) {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
  quad(a, b, c, d) { this.quads.push([a, b, c, d]); }
  /** A new vertex halfway between vertex k and the point a share t of the way from vertex i to vertex j. */
  between(i, j, t, k) {
    const mix = (a, b, c) => 0.5 * c + 0.5 * (a + (b - a) * t);
    const p = [0, 1, 2].map((c) => mix(this.pos[i][c], this.pos[j][c], this.pos[k][c]));
    const ref = [0, 1, 2].map((c) => mix(this.ref[i][c], this.ref[j][c], this.ref[k][c]));
    return this.vertex(p, mix(this.uv[i][0], this.uv[j][0], this.uv[k][0]), mix(this.uv[i][1], this.uv[j][1], this.uv[k][1]),
      mix(this.along[i], this.along[j], this.along[k]), ref);
  }
}

const triNormal = (p, a, b, c) => cross(sub(p[b], p[a]), sub(p[c], p[a]));

/**
 * @param {{
 *   rows: {points: number[][], center: number[], tangent: number[], normal: number[], along: number}[],
 *   closed: boolean,
 *   walls: {columns: number, bulge: number}[],
 *   merge?: boolean, rootEnd?: 'open'|'cap', tipEnd?: 'open'|'cap'
 * }} spec  rows run root to tip; `normal` is the frame normal of the row (the outward face of a sheet)
 */
export function meshSections(spec) {
  const { rows, closed } = spec;
  const R = rows.length - 1;
  const m = rows[0].points.length;
  const W = closed ? m : m - 1;
  const walls = Array.from({ length: W }, (_, w) => ({ columns: 1, bulge: 0, ...(spec.walls?.[w] || {}) }));
  const lens = closed && m === 2;
  const minColumns = lens ? 2 : 1; // two curves only enclose something if each wall has an inner vertex
  const total = rows[R].along || 1;
  const next = (i) => (i + 1) % m;

  // ---- which way is outward -------------------------------------------------------------------
  // One sign for the whole piece, from all rows together, so a wall cannot flip side near a tip.
  let turn = 0;
  for (const row of rows) {
    if (closed && !lens) {
      for (let i = 0; i < m; i++) turn += dot(cross(sub(row.points[i], row.center), sub(row.points[next(i)], row.center)), row.tangent);
    } else {
      const lastWall = lens ? 1 : W;
      for (let i = 0; i < lastWall; i++) turn += dot(cross(sub(row.points[i + 1], row.points[i]), row.tangent), row.normal);
    }
  }
  const side = turn < 0 ? -1 : 1;
  const outDir = Array.from({ length: W }, () => new Array(R + 1).fill(null));
  for (let w = 0; w < W; w++) {
    for (let r = 0; r <= R; r++) {
      const row = rows[r];
      const d = unit(cross(sub(row.points[next(w)], row.points[w]), row.tangent), 1e-9);
      outDir[w][r] = d ? scale(d, side) : (r > 0 ? outDir[w][r - 1] : null);
    }
    for (let r = R - 1; r >= 0; r--) if (!outDir[w][r]) outDir[w][r] = outDir[w][r + 1];
  }

  // ---- wall widths, column counts, u coordinates ----------------------------------------------
  const width = Array.from({ length: W }, (_, w) => rows.map((row) => {
    const chord = distance(row.points[w], row.points[next(w)]);
    return arcLength(chord, walls[w].bulge * chord);
  }));
  const columns = width.map((ws, w) => {
    const base = Math.max(minColumns, Math.round(walls[w].columns));
    let peak = 0;
    for (let r = 1; r <= R; r++) if (ws[r] > ws[peak]) peak = r;
    const out = new Array(R + 1);
    let c = base;
    for (let r = 0; r <= R; r++) {
      // past the widest row, drop two columns once the wall has room for one and a half fewer
      if (spec.merge !== false && r > peak && c - 2 >= minColumns && ws[peak] > 0 && (base * ws[r]) / ws[peak] <= c - 1.5) c -= 2;
      out[r] = c;
    }
    return out;
  });
  const mean = width.map((ws) => ws.reduce((a, b) => a + b, 0) / ws.length);
  const meanSum = mean.reduce((a, b) => a + b, 0);
  const U = [0];
  for (let w = 0; w < W; w++) U.push(U[w] + (meanSum > 0 ? mean[w] / meanSum : 1 / W));
  U[W] = 1;

  // ---- vertices -------------------------------------------------------------------------------
  const B = new Builder();
  const rowVerts = [];   // per row: every vertex across, in order
  const wallStart = [];  // per row: index into rowVerts[r] where each wall begins
  const curveVerts = Array.from({ length: m }, () => new Array(R + 1));
  for (let r = 0; r <= R; r++) {
    const row = rows[r];
    const v = row.along / total;
    const refOf = (p) => {
      if (!closed) return row.normal;
      const d = sub(p, row.center);
      return length(d) > 1e-9 ? d : row.normal;
    };
    const verts = [], starts = [];
    for (let w = 0; w < W; w++) {
      starts.push(verts.length);
      const a = row.points[w], b = row.points[next(w)];
      const c = columns[w][r];
      const sag = walls[w].bulge * distance(a, b);
      for (let k = 0; k < c; k++) {
        const p = k === 0 ? a : arcPoint(a, b, outDir[w][r], sag, k / c);
        const idx = B.vertex(p, U[w] + (U[w + 1] - U[w]) * (k / c), v, row.along, refOf(p));
        if (k === 0) curveVerts[w][r] = idx;
        verts.push(idx);
      }
    }
    // the far edge of a sheet, or the seam of a tube (same place as the first vertex, u = 1)
    const endPoint = closed ? row.points[0] : row.points[m - 1];
    const end = B.vertex(endPoint, 1, v, row.along, refOf(endPoint));
    if (closed) B.weld(verts[0], end); else curveVerts[m - 1][r] = end;
    verts.push(end);
    for (let k = 1; k < verts.length; k++) if (distance(B.pos[verts[k]], B.pos[verts[k - 1]]) < WELD) B.weld(verts[k], verts[k - 1]);
    rowVerts.push(verts);
    wallStart.push(starts);
  }

  // ---- bands of quads between rows ------------------------------------------------------------
  for (let r = 0; r < R; r++) {
    for (let w = 0; w < W; w++) {
      const c0 = columns[w][r], c1 = columns[w][r + 1];
      const b = rowVerts[r].slice(wallStart[r][w], wallStart[r][w] + c0 + 1);
      const t = rowVerts[r + 1].slice(wallStart[r + 1][w], wallStart[r + 1][w] + c1 + 1);
      if (c0 === c1) {
        for (let k = 0; k < c0; k++) B.quad(b[k], b[k + 1], t[k + 1], t[k]);
        continue;
      }
      // c1 === c0 - 2: the middle three columns become one
      const j = Math.floor((c0 - 3) / 2);
      for (let k = 0; k < j; k++) B.quad(b[k], b[k + 1], t[k + 1], t[k]);
      const g = B.between(t[j], t[j + 1], 1 / 3, b[j + 1]);
      const h = B.between(t[j], t[j + 1], 2 / 3, b[j + 2]);
      B.quad(b[j], b[j + 1], g, t[j]);
      B.quad(b[j + 1], b[j + 2], h, g);
      B.quad(b[j + 2], b[j + 3], t[j + 1], h);
      B.quad(g, h, t[j + 1], t[j]);
      for (let k = j + 3; k < c0; k++) B.quad(b[k], b[k + 1], t[k - 1], t[k - 2]);
    }
  }

  // ---- caps -----------------------------------------------------------------------------------
  const cap = (r, atTip) => {
    const ring = rowVerts[r].slice(0, -1); // without the seam copy
    const n = ring.length;
    let centre = [0, 0, 0];
    for (const i of ring) centre = add(centre, B.pos[i]);
    centre = scale(centre, 1 / n);
    if (Math.max(...ring.map((i) => distance(B.pos[i], centre))) < WELD * 4) return; // the end is a point already
    const row = rows[r];
    const hub = B.vertex(centre, 0.5, row.along / total, row.along, scale(row.tangent, atTip ? 1 : -1));
    // pairs of rim edges and the hub make kite-shaped quads; an odd rim leaves one triangle
    for (let k = 0; k + 2 <= n; k += 2) {
      const a = ring[k], bb = ring[k + 1], c = ring[(k + 2) % n];
      if (atTip) B.quad(hub, a, bb, c); else B.quad(hub, c, bb, a);
    }
    if (n % 2 === 1) {
      if (atTip) B.tris.push([hub, ring[n - 1], ring[0]]); else B.tris.push([hub, ring[0], ring[n - 1]]);
    }
  };
  if (closed && spec.rootEnd === 'cap') cap(0, false);
  if (closed && spec.tipEnd === 'cap') cap(R, true);

  return finish(B, {
    rows: R + 1, closed, curveVerts,
    spine: { points: rows.map((r) => r.center), along: rows.map((r) => r.along), tangents: rows.map((r) => r.tangent), length: rows[R].along },
    radius: rows.reduce((s, row) => s + Math.max(...row.points.map((p) => distance(p, row.center))), 0) / rows.length,
  });
}

function finish(B, extra) {
  const V = B.pos.length;
  const canon = new Uint32Array(V);
  for (let i = 0; i < V; i++) canon[i] = B.find(i);
  const p = B.pos;

  // ---- faces without repeated vertices --------------------------------------------------------
  const quads = [], tris = [];
  const area3 = (a, b, c) => 0.5 * length(triNormal(p, a, b, c));
  const addTri = (f) => {
    if (canon[f[0]] === canon[f[1]] || canon[f[1]] === canon[f[2]] || canon[f[2]] === canon[f[0]]) return;
    if (area3(f[0], f[1], f[2]) < MIN_AREA) return;
    tris.push(f);
  };
  for (const q of B.quads) {
    const kept = q.filter((v, k) => canon[v] !== canon[q[(k + 3) % 4]]);
    if (kept.length < 3) continue;
    if (kept.length === 3) { addTri(kept); continue; }
    if (canon[q[0]] === canon[q[2]] || canon[q[1]] === canon[q[3]]) continue; // folded onto itself
    if (area3(q[0], q[1], q[2]) + area3(q[0], q[2], q[3]) < MIN_AREA) continue;
    quads.push(q);
  }
  for (const t of B.tris) addTri(t);

  // ---- triangulate: split each quad along the diagonal that folds it least ----------------------
  const indices = [];
  for (const [a, b, c, d] of quads) {
    const flat = (n1, n2) => {
      const l = length(n1) * length(n2);
      return l > 0 ? dot(n1, n2) / l : -1;
    };
    const ac = flat(triNormal(p, a, b, c), triNormal(p, a, c, d));
    const bd = flat(triNormal(p, a, b, d), triNormal(p, b, c, d));
    const useAc = Math.abs(ac - bd) > 1e-9 ? ac > bd : distance(p[a], p[c]) <= distance(p[b], p[d]);
    if (useAc) indices.push(a, b, c, a, c, d); else indices.push(a, b, d, b, c, d);
  }
  for (const t of tris) indices.push(t[0], t[1], t[2]);

  // ---- winding: outward ------------------------------------------------------------------------
  // A sealed surface is judged by its signed volume. An open one is judged against the outward
  // reference stored with each vertex (the frame normal of a sheet, or away from the spine).
  const edges = new Map();
  const edge = (a, b) => {
    const x = canon[a], y = canon[b];
    const key = x < y ? x * V + y : y * V + x;
    edges.set(key, (edges.get(key) || 0) + 1);
  };
  for (const [a, b, c, d] of quads) { edge(a, b); edge(b, c); edge(c, d); edge(d, a); }
  for (const [a, b, c] of tris) { edge(a, b); edge(b, c); edge(c, a); }
  let sealed = edges.size > 0;
  for (const n of edges.values()) if (n !== 2) { sealed = false; break; }
  let vote = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    if (sealed) vote += dot(p[a], cross(p[b], p[c]));
    else vote += dot(triNormal(p, a, b, c), add(add(B.ref[a], B.ref[b]), B.ref[c]));
  }
  if (vote < 0) {
    for (const q of quads) { const t = q[1]; q[1] = q[3]; q[3] = t; }
    for (const t of tris) { const s = t[1]; t[1] = t[2]; t[2] = s; }
    for (let i = 0; i < indices.length; i += 3) { const s = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = s; }
  }

  // ---- smooth normals, shared across welded vertices -------------------------------------------
  // Each face counts by the angle it takes up at the vertex, not by its size, so the normal on a
  // sharp edge sits midway between its two sides however wide each side is.
  const sum = new Float64Array(V * 3);
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    const n = unit(triNormal(p, tri[0], tri[1], tri[2]));
    if (!n) continue;
    for (let k = 0; k < 3; k++) {
      const here = p[tri[k]], e1 = sub(p[tri[(k + 1) % 3]], here), e2 = sub(p[tri[(k + 2) % 3]], here);
      const angle = Math.atan2(length(cross(e1, e2)), dot(e1, e2));
      const v = canon[tri[k]];
      sum[v * 3] += n[0] * angle; sum[v * 3 + 1] += n[1] * angle; sum[v * 3 + 2] += n[2] * angle;
    }
  }
  const positions = new Float32Array(V * 3), normals = new Float32Array(V * 3), uvs = new Float32Array(V * 2), along = new Float32Array(V);
  for (let i = 0; i < V; i++) {
    const c = canon[i];
    const n = unit([sum[c * 3], sum[c * 3 + 1], sum[c * 3 + 2]]) || unit(B.ref[i]) || [0, 1, 0];
    positions.set(p[i], i * 3);
    normals.set(n, i * 3);
    uvs.set(B.uv[i], i * 2);
    along[i] = B.along[i];
  }
  return {
    vertexCount: V, positions, normals, uvs, along, canon,
    quads: Uint32Array.from(quads.flat()), tris: Uint32Array.from(tris.flat()), indices: Uint32Array.from(indices),
    sealed, ...extra,
  };
}
