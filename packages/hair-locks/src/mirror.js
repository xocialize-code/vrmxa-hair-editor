// Mirroring across the head's centre plane (x = 0 in the head bone's own space).
//
// A mirrored piece is normally a second piece: the finished mesh reflected, with its winding turned
// round. Anchors that lie on the plane are snapped exactly onto it first, so a curve and its mirror
// image meet in the same point.
//
// A lock with a whole edge curve on the plane is different: its mirror image shares that curve. The
// two halves are then joined into one lock before meshing, so the centre lock is a single surface
// with no seam down the middle and one chain of bones on the plane.

/** Anchors closer to the plane than this are on it (metres): finer than a hand places, far above rounding. */
export const PLANE_SNAP = 0.0005;

export const onPlane = (p) => Math.abs(p[0]) <= PLANE_SNAP;
export const mirrorPoint = (p) => [-p[0], p[1], p[2]];
const snap = (p) => (onPlane(p) ? [0, p[1], p[2]] : p);

/** Anchors with those near the plane put exactly on it. */
export const snapAnchors = (anchors) => anchors.map(snap);

/** True when every anchor is on the plane: the piece is its own mirror image. */
export const liesOnPlane = (anchors) => anchors.every(onPlane);

/** The reflected copy of a finished mesh. */
export function mirrorMesh(mesh) {
  const flipX = (src) => { const out = Float32Array.from(src); for (let i = 0; i < out.length; i += 3) out[i] = -out[i]; return out; };
  const quads = Uint32Array.from(mesh.quads), tris = Uint32Array.from(mesh.tris), indices = Uint32Array.from(mesh.indices);
  for (let i = 0; i < quads.length; i += 4) { const t = quads[i + 1]; quads[i + 1] = quads[i + 3]; quads[i + 3] = t; }
  for (const arr of [tris, indices]) for (let i = 0; i < arr.length; i += 3) { const t = arr[i + 1]; arr[i + 1] = arr[i + 2]; arr[i + 2] = t; }
  return {
    ...mesh,
    positions: flipX(mesh.positions), normals: flipX(mesh.normals), quads, tris, indices,
    spine: { ...mesh.spine, points: mesh.spine.points.map(mirrorPoint), tangents: mesh.spine.tangents.map(mirrorPoint) },
  };
}

/** The reflected copy of a piece's rig. */
export function mirrorRig(rig) {
  return {
    ...rig,
    joints: rig.joints.map((j) => ({ ...j, position: mirrorPoint(j.position) })),
    spring: rig.spring ? { ...rig.spring, gravityDir: mirrorPoint(rig.spring.gravityDir) } : null,
  };
}

/**
 * A lock joined with its own mirror image, when it has an edge curve on the plane; else null.
 * Anchors on the plane are shared by both halves; every other anchor gets a reflected twin.
 *   open lock, last curve on the plane   -> [c0 .. c(last), mirror(c(last-1)) .. mirror(c0)]
 *   open lock, first curve on the plane  -> [mirror(c(last)) .. mirror(c1), c0, c1 .. c(last)]
 *   open lock, both edge curves on it    -> a closed tube: the half shell and its image
 *   closed lock, two neighbouring curves on it -> a closed tube without the wall between them
 */
export function joinWithMirror(lock) {
  const anchors = snapAnchors(lock.anchors);
  const m = lock.curves.length;
  const flat = lock.curves.map((c) => c.anchors.every((i) => anchors[i][0] === 0));
  if (flat.every(Boolean)) return null;
  const wallCount = lock.closed ? m : m - 1;
  const wall = (w) => ({ ...(lock.walls?.[w] || {}) });

  // reflected twins of the anchors that are off the plane
  const twin = anchors.map((p, i) => (p[0] === 0 ? i : -1));
  const all = anchors.slice();
  const twinOf = (i) => {
    if (twin[i] < 0) { twin[i] = all.length; all.push(mirrorPoint(anchors[i])); }
    return twin[i];
  };
  const image = (c) => ({ ...c, anchors: c.anchors.map(twinOf) });
  const done = (curves, walls, closed) => ({ ...lock, anchors: all, curves, walls, closed });

  if (!lock.closed) {
    const first = flat[0], last = flat[m - 1];
    const inner = flat.slice(1, m - 1).some(Boolean);
    if (inner || (!first && !last)) return null;
    const walls = Array.from({ length: wallCount }, (_, w) => wall(w));
    const back = walls.slice().reverse();
    if (first && last) {
      if (m < 3) return null;
      const mid = lock.curves.slice(1, m - 1);
      return done([...lock.curves, ...mid.map(image).reverse()], [...walls, ...back], true);
    }
    if (last) return done([...lock.curves, ...lock.curves.slice(0, m - 1).map(image).reverse()], [...walls, ...back], false);
    return done([...lock.curves.slice(1).map(image).reverse(), ...lock.curves], [...back, ...walls], false);
  }

  // closed: exactly two curves on the plane, next to each other in the ring
  const on = flat.map((f, i) => (f ? i : -1)).filter((i) => i >= 0);
  if (m < 3 || on.length !== 2) return null;
  let i;
  if (on[1] === on[0] + 1) i = on[0];
  else if (on[0] === 0 && on[1] === m - 1) i = m - 1;
  else return null;
  // ring starting after the wall that lies in the plane (wall i joins curve i and i + 1)
  const order = Array.from({ length: m }, (_, k) => (i + 1 + k) % m);
  const curves = order.map((k) => lock.curves[k]);
  const walls = order.slice(0, m - 1).map((k) => wall(k));
  const mid = curves.slice(1, m - 1);
  return done([...curves, ...mid.map(image).reverse()], [...walls, ...walls.slice().reverse()], true);
}
