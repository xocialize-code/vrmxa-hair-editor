// The rig: bones, skin weights and spring bones for a converted document, in the shape hair-locks' GLB writer takes
// (plan §4, §7 step 3; phase 5).
//
// The mesh is the very one conversion makes (convert.js: the same row tables, walls, welds and mirror), with each
// vertex carrying its weights through the welds. Each lock gets one chain along the centres of its loops, planned by
// hair-locks (planChain: the root stretch held by the head, a joint about every 4.5 cm, VRoid-like springs). Its
// vertices are weighted by the loop they sit on, so a whole loop moves together.
//
// Forks make a tree of chains. A lock whose loops were taken over from a lock built before it (a welded trunk:
// rowMeta { host, hostRow }) gives its trunk loops the host's weights at the host's own loops, so the two surfaces
// stay together; its own chain starts at the fork, hangs from the host's last moving joint before the fork, and holds
// nothing at its root. A lock with no chain of its own (too short, or over the bone budget) follows that parent joint.
// Crowns follow the head. A mirrored group gets mirrored chains; vertices welded on the mirror plane share the weights
// of both sides.
import { planChain, chainWeights, LIMITS } from '@hair-locks';
import { convertDocument } from './convert.js';
import { sampleCurves, SPEC_HEAD } from './wall.js';
import { getGroup } from './document.js';
import { dist } from './vec.js';

const HEAD = 'head';
// a joint key's mirror image: c3:1 ↔ c3~m:1 (the head is its own)
const mirrorKey = (k) => (k === HEAD ? HEAD : k.replace(/^([ctr]\d+)(~m)?(:\d+)?$/, (s, c, m, j) => `${c}${m ? '' : '~m'}${j || ''}`));

/** '#rrggbb' → the root and tip colours of the GLB writer's ramp (sRGB 0…1): the tip as picked, the root a shade darker. */
export function colorRamp(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return { root: c.map((v) => v * 0.8), tip: c };
}

// a vertex's weights: [[jointKey, weight], …]; merging averages them and keeps the four strongest
function mergeWeights(lists) {
  const sum = new Map();
  for (const l of lists) for (const [k, w] of l) sum.set(k, (sum.get(k) || 0) + w / lists.length);
  return normalizeTop(sum);
}
function normalizeTop(sum) {
  const top = [...sum.entries()].filter(([, w]) => w > 1e-6).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const total = top.reduce((s, [, w]) => s + w, 0) || 1;
  return top.map(([k, w]) => [k, w / total]);
}

function spineOf(points) {
  const along = [0];
  for (let r = 1; r < points.length; r++) along.push(along[r - 1] + dist(points[r], points[r - 1]));
  return { points, along, length: along[along.length - 1] };
}

/**
 * Rig a document. → { groups: [{ id, name, color, mesh }], rig: { joints, springs }, stats, chains }
 * `groups[].mesh` and `rig` are what hair-locks' writeHairGlb takes: positions in the head bone's space, quads split
 * into triangles, joint 0 the head bone itself.
 * `settings`: spring settings over hair-locks' defaults (SPRING_DEFAULTS).
 */
export function rigDocument(doc, { head = SPEC_HEAD, samples = sampleCurves(doc), settings = {} } = {}) {
  const chains = []; // { key, name, joints: [{ position, along }], spring, parent (joint key), group, mirrorOf }
  const locks = []; // per lock table index: { along, weightAt(a), jointBefore(a) }
  const sym = (groupId) => !!getGroup(doc, groupId)?.sym;

  const addChain = (lock, li, plan, parent, kind = 'c') => {
    if (!plan) return null;
    const n = String(li + 1).padStart(2, '0');
    const label = kind === 't' ? 'HairProfile' : kind === 'r' ? 'HairFlat' : 'HairLock';
    const c = { key: `${kind}${li}`, name: `${label}_${n}`, joints: plan.joints, spring: plan.spring, parent, group: lock.group };
    chains.push(c);
    if (sym(lock.group)) {
      chains.push({
        key: `${kind}${li}~m`, name: `${label}_${n}m`, mirrorOf: c.key, group: lock.group, parent: mirrorKey(parent),
        joints: plan.joints.map((j) => ({ ...j, position: [-j.position[0], j.position[1], j.position[2]] })),
        spring: { ...plan.spring, gravityDir: [-plan.spring.gravityDir[0], plan.spring.gravityDir[1], plan.spring.gravityDir[2]] },
      });
    }
    return c;
  };
  // weights against a planned chain at a distance along it; local joint 0 (before the first peak) is the parent
  const onChain = (plan, chain, parent, a) => {
    if (!plan) return [[parent, 1]];
    const { skinIndex, skinWeight } = chainWeights(1, () => a, plan);
    const out = [];
    for (let q = 0; q < 4; q++) if (skinWeight[q] > 0) out.push([skinIndex[q] === 0 ? parent : `${chain.key}:${skinIndex[q] - 1}`, skinWeight[q]]);
    return out;
  };

  const lockAttr = (lock, li, parts) => {
    const T = lock.table, R = T.count;
    const spine = spineOf(T.cent);
    const { along } = spine;
    // the half width the chain carries: the loops' mean distance from their centre (the tip loop left out)
    let wsum = 0, wn = 0;
    for (let r = 0; r < R - 1; r++) for (const id of lock.curves) { wsum += dist(T.rows.get(id)[r], T.cent[r]); wn++; }
    const radius = wn ? wsum / wn : 0.01;
    const meta = T.rowMeta || [];
    let fork = -1;
    meta.forEach((m, r) => { if (m && m.host != null && locks[m.host]) fork = r; });

    let info;
    if (fork < 0) {
      const plan = planChain(spine, radius, settings);
      const chain = addChain(lock, li, plan, HEAD);
      const own = (a) => onChain(plan, chain, HEAD, a);
      info = {
        along, rowWeights: along.map(own), weightAt: own,
        jointBefore: (a) => lastJointBefore(plan, chain, a, HEAD),
      };
    } else {
      const H = locks[meta[fork].host];
      const forkA = along[fork], hostForkA = H.along[meta[fork].hostRow];
      const parent = H.jointBefore(hostForkA);
      const branch = fork < R - 1 ? spineOf(T.cent.slice(fork)) : null;
      const plan = branch && branch.length > 0 ? planChain(branch, radius, { ...settings, hold: 0 }) : null;
      const chain = addChain(lock, li, plan, parent);
      const own = (a) => onChain(plan, chain, parent, a - forkA);
      // a trunk loop takes the host's weights at the host's own loop; a loop between trunk loops, at its distance
      // back from the fork along the host
      const rowWeights = along.map((a, r) => {
        if (r > fork) return own(a);
        const m = meta[r];
        return H.weightAt(m && m.host === meta[fork].host ? H.along[m.hostRow] : hostForkA - (forkA - a));
      });
      info = {
        along, rowWeights,
        weightAt: (a) => (a <= forkA ? H.weightAt(hostForkA - (forkA - a)) : own(a)),
        jointBefore: (a) => (a <= forkA ? H.jointBefore(hostForkA - (forkA - a)) : lastJointBefore(plan, chain, a - forkA, parent)),
      };
    }
    locks[li] = info;
    const L = along[R - 1] || 1;
    const out = [];
    parts.forEach((p, pi) => {
      for (let v = 0; v < p.pos.length; v++) {
        const r = Math.floor(v / p.cols), j = v % p.cols;
        out.push({ w: info.rowWeights[r], uv: [(pi + j / Math.max(p.cols - 1, 1)) / parts.length, along[r] / L] });
      }
    });
    return out;
  };

  function alongChain(item, index, m, kind, uOf) {
    const spine = spineOf(m.cent);
    let rs = 0, rn = 0;
    for (let k = 0; k < m.rows - 1; k++) for (let j = 0; j < m.cols; j++) { rs += dist(m.pos[k * m.cols + j], m.cent[k]); rn++; }
    const plan = planChain(spine, rn ? rs / rn : 0.01, settings);
    const chain = addChain(item, index, plan, HEAD, kind);
    const rowW = spine.along.map((a) => onChain(plan, chain, HEAD, a));
    const L = spine.length || 1;
    return m.pos.map((_, v) => { const r = Math.floor(v / m.cols), j = v % m.cols; return { w: rowW[r], uv: [uOf(j), spine.along[r] / L] }; });
  }

  const converted = convertDocument(doc, {
    head, samples,
    attr: {
      lock: lockAttr,
      crown: (_k, m) => m.pos.map(() => ({ w: [[HEAD, 1]], uv: [0.5, 0] })),
      // a profile lock or a flat lock: one chain along its loop centres, weighted by loop like a walled lock
      tube: (u, ti, m) => alongChain(u, ti, m, 't', (j) => j / m.cols),
      ribbon: (r, ri, m) => alongChain(r, ri, m, 'r', (j) => j),
      mirror: (a) => ({ ...a, w: a.w.map(([k, w]) => [mirrorKey(k), w]) }),
      merge: (list) => ({ w: mergeWeights(list.map((a) => a.w)), uv: list[0].uv }),
    },
  });

  // ---- the skeleton: the head, then each chain under its parent, within the bone budget -------------------------
  const joints = [{ name: null, parent: -1, position: [0, 0, 0] }];
  const springs = [];
  const index = new Map([[HEAD, 0]]); // joint key → skeleton index
  const dropped = new Map(); // chain key → its parent's key (the chain had no room: its hair follows the parent)
  const resolve = (key) => {
    if (index.has(key)) return index.get(key);
    const ck = key.split(':')[0];
    return dropped.has(ck) ? resolve(dropped.get(ck)) : 0;
  };
  let fixedForBudget = 0;
  for (const c of chains) {
    if (joints.length + c.joints.length > LIMITS.maxJoints || (!index.has(c.parent) && c.parent !== HEAD && !dropped.has(c.parent.split(':')[0]))) {
      dropped.set(c.key, c.parent);
      fixedForBudget++;
      continue;
    }
    const parentIndex = resolve(c.parent);
    const base = joints.length;
    c.joints.forEach((j, k) => {
      const tail = k === c.joints.length - 1;
      joints.push({ name: `${c.name}_${tail ? 'end' : String(k).padStart(2, '0')}`, parent: k === 0 ? parentIndex : base + k - 1, position: j.position.slice() });
      index.set(`${c.key}:${k}`, base + k);
    });
    springs.push({
      name: c.name.replace('_', ' '),
      joints: c.joints.map((_, k) => (k === c.joints.length - 1 ? { joint: base + k } : { joint: base + k, ...c.spring, gravityDir: [...c.spring.gravityDir] })),
    });
  }

  // ---- the meshes ---------------------------------------------------------------------------------------------
  let vertices = 0, triangles = 0;
  const groups = converted.map((g) => {
    const grp = getGroup(doc, g.group);
    const V = g.pos.length;
    const tris = [];
    for (const f of g.faces) for (let k = 1; k < f.length - 1; k++) tris.push(f[0], f[k], f[k + 1]);
    const positions = new Float32Array(V * 3), normals = new Float32Array(V * 3), uvs = new Float32Array(V * 2);
    const skinIndex = new Uint16Array(V * 4), skinWeight = new Float32Array(V * 4);
    g.pos.forEach((p, i) => positions.set(p, i * 3));
    // vertex normals: the faces' area-weighted normals (faces point outward: convert.js)
    for (let t = 0; t < tris.length; t += 3) {
      const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]].map((i) => g.pos[i]);
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      for (const i of [tris[t], tris[t + 1], tris[t + 2]]) for (let q = 0; q < 3; q++) normals[i * 3 + q] += n[q];
    }
    for (let i = 0; i < V; i++) {
      const l = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1;
      for (let q = 0; q < 3; q++) normals[i * 3 + q] /= l;
      const a = g.attrs[i];
      uvs.set(a.uv, i * 2);
      const sum = new Map();
      for (const [k, w] of a.w) { const j = resolve(k); sum.set(j, (sum.get(j) || 0) + w); }
      normalizeTop(sum).forEach(([j, w], q) => { skinIndex[i * 4 + q] = j; skinWeight[i * 4 + q] = w; });
    }
    vertices += V; triangles += tris.length / 3;
    return {
      id: g.group, name: grp?.name || g.group, color: colorRamp(grp?.color || '#5a4036'),
      mesh: { vertexCount: V, positions, normals, uvs, skinIndex, skinWeight, indices: new Uint32Array(tris) },
      quads: g.quads, tris: g.tris,
    };
  });
  return {
    groups, rig: { joints, springs }, chains,
    stats: { vertices, triangles, joints: joints.length, chains: springs.length, fixedForBudget },
  };
}

// the last moving joint (not the tail) at or before `a` along a planned chain; else the chain's parent
function lastJointBefore(plan, chain, a, parent) {
  if (!plan || !chain) return parent;
  let best = null;
  for (let k = 0; k < plan.joints.length - 1; k++) if (plan.joints[k].along <= a + 1e-9) best = `${chain.key}:${k}`;
  return best || parent;
}
