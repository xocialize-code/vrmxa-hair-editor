// Document in, finished hair out, rebuilding only what changed.
//
// Every lock and stroke is built on its own, and the result is kept under a key made from exactly
// the inputs that shape it: the piece as written in the document, and the head centre. On the next
// build a piece whose key is unchanged is taken from the cache. Dragging one anchor therefore
// rebuilds one lock; the others are the same objects as before.
//
// Per group, strokes that lie together are then given one chain between them (share.js), the
// pieces are joined into one set of arrays (a cheap copy), and the chains are numbered into one
// skeleton under the head bone. Shared chains are cached too, under the keys of their members.

import { buildLock } from './lock.js';
import { buildStroke } from './stroke.js';
import { rigPiece, rigShared, SPRING_DEFAULTS } from './rig.js';
import { groupTogether, SHARE_DEFAULTS } from './share.js';
import { joinWithMirror, liesOnPlane, mirrorMesh, mirrorRig, snapAnchors } from './mirror.js';
import { validateDocument, HairDocumentError, DEFAULT_HEAD_CENTER, LIMITS } from './document.js';

function buildPieces(kind, def, context, key) {
  const { shared, ...springSettings } = def.settings?.spring || {};
  // a stroke may share a chain with its neighbours unless it asks for its own; they must agree on the
  // spring settings in effect, whether written out or left to the defaults
  const inEffect = { ...SPRING_DEFAULTS, ...springSettings };
  const springKey = JSON.stringify(Object.keys(inEffect).sort().map((k) => [k, inEffect[k] ?? null]));
  const sharing = { mayShare: kind === 'stroke' && shared !== false, springSettings, springKey };
  const make = (mesh, id, mirrored) => ({ id, source: def.id, kind, mirrored, mesh, rig: rigPiece(mesh, springSettings), key: `${key}|${mirrored}`, ...sharing });
  if (!def.mirror) return [make(kind === 'lock' ? buildLock(def, context) : buildStroke(def, context), def.id, false)];

  if (kind === 'lock') {
    const joined = joinWithMirror(def);
    if (joined) return [make(buildLock(joined, context), def.id, 'joined')];
  }
  const snapped = { ...def, anchors: snapAnchors(def.anchors) };
  const base = make(kind === 'lock' ? buildLock(snapped, context) : buildStroke(snapped, context), def.id, false);
  if (liesOnPlane(def.anchors)) return [base]; // its own mirror image
  return [base, { ...base, id: `${def.id}~m`, mirrored: true, mesh: mirrorMesh(base.mesh), rig: mirrorRig(base.rig), key: `${key}|true` }];
}

function joinGroup(pieces) {
  let V = 0, I = 0;
  for (const p of pieces) { V += p.mesh.vertexCount; I += p.mesh.indices.length; }
  const out = {
    vertexCount: V,
    positions: new Float32Array(V * 3), normals: new Float32Array(V * 3), uvs: new Float32Array(V * 2),
    skinIndex: new Uint16Array(V * 4), skinWeight: new Float32Array(V * 4),
    indices: new Uint32Array(I),
    ranges: [],
  };
  let v = 0, i = 0;
  for (const p of pieces) {
    const m = p.mesh, n = m.vertexCount;
    out.positions.set(m.positions, v * 3);
    out.normals.set(m.normals, v * 3);
    out.uvs.set(m.uvs, v * 2);
    out.skinWeight.set(p.rig.skinWeight, v * 4);
    // local joint 0 is the head (skeleton joint 0); local joint k is this piece's k-th chain joint
    for (let k = 0; k < n * 4; k++) {
      const local = p.rig.skinIndex[k];
      out.skinIndex[v * 4 + k] = local === 0 ? 0 : p.jointOffset + local - 1;
    }
    for (let k = 0; k < m.indices.length; k++) out.indices[i + k] = m.indices[k] + v;
    out.ranges.push({ id: p.id, vertexStart: v, vertexCount: n, indexStart: i, indexCount: m.indices.length });
    v += n; i += m.indices.length;
  }
  return out;
}

/**
 * @returns {{build: (doc: object, options?: {validate?: boolean}) => object, clear: () => void}}
 *
 * build() returns
 *   groups: [{ id, name, color, pieces, mesh }]  mesh: positions, normals, uvs, skinIndex, skinWeight, indices, ranges
 *   rig:    { joints: [{ name, parent, position }], springs: [{ name, joints: [{ joint, ...settings }] }] }
 *           joints[0] is the head bone itself (name null: the caller knows what the body calls it);
 *           positions are in the head bone's own space; the last joint of a spring is its tail.
 *   stats:  { pieces, built, reused, vertices, triangles, joints, chains, sharedChains, fixedForBudget }
 *           built / reused count locks and strokes whose mesh was built or taken from the cache.
 */
export function createHairBuilder() {
  let recent = new Map(), older = new Map();

  function build(doc, options = {}) {
    if (options.validate !== false) {
      const { ok, errors } = validateDocument(doc);
      if (!ok) throw new HairDocumentError(errors);
    }
    const context = { headCenter: doc.headCenter ? [...doc.headCenter] : [...DEFAULT_HEAD_CENTER] };
    const contextKey = JSON.stringify(context.headCenter);
    const used = new Map();
    const stats = { pieces: 0, built: 0, reused: 0, vertices: 0, triangles: 0, joints: 1, chains: 0, sharedChains: 0, fixedForBudget: 0 };

    const piecesOf = (kind, def) => {
      const key = `${kind}|${contextKey}|${JSON.stringify(def)}`;
      let entry = used.get(key) || recent.get(key) || older.get(key);
      if (entry) stats.reused += 1;
      else { entry = buildPieces(kind, def, context, key); stats.built += 1; }
      used.set(key, entry);
      return entry;
    };

    const joints = [{ name: null, parent: -1, position: [0, 0, 0] }];
    const springs = [];
    const groups = doc.groups.map((g) => {
      const pieces = [];
      for (const l of g.locks || []) pieces.push(...piecesOf('lock', l));
      for (const s of g.strokes || []) pieces.push(...piecesOf('stroke', s));
      // ---- chains: one per piece, except strokes that lie together, which share one ------------
      const share = { ...SHARE_DEFAULTS, ...(g.strokeChains || {}) };
      const chainOf = new Map(); // piece -> { id, joints, spring, rigs: Map(piece -> weights) }
      if (share.mode === 'shared') {
        const free = pieces.filter((p) => p.mayShare && p.rig.joints.length);
        // a mirror image groups with mirror images, so both sides of the head come out alike
        const tufts = groupTogether(free, share, (a, b) => a.mirrored === b.mirrored && a.springKey === b.springKey);
        for (const tuft of tufts) {
          if (tuft.length < 2) continue;
          const key = `tuft|${tuft.map((p) => p.key).join('|')}`;
          let rig = used.get(key) || recent.get(key) || older.get(key);
          if (!rig) {
            rig = rigShared(tuft.map((p) => p.mesh), tuft[0].springSettings);
            // a mirror image's gravity leans the other way, as it does on a piece with its own chain
            if (tuft[0].mirrored === true && rig.spring) rig.spring.gravityDir[0] = -rig.spring.gravityDir[0];
          }
          used.set(key, rig);
          if (!rig.joints.length) continue; // their average line is too short for a chain: each keeps its own
          const chain = { id: `${tuft[0].id}+${tuft.length - 1}`, joints: rig.joints, spring: rig.spring, rigs: new Map(tuft.map((p, k) => [p, rig.members[k]])) };
          for (const p of tuft) chainOf.set(p, chain);
        }
      }
      const placedChains = new Map(); // chain -> first joint's number in the skeleton, or -1 when out of bones
      const placed = pieces.map((piece) => {
        stats.pieces += 1;
        stats.vertices += piece.mesh.vertexCount;
        stats.triangles += piece.mesh.indices.length / 3;
        const sharedChain = chainOf.get(piece);
        const chain = sharedChain || (piece.rig.joints.length ? { id: piece.id, joints: piece.rig.joints, spring: piece.rig.spring } : null);
        let rig = sharedChain
          ? { joints: chain.joints, spring: chain.spring, ...chain.rigs.get(piece) }
          : piece.rig;
        const fixToHead = () => {
          const skinWeight = new Float32Array(piece.mesh.vertexCount * 4);
          for (let i = 0; i < piece.mesh.vertexCount; i++) skinWeight[i * 4] = 1;
          rig = { joints: [], skinIndex: new Uint16Array(piece.mesh.vertexCount * 4), skinWeight, spring: null };
          stats.fixedForBudget += 1;
        };
        let jointOffset = joints.length;
        if (chain && placedChains.has(chain)) {
          jointOffset = placedChains.get(chain);
          if (jointOffset < 0) fixToHead();
        } else if (chain) {
          if (joints.length + chain.joints.length > LIMITS.maxJoints) {
            // out of bones: the pieces on this chain follow the head only
            placedChains.set(chain, -1);
            fixToHead();
          } else {
            placedChains.set(chain, jointOffset);
            chain.joints.forEach((j, k) => {
              const tail = k === chain.joints.length - 1;
              joints.push({ name: `HairLock_${chain.id}_${tail ? 'end' : String(k).padStart(2, '0')}`, parent: k === 0 ? 0 : jointOffset + k - 1, position: j.position });
            });
            springs.push({
              name: `HairLock ${chain.id}`,
              joints: chain.joints.map((_, k) => (k === chain.joints.length - 1 ? { joint: jointOffset + k } : { joint: jointOffset + k, ...chain.spring, gravityDir: [...chain.spring.gravityDir] })),
            });
            stats.chains += 1;
            if (sharedChain) stats.sharedChains += 1;
          }
        }
        return { ...piece, rig, jointOffset, chain: rig.joints.length ? chain.id : null, sharesChain: !!sharedChain && rig.joints.length > 0 };
      });
      return { id: g.id, name: g.name || g.id, color: g.color || null, pieces: placed, mesh: joinGroup(placed) };
    });
    if (stats.vertices > LIMITS.maxVertices) {
      throw new HairDocumentError([{ path: '.groups', message: `makes ${stats.vertices} vertices; the limit is ${LIMITS.maxVertices}` }]);
    }
    stats.joints = joints.length;
    // keep what this build used, and what the build before it used (so an undo is also a hit)
    older = recent;
    recent = used;
    return { groups, rig: { joints, springs }, stats };
  }

  return { build, clear() { recent = new Map(); older = new Map(); } };
}

/** One-off build without a cache. */
export const buildHair = (doc, options) => createHairBuilder().build(doc, options);
