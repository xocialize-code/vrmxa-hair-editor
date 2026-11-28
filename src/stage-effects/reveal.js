// The build-up reveal: when a model or an item appears on the stage, a glowing wireframe climbs
// up from the floor and the real model follows it, with a bright band where the two meet.
//
// It works on any part of the scene (a whole character, or just the item that was put on) and on
// skinned, morphing VRM meshes. It never modifies three.js. On WebGL's materials the real model is cut
// with three's own clipping planes, and the wireframe is a MeshBasicMaterial extended through
// onBeforeCompile. On node materials (three's WebGPURenderer, and its WebGL2 fallback, which draws the
// same materials: the VRMXG engine's stage) the same look is built from TSL nodes: the cut is each
// material's maskNode (r187's WebGPURenderer ignores per-material clipping planes; it clips only by
// ClippingGroup), and the wireframe is a MeshBasicNodeMaterial with its colour, opacity and mask as nodes.
// The caller hands TSL in (`nodes`), so this package never imports three/webgpu itself.
//
//   import { reveal } from '@xocialize/stage-effects';
//   scene.add(vrm.scene);
//   const r = reveal(vrm.scene, { renderer });   // call before the first frame that shows it
//   await r.finished;
//
// The app keeps rendering as usual; the reveal only changes uniforms and a clipping plane each
// frame. With autoplay: false it does nothing until seek(t) is called (0 to 1), for tests.
//
// The same reveal plays backwards with direction: 'out', for something taken away: the wire
// appears over it, it comes apart from the top down, and the wire sinks into the floor. At the end
// the object is hidden (visible = false) and the caller removes it.
//
//   await reveal(hairItem, { renderer, kind: 'item', direction: 'out' }).finished;
//   hairItem.removeFromParent();
//
// Node materials need TSL from the caller: `nodes: { ...await import('three/tsl'), MeshBasicNodeMaterial }`.

import * as THREE from 'three';
import { stateAt, revealHeights, revealDuration } from './timeline.js';

const running = new WeakMap(); // root -> handle, so a second reveal of the same thing replaces the first

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * @param {THREE.Object3D} root  what to reveal: a character's scene, or one item's meshes
 * @param {object} [opts]
 * @param {THREE.WebGLRenderer} [opts.renderer]  needed once, to turn on local clipping
 * @param {'model'|'item'} [opts.kind]  sets the default duration (1.6 s, or 0.9 s for an item)
 * @param {'in'|'out'} [opts.direction]  'in' builds it up (default); 'out' takes it apart and hides it
 * @param {number} [opts.duration]  seconds
 * @param {THREE.ColorRepresentation} [opts.wireColor]  the wireframe; defaults to the light accent
 * @param {THREE.ColorRepresentation} [opts.bandColor]  the band where wire meets model
 * @param {boolean} [opts.ring]  a ring that rides up with the band (default true)
 * @param {'additive'|'normal'} [opts.blending]  additive glows on a dark stage; on a light stage it
 *   washes out, so use normal there (default additive)
 * @param {boolean} [opts.autoplay]  run on its own clock (default true)
 * @param {boolean} [opts.respectReducedMotion]  show at once when the person asked for less motion (default true)
 * @param {() => void} [opts.onFrame]  called after each step, for apps that render on demand
 * @param {object} [opts.nodes]  TSL for node materials: three/tsl's functions plus MeshBasicNodeMaterial
 *   (from three/webgpu). Needed when the meshes' materials are node materials (WebGPURenderer); the
 *   reveal throws without it rather than half-work
 */
export function reveal(root, opts = {}) {
  const o = {
    kind: 'model',
    direction: 'in',
    wireColor: 0x8fb4ff,
    bandColor: 0xe3edff,
    ring: true,
    blending: 'additive',
    autoplay: true,
    respectReducedMotion: true,
    ...opts,
  };
  o.duration ??= revealDuration(o.kind);

  running.get(root)?.cancel();
  const out = o.direction === 'out';
  if (!out) root.visible = true; // it may have been taken away before
  if (o.renderer) o.renderer.localClippingEnabled = true;

  // what is being revealed, and how tall it is
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse((m) => { if (m.isMesh && m.visible && !m.userData.revealWire) meshes.push(m); });
  const box = new THREE.Box3().setFromObject(root);
  if (meshes.length === 0 || box.isEmpty()) { if (out) root.visible = false; return finishedHandle(root); }
  const minY = box.min.y, maxY = box.max.y;
  // node materials (WebGPURenderer, or its WebGL2 fallback) take the TSL path; WebGL's take clipping planes
  const nodeMaterials = meshes.some((m) => [].concat(m.material).some((x) => x?.isNodeMaterial));
  const N = nodeMaterials ? o.nodes : null;
  if (nodeMaterials && !N?.uniform) throw new Error('reveal: these meshes have node materials (WebGPURenderer): pass nodes (three/tsl with MeshBasicNodeMaterial)');

  // the real model: cut by a plane that keeps everything below the solid height
  const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), minY - (maxY - minY));
  const saved = new Map(); // material -> its own clipping planes (or, on a node material, its own maskNode)
  // materials made from now on have higher ids: a clone made during the reveal (an iris split into its two eyes by a live
  // edit, say) copies the cut with the rest, and cleanup takes it off them too
  const probe = new THREE.Material(); const firstNewId = probe.id + 1; probe.dispose();
  // node materials: the cut as a mask (kept where y <= the solid height), and with a material's own mask if it has one
  const cutNode = N ? N.uniform(plane.constant) : null;
  const keep = N ? N.positionWorld.y.lessThanEqual(cutNode) : null;
  const masks = new Map(); // a material's mask with the cut -> the mask it had (a clone copies the composed mask)
  for (const m of meshes) {
    for (const mat of [].concat(m.material)) {
      if (!mat || saved.has(mat)) continue;
      if (mat.isNodeMaterial) {
        const own = mat.maskNode ?? null;
        saved.set(mat, own);
        const cut = own ? N.bool(own).and(keep) : keep;
        masks.set(cut, own);
        mat.maskNode = cut;
      } else {
        saved.set(mat, mat.clippingPlanes);
        mat.clippingPlanes = [...(mat.clippingPlanes || []), plane];
      }
      mat.needsUpdate = true;
    }
  }

  // the wireframe: one twin per mesh, sharing its geometry, skeleton and morph weights
  // (on node materials each is a TSL uniform node: the same .value)
  const uniforms = N ? {
    uWireTop: N.uniform(minY),
    uSolidCut: N.uniform(minY),
    uBand: N.uniform((maxY - minY) * 0.035),
    uFade: N.uniform(1),
    uBandColor: N.uniform(new THREE.Color(o.bandColor)),
  } : {
    uWireTop: { value: minY },
    uSolidCut: { value: minY },
    uBand: { value: (maxY - minY) * 0.035 },
    uFade: { value: 1 },
    uBandColor: { value: new THREE.Color(o.bandColor) },
  };
  const blend = o.blending === 'normal' ? THREE.NormalBlending : THREE.AdditiveBlending;
  const wireMat = N ? makeWireNodeMaterial(N, o.wireColor, uniforms, blend) : makeWireMaterial(o.wireColor, uniforms, blend);
  const twins = meshes.map((m) => {
    const twin = m.isSkinnedMesh ? new THREE.SkinnedMesh(m.geometry, wireMat) : new THREE.Mesh(m.geometry, wireMat);
    if (m.isSkinnedMesh) { twin.bindMode = m.bindMode; twin.bind(m.skeleton, m.bindMatrix); }
    if (m.morphTargetInfluences) {
      twin.morphTargetInfluences = m.morphTargetInfluences; // shared, so expressions show in the wire too
      twin.morphTargetDictionary = m.morphTargetDictionary;
    }
    twin.userData.revealWire = true;
    twin.frustumCulled = false;
    twin.renderOrder = 999;
    twin.raycast = () => {}; // the wire is never picked
    m.add(twin); // as a child with no offset, so it sits exactly on the mesh
    return twin;
  });

  // the ring that rides up with the band
  let ring = null;
  if (o.ring) {
    const size = box.getSize(new THREE.Vector3());
    // sized to the body, not to outstretched arms
    const r = 0.5 * Math.max(size.z * 1.6, size.x * 0.55);
    ring = new THREE.Mesh(
      new THREE.RingGeometry(r * 0.94, r, 96),
      new THREE.MeshBasicMaterial({
        color: o.bandColor, transparent: true, opacity: 0, depthWrite: false,
        blending: blend, side: THREE.DoubleSide, toneMapped: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.userData.revealWire = true;
    ring.raycast = () => {};
    const parent = root.parent || root;
    const centre = box.getCenter(new THREE.Vector3());
    parent.add(ring);
    ring.position.copy(parent.worldToLocal(new THREE.Vector3(centre.x, minY, centre.z)));
  }

  let done = false, raf = 0, start = 0, resolveFinished;
  const finished = new Promise((res) => { resolveFinished = res; });

  function apply(t) {
    const s = stateAt(t, o.direction);
    const h = revealHeights(s, minY, maxY);
    uniforms.uWireTop.value = h.wireTop;
    uniforms.uSolidCut.value = h.solidCut;
    uniforms.uBand.value = h.band;
    uniforms.uFade.value = s.fade;
    plane.constant = h.solidCut; // keeps y <= solidCut
    if (cutNode) cutNode.value = h.solidCut;
    if (ring) {
      ring.material.opacity = 0.45 * s.ring;
      const parent = ring.parent;
      const world = parent.localToWorld(ring.position.clone());
      world.y = h.solidCut;
      ring.position.copy(parent.worldToLocal(world));
    }
    o.onFrame?.();
  }

  function cleanup() {
    if (done) return;
    done = true;
    cancelAnimationFrameSafe(raf);
    for (const twin of twins) twin.removeFromParent();
    wireMat.dispose();
    if (ring) { ring.removeFromParent(); ring.geometry.dispose(); ring.material.dispose(); }
    if (out) root.visible = false; // taken away: hidden before its materials are made whole again
    for (const [mat, own] of saved) {
      if (mat.isNodeMaterial) mat.maskNode = own; else mat.clippingPlanes = own;
      mat.needsUpdate = true;
    }
    for (const m of meshes) for (const mat of [].concat(m.material)) {
      if (mat?.isNodeMaterial) { // a clone made mid-reveal copied the composed mask: give it back the one it came with
        if (!saved.has(mat) && masks.has(mat.maskNode)) { mat.maskNode = masks.get(mat.maskNode); mat.needsUpdate = true; }
        continue;
      }
      const planes = mat?.clippingPlanes;
      if (!mat || saved.has(mat) || mat.id < firstNewId || !planes?.length) continue;
      const last = planes[planes.length - 1]; // the cut is always added last, and a clone copies it as a new plane
      if (last.normal.equals(plane.normal)) { mat.clippingPlanes = planes.length > 1 ? planes.slice(0, -1) : null; mat.needsUpdate = true; }
    }
    if (running.get(root) === handle) running.delete(root);
    o.onFrame?.();
    resolveFinished();
  }

  function tick(now) {
    if (done) return;
    if (!start) start = now;
    const t = (now - start) / (o.duration * 1000);
    apply(t);
    if (t >= 1) cleanup();
    else raf = requestAnimationFrameSafe(tick);
  }

  const handle = {
    finished,
    /** Jump to time t (0 to 1). Reaching 1 cleans up, as finishing does. */
    seek(t) { if (done) return; apply(t); if (t >= 1) cleanup(); },
    /** Stop now and jump to the end: whole for 'in', hidden for 'out'. */
    cancel: cleanup,
    /** Start its own clock now (with autoplay: false: after the caller compiled its materials, say). */
    play() { if (!done && !raf && !start) raf = requestAnimationFrameSafe(tick); },
    get done() { return done; },
  };
  running.set(root, handle);

  apply(0); // 'in': hidden before the first frame that shows it; 'out': still whole
  if (o.respectReducedMotion && reducedMotion()) cleanup();
  else if (o.autoplay) raf = requestAnimationFrameSafe(tick);
  return handle;
}

function makeWireMaterial(color, uniforms, blending) {
  const mat = new THREE.MeshBasicMaterial({
    color, wireframe: true, transparent: true, depthWrite: false,
    blending, toneMapped: false, fog: false,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vRevealY;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n\tvRevealY = (modelMatrix * vec4(transformed, 1.0)).y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', [
        '#include <common>',
        'uniform float uWireTop;',
        'uniform float uSolidCut;',
        'uniform float uBand;',
        'uniform float uFade;',
        'uniform vec3 uBandColor;',
        'varying float vRevealY;',
      ].join('\n'))
      .replace('void main() {', [
        'void main() {',
        '\t// above the climbing wire, and under the band where the real model has taken over: nothing',
        '\tif (vRevealY > uWireTop || vRevealY < uSolidCut - 0.5 * uBand) discard;',
      ].join('\n'))
      .replace('#include <opaque_fragment>', [
        '\tfloat front = 1.0 - smoothstep(0.0, 4.0 * uBand, uWireTop - vRevealY);',
        '\tfloat band = 1.0 - smoothstep(0.0, uBand, abs(vRevealY - uSolidCut));',
        '\tvec3 glow = diffuseColor.rgb * (0.4 + 0.6 * front) + uBandColor * band * 1.6;',
        '\tfloat alpha = clamp((0.1 + 0.32 * front + 0.9 * band) * uFade, 0.0, 1.0);',
        '\tgl_FragColor = vec4(glow, alpha);',
      ].join('\n'));
  };
  mat.customProgramCacheKey = () => 'vrmxa-reveal-wire-1';
  return mat;
}

// The same wire as TSL nodes, for node materials (WebGPURenderer): world height from the skinned, morphed position
// (positionWorld), nothing above the climbing wire or under the band, the front and band glow, the fade.
function makeWireNodeMaterial(N, color, u, blending) {
  const mat = new N.MeshBasicNodeMaterial({
    color, wireframe: true, transparent: true, depthWrite: false,
    blending, toneMapped: false, fog: false,
  });
  const y = N.positionWorld.y;
  mat.maskNode = y.lessThanEqual(u.uWireTop).and(y.greaterThanEqual(u.uSolidCut.sub(u.uBand.mul(0.5))));
  const front = N.float(1).sub(N.smoothstep(0, u.uBand.mul(4), u.uWireTop.sub(y)));
  const band = N.float(1).sub(N.smoothstep(0, u.uBand, N.abs(y.sub(u.uSolidCut))));
  mat.colorNode = N.materialColor.mul(front.mul(0.6).add(0.4)).add(u.uBandColor.mul(band).mul(1.6));
  mat.opacityNode = N.clamp(N.float(0.1).add(front.mul(0.32)).add(band.mul(0.9)).mul(u.uFade), 0, 1);
  return mat;
}

function finishedHandle() {
  return { finished: Promise.resolve(), seek() {}, cancel() {}, done: true };
}

const requestAnimationFrameSafe = (f) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(f) : setTimeout(() => f(performanceNow()), 16));
const cancelAnimationFrameSafe = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id));
const performanceNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
