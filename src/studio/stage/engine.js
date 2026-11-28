// The 3D stage: camera, orbit and zoom, the key light, the floor's rings, and one VRM, drawn by the VRMXG engine's render
// host (decision 2026-11-25), so a character is made in the light and materials of the apps it will be used in:
// WebGPU where the page has it, else WebGL (`?renderer=webgpu|webgl|auto`, or settings.renderer); on WebGPU the
// characters load with the engine's patched MToonNodeMaterial (host.mtoonMaterial). three.js itself is never modified.
//
// The world the host draws is a SceneTree that never steps (nothing here is simulated): an Environment (transparent
// background, the engine's room environment and ambient, Neutral tone mapping, as the sample's scenes have) and a
// DirectionalLight, the key light, which follows the camera as the stage's own light always did. The model, the rings,
// the handles and everything drawn over the model hang under the tree's `stage` node, so a host made in place of one
// whose GPU device was lost (RenderHost.replace) draws all of it. Pictures go through @vrmxg/export's stills and
// readback, on both backends. Everything created is disposed.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, MToonMaterialLoaderPlugin, VRMUtils } from '@vrmxg/three-vrm';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip, VRMLookAtQuaternionProxy } from '@pixiv/three-vrm-animation';
import { RenderHost } from '@vrmxg/render';
import { SceneTree } from '@vrmxg/core';
import { m0Registry } from '@vrmxg/registry/m0';
import { captureStill } from '@vrmxg/export';
import { reveal as playReveal, revealDuration } from '@stage-effects';
import { createLiveEdits, isHairMaterial } from '@vrmxa-core/edit/three/live.js';
import { encodePng } from '@vrmxa-core/edit/png.js';
import { parseGlb } from '@vrmxa-core/glb.js';
import { STAGE_FOV, cameraFor, ringRadii, keyLightOffset } from './framing.js';
import * as heat from './heat.js';
import { untone } from './tonemap.js';

// The display pose: arms relaxed down, as in the design pictures. Normalized bones rest in a
// T-pose in VRM 1.0, so this gives the same pose whatever the model's own rest pose is.
const RELAXED = [['leftUpperArm', -1.12], ['rightUpperArm', 1.12]];

// How long a model waits for its materials to compile before it is shown anyway. Cold WebGPU compiles took 10-12 s here.
const COMPILE_WAIT_MS = 20000;

// The stage's world, in the engine's scene format: the look of the sample's scenes (cafe.vrmxs) on a transparent
// background, so the page's own stage colours show behind the model, and one key light that follows the camera.
export const STAGE_ENVIRONMENT = Object.freeze({ background: 'transparent', environment: 'room', environmentIntensity: 0.35, ambientIntensity: 0.5, toneMapping: 'neutral', exposure: 1 });
export const KEY_LIGHT = Object.freeze({ intensity: 2.4, castShadow: true, shadowPreset: 'high', shadowExtent: 1.5 });
const STAGE_DOC = {
  format: 'vrmxs', version: 1, id: 'vrmxa-studio-stage', assets: [], connections: [],
  nodes: [
    { id: 'root', type: 'Node3D' },
    { id: 'env', type: 'Environment', parent: 'root', props: { ...STAGE_ENVIRONMENT } },
    { id: 'key', type: 'DirectionalLight', parent: 'root', props: { ...KEY_LIGHT } },
    { id: 'stage', type: 'Node3D', parent: 'root' },
  ],
};

/** The stage's world: a SceneTree of STAGE_DOC (never stepped). Its `stage` node holds the model and the aids. */
export function stageTree() {
  return new SceneTree({ registry: m0Registry() }).instantiate(structuredClone(STAGE_DOC));
}

/** The renderer to ask for: 'webgpu', 'webgl' or 'auto' (WebGPU where the page has an adapter, else WebGL). */
export function rendererChoice(value) {
  return value === 'webgpu' || value === 'webgl' ? value : 'auto';
}

// the accent colour, for lines drawn over the model
function tokenAccent() {
  try { return getComputedStyle(document.documentElement).getPropertyValue('--c-accent').trim() || 0x2f6fed; } catch { return 0x2f6fed; }
}

// the closet item a mesh belongs to: the mark prepareItemModel leaves on its node (extras.vrmxaFit,
// which three's loader puts in userData), on the mesh or on the group above it
function itemOf(o) {
  for (let p = o; p; p = p.parent) if (p.userData?.vrmxaFit?.item) return p.userData.vrmxaFit.item;
  return null;
}
function itemMeshes(root, ids) {
  const want = new Set(ids);
  const out = [];
  root.traverse((o) => { if (o.isMesh && want.has(itemOf(o))) out.push(o); });
  return out;
}

/**
 * Make a stage in `host` (an element): resolves once its renderer is ready (a WebGPURenderer needs `await init()`).
 * `renderer`: 'auto' (default), 'webgpu' or 'webgl'. `onLost(message)`: the GPU was lost and the stage couldn't draw
 * again (it tries once, on the same canvas and backend, as the engine's editor does).
 */
export async function createStage(host, { fov = STAGE_FOV, onFrame, renderer: choice = 'auto', onLost } = {}) {
  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  host.appendChild(canvas);

  let rh = await RenderHost.create({ canvas, backend: rendererChoice(choice) });
  let gpuErrors = 0;
  // node materials (WebGPU, and three's WebGL2 fallback after a lost device) take the reveal's TSL path
  const nodesFor = async (h) => (h.renderer.isWebGPURenderer ? { ...(await import('three/tsl')), MeshBasicNodeMaterial: (await import('three/webgpu')).MeshBasicNodeMaterial } : null);
  let nodes = await nodesFor(rh);

  const tree = stageTree();
  const keyNode = tree.find('key');
  const stage = tree.find('stage').object3d;
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.01, 100);
  camera.position.set(0, 1, 6);
  function adopt(h) {
    rh = h;
    rh.interpolate = false; // nothing steps: the tree is drawn as it is
    rh.camera = camera;
    rh.renderer.setClearColor?.(0x000000, 0);
    if (rh.tree !== tree) rh.attach(tree);
    // WebGPU errors nothing else catches (a validation error is only logged): counted, so the probe's state can say so
    rh.renderer.backend?.device?.addEventListener?.('uncapturederror', () => { gpuErrors++; });
  }
  adopt(rh);
  rh.onLost = (lost) => recover(lost);

  // A colour as it should show: WebGLRenderer draws a material marked toneMapped: false as it is; three r187's
  // WebGPURenderer tone-maps the whole frame (any material), so there the colour goes in pre-compensated (tonemap.js).
  const shown = (c) => { const color = new THREE.Color(c); return rh.renderer.isWebGPURenderer ? untone(color) : color; };
  // the reveal, with `slow` (a factor) stretching its duration for screenshots (settings.revealSlow). Drawn normally (the
  // light look) its colours go in as they should show; the dark look's additive glow is a sum, tone-mapped as a sum on
  // WebGPU, so its colours go in as they are (pre-compensating a light colour, near 1 in a channel, blows it to white)
  const reveal = (obj, { slow = 1, ...o } = {}) => {
    const exact = o.blending === 'normal';
    const look = { ...o, ...(exact && o.wireColor != null ? { wireColor: shown(o.wireColor) } : {}), ...(exact && o.bandColor != null ? { bandColor: shown(o.bandColor) } : {}) };
    return playReveal(obj, { renderer: rh.renderer, nodes, ...(slow !== 1 ? { ...look, duration: revealDuration(o.kind) * slow } : look) });
  };

  const rings = new THREE.Group();
  rings.name = 'floor-rings';
  const ringMaterial = new THREE.LineBasicMaterial({ color: 0xc3cad6, transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false });
  stage.add(rings);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = true;
  controls.minDistance = 0.15;
  controls.maxDistance = 20;
  let moved = false;
  const onStart = () => { moved = true; };
  controls.addEventListener('start', onStart);

  let disposed = false;
  const state = { vrm: null, root: null, box: null, head: null, eyes: null, framing: 'body', view: 'front', live: null, lost: null };
  // motion (PRD ANI-5): a mixer on the VRM playing one clip, or a still pose. Clips target the normalized
  // bones; each frame runs mixer.update, then the still pose (only when nothing plays), then vrm.update
  // (normalized → raw, gaze, expressions, constraints, springs), as the vrm skill orders it.
  const motion = { pose: 'relaxed', mixer: null, action: null, key: null, anim: null, loop: true, rate: 1, paused: false, want: null, onEnd: null, cache: new Map() };
  const v3 = new THREE.Vector3();
  const Z = new THREE.Vector3(0, 0, 1);

  // The key light: the node stands at `target`, its +Z towards the light's offset from the camera's direction (the light
  // shines along the node's -Z), so the side and the back are lit the way the front is.
  function aimLight(target, toCamera) {
    const off = keyLightOffset([toCamera.x, toCamera.y, toCamera.z]);
    const o = keyNode.object3d;
    o.position.copy(target);
    o.quaternion.setFromUnitVectors(Z, new THREE.Vector3(off[0], off[1], off[2]).normalize());
    o.updateMatrixWorld(true);
  }
  function lightExtent() {
    if (!state.box) return;
    const size = Math.max(state.box.max[0] - state.box.min[0], state.box.max[1] - state.box.min[1], state.box.max[2] - state.box.min[2]);
    const extent = Math.max(0.5, +(size * 0.75).toFixed(2));
    if (keyNode.props.shadowExtent !== extent) keyNode.props = { ...keyNode.props, shadowExtent: extent };
  }

  function buildRings() {
    for (const c of rings.children) c.geometry.dispose();
    rings.clear();
    if (!state.box) return;
    const height = state.box.max[1] - state.box.min[1];
    for (const r of ringRadii(height)) {
      const pts = [];
      // a closed Line, not a LineLoop: r187's WebGPURenderer draws no LineLoop ("not supported")
      for (let i = 0; i <= 96; i++) { const a = (i / 96) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)); }
      rings.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ringMaterial));
    }
    const cx = (state.box.min[0] + state.box.max[0]) / 2, cz = (state.box.min[2] + state.box.max[2]) / 2;
    rings.position.set(cx, state.box.min[1], cz);
  }

  function frame() {
    if (!state.box) return;
    const box = state.framing === 'body' && state.motionBox ? state.motionBox : state.box;
    const cam = cameraFor({ box, head: state.head, eyes: state.eyes }, state.framing, state.view, camera.fov);
    controls.target.fromArray(cam.target);
    camera.position.fromArray(cam.position);
    camera.near = Math.max(cam.distance / 200, 0.005);
    camera.far = cam.distance * 40;
    camera.updateProjectionMatrix();
    controls.update();
    moved = false;
  }

  function resize() {
    if (capturing) return;
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    rh.resize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!moved) frame(); // keep the design's placement until the person turns or zooms
  }
  const ro = new ResizeObserver(resize);
  let capturing = false; // a picture is being taken: the loop doesn't draw meanwhile (it resizes the drawing buffer)
  ro.observe(host);
  resize();

  // Timer replaces the deprecated Clock (three r183); connect() keeps a hidden page from
  // returning one huge delta when it is shown again.
  const timer = new THREE.Timer();
  timer.connect(document);
  let raf = 0;
  let frames = 0;
  function step(dt) {
    controls.update();
    v3.copy(camera.position).sub(controls.target).normalize();
    aimLight(controls.target, v3);
    if (motion.mixer && motion.action) {
      motion.mixer.update(motion.paused ? 0 : dt * motion.rate);
      if (!motion.loop && !motion.paused && motion.action.time >= motion.anim.duration - 1e-4) { motion.paused = true; motion.onEnd?.(); }
    }
    state.vrm?.update(dt);
    state.live?.step(dt);
  }
  function loop(now) {
    raf = requestAnimationFrame(loop);
    timer.update(now);
    const dt = Math.min(timer.getDelta(), 0.05);
    if (capturing || rh.lost) return;
    step(dt);
    rh.render(1, false);
    frames++;
    onFrame?.(frames);
  }
  loop();

  // The GPU device (or WebGL context) was lost (M6 W6's case: WebKit kills its GPU process when a Metal command buffer
  // fails). The stage makes a host in its place on the same canvas and backend, as the engine's editor does (OrbitControls
  // listen on the canvas), with the same tree; a WebGL context must be restored by the browser first.
  let recovering = false;
  async function recover(lost) {
    if (recovering || disposed) return;
    recovering = true;
    console.warn(`[stage] the GPU was lost (${lost.api}: ${lost.reason ?? 'no reason'}: ${lost.message}); drawing again`);
    try {
      const old = rh;
      if (old.backend === 'webgl') await contextRestored(canvas, 15000);
      const next = await RenderHost.replace(old, { canvas, backends: [old.backend === 'webgl' ? 'webgl' : 'webgpu'] });
      if (disposed) { next.dispose(); return; }
      adopt(next);
      nodes = await nodesFor(next);
      state.lost = null;
      resize();
    } catch (e) {
      state.lost = `The GPU was lost and the stage couldn't draw again (${e?.message ?? e}). Close the window and open it again.`;
      onLost?.(state.lost);
    } finally { recovering = false; }
    // set once the flag is down: a host lost again while being made calls this at once, and recovers again
    if (!state.lost && !disposed) rh.onLost = (l) => recover(l);
  }

  function stopMotion() {
    if (state.motionBox) { state.motionBox = null; if (!moved) frame(); }
    if (motion.mixer) { motion.mixer.stopAllAction(); if (state.vrm) motion.mixer.uncacheRoot(state.vrm.scene); }
    motion.mixer = null; motion.action = null; motion.anim = null;
  }
  // the still pose on the normalized bones: relaxed arms (the design's), or the T-pose
  function stillPose(pose) {
    const h = state.vrm?.humanoid;
    if (!h) return;
    h.resetNormalizedPose();
    if (pose !== 'tpose') for (const [bone, z] of RELAXED) { const n = h.getNormalizedBoneNode(bone); if (n) n.rotation.z = z; }
  }
  async function vrmAnimationOf(key, bytes) {
    if (motion.cache.has(key)) return motion.cache.get(key);
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const gltf = await loader.parseAsync(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), '');
    const anim = gltf.userData.vrmAnimations?.[0];
    if (!anim) throw new Error('not a VRM animation');
    if (motion.cache.size > 24) motion.cache.delete(motion.cache.keys().next().value);
    motion.cache.set(key, anim);
    return anim;
  }
  // start the wanted clip on the model shown (again after the model was rebuilt), keeping its time
  function startMotion(time = 0) {
    stopMotion();
    const w = motion.want;
    if (!w || !state.vrm) { stillPose(motion.pose); return; }
    const vrm = state.vrm;
    if (w.anim.lookAtTrack && vrm.lookAt && !vrm.scene.getObjectByName('VRMLookAtQuaternionProxy')) {
      const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
      proxy.name = 'VRMLookAtQuaternionProxy';
      vrm.scene.add(proxy);
    }
    stillPose('tpose'); // bones the clip doesn't move rest in the T-pose, as any player shows them
    const clip = createVRMAnimationClip(w.anim, vrm);
    motion.mixer = new THREE.AnimationMixer(vrm.scene);
    motion.action = motion.mixer.clipAction(clip);
    motion.action.setLoop(motion.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    motion.action.clampWhenFinished = true;
    motion.action.play();
    motion.anim = clip;
    // the stage frames everything the clip reaches (arms up, a jump), sampled at 13 moments, until the person turns it
    const b = new THREE.Box3(new THREE.Vector3().fromArray(state.box.min), new THREE.Vector3().fromArray(state.box.max));
    const v = new THREE.Vector3(), pad = new THREE.Vector3(0.08, 0.08, 0.08);
    for (let k = 0; k <= 12; k++) {
      motion.action.time = (clip.duration * k) / 12;
      motion.mixer.update(0);
      vrm.humanoid.update();
      vrm.scene.updateMatrixWorld(true);
      for (const name of Object.keys(vrm.humanoid.humanBones)) { const n = vrm.humanoid.getRawBoneNode(name); if (n) { n.getWorldPosition(v); b.expandByPoint(v.clone().add(pad)); b.expandByPoint(v.clone().sub(pad)); } }
    }
    state.motionBox = { min: b.min.toArray(), max: b.max.toArray() };
    if (!moved) frame();
    motion.action.time = Math.min(time, clip.duration);
    motion.mixer.update(0);
    vrm.update(0);
    vrm.springBoneManager?.reset(); // a jump to another pose: the springs start from it
  }

  function removeModel() {
    stopMotion();
    state.reveal?.cancel(); // the reveal restores the materials first, then they are disposed
    state.reveal = null;
    state.live?.dispose();
    state.live = null;
    if (!state.root) return;
    stage.remove(state.root);
    VRMUtils.deepDispose(state.root);
    state.vrm = null;
    state.root = null;
  }

  /** Put `root` on layer 1, which the stage's camera doesn't draw; restore() puts each object back as it was. */
  function hideFromCamera(root) {
    const saved = new Map();
    root.traverse((o) => { saved.set(o, o.layers.mask); o.layers.set(1); });
    return { restore() { root.traverse((o) => { if (saved.has(o)) o.layers.mask = saved.get(o); else o.layers.set(0); }); } };
  }

  /**
   * Compile everything in the stage's scene with its lights, whatever layer it is on: the render host's warmUp
   * (AB-A-0335), which compiles through a copy of the view camera with every layer on (r187's compileAsync, like render,
   * skips what the camera's layers don't take). Its second step, a WebGPU draw into a target nobody sees, is left off
   * (`draw: false`): in a cold WKWebView it added 7 s before Spec or Mira showed and 10 s more for the reveal's
   * materials, and the first frame after it still took the same 2.4 s (the studio's measurements, 2026-11-26).
   * Best effort: a failure leaves it to the first draw. → ms
   */
  let compiling = null; // the compile in flight: dispose() lets the renderer go only after it (its pipelines need it)
  // `wait`: give up waiting after that long and show the model anyway (a page WebKit keeps hidden may never finish)
  async function compileAll(wait = Infinity) {
    const t0 = performance.now();
    const job = rh.warmUp(rh.scene, { camera, draw: false }).catch((e) => { if (!disposed) console.info('[stage] compile:', e?.message ?? e); });
    compiling = job;
    job.finally(() => { if (compiling === job) compiling = null; });
    let late = false;
    await (Number.isFinite(wait) ? Promise.race([job, new Promise((res) => setTimeout(() => { late = true; res(); }, wait))]) : job);
    if (late) console.info(`[stage] compiling took more than ${wait} ms: shown before it finished`);
    return Math.round(performance.now() - t0);
  }

  // A skinned mesh's WebGPU bone buffer is sized for its skeleton when its material is built. Live edits can bind another
  // one (Spec-fit gives a fitted garment the body's wider skeleton, FITTING.md §5.6) or swap its skin attributes after
  // that: its materials are then rebuilt (needsUpdate), or every bone write is rejected. Not needed on WebGL.
  const skins = new WeakMap(); // mesh -> { skeleton, bones, skinIndex, skinWeight } it was built with
  const skinKey = (o) => ({ skeleton: o.skeleton, bones: o.skeleton?.bones.length ?? 0, skinIndex: o.geometry.attributes.skinIndex, skinWeight: o.geometry.attributes.skinWeight });
  function noteSkins(root) { root?.traverse((o) => { if (o.isSkinnedMesh) skins.set(o, skinKey(o)); }); }
  function refreshSkins() {
    if (!rh.renderer.isWebGPURenderer || !state.root) return;
    state.root.traverse((o) => {
      if (!o.isSkinnedMesh || !skins.has(o)) return;
      const was = skins.get(o), now = skinKey(o);
      if (was.skeleton === now.skeleton && was.bones === now.bones && was.skinIndex === now.skinIndex && was.skinWeight === now.skinWeight) return;
      for (const m of [].concat(o.material)) if (m) m.needsUpdate = true;
      skins.set(o, now);
    });
  }

  /** The build-up reveal for a model just loaded (design §7.1), paused: the whole model, the items put on, or the hair. */
  function makeReveal(root, look, part) {
    let parts = null;
    if (part?.items) parts = itemMeshes(root, part.items); // only the items put on build up, each mesh on its own
    else if (part === 'hair') { parts = []; root.traverse((o) => { if (o.isMesh && (Array.isArray(o.material) ? o.material : [o.material]).some(isHairMaterial)) parts.push(o); }); }
    if (!parts) return reveal(root, { kind: 'model', autoplay: false, ...look });
    const handles = parts.map((o) => reveal(o, { kind: 'item', autoplay: false, ...look }));
    return handles.length ? { finished: Promise.all(handles.map((h) => h.finished)), cancel: () => handles.forEach((h) => h.cancel()), play: () => handles.forEach((h) => h.play()) } : null;
  }

  /** Compile what the stage shows now (an 'out' reveal's cut and wire on parts that stay drawn: it starts whole). */
  async function compileShown() {
    try { await rh.warmUp(rh.scene, { camera, draw: false }); } catch { /* compiled on first draw instead */ }
  }

  // one picture at a time: each waits for the one before (a WebGPU readback is asynchronous)
  let pictures = Promise.resolve();

  const api = {
    get renderer() { return rh.renderer; },
    get scene() { return rh.scene; },
    camera, controls,
    /** The render host (@vrmxg/render), and which backend it draws on: 'webgpu', 'webgl' or 'webgl-fallback'. */
    get host() { return rh; },
    get backend() { return rh.backend; },
    get lost() { return state.lost; },
    /** WebGPU errors the device reported and nothing caught (validation errors), since the stage was made. */
    get gpuErrors() { return gpuErrors; },
    get frames() { return frames; },
    get model() { return state.vrm || state.root; },
    /** What the stage hangs its model and its aids under (the tree's `stage` node). */
    stage,
    /** The build-up reveal (@stage-effects) on this stage's renderer and materials (TSL on node materials). */
    reveal: (obj, o = {}) => reveal(obj, o),
    /** Compile everything on the stage, whatever layer it is on (see compileAll). → ms */
    compile: () => compileAll(),

    /** Parse a .vrm (or .glb) from its bytes and show it. Resolves with what was found.
     *  With `reveal` ({ wireColor, bandColor, blending }), it builds up from the floor (DES-10);
     *  the result's `finished` resolves when that is over. */
    async load(bytes, { reveal: revealLook, revealPart = null, live = false } = {}) {
      const loader = new GLTFLoader();
      // MToon as the engine loads it: the render host's material class (MToonNodeMaterial on WebGPU, patched on the
      // engine's install), else three-vrm's MToonMaterial (WebGL); @vrmxg/character's parseVRM does the same
      const mt = rh.mtoonMaterial;
      loader.register((parser) => new VRMLoaderPlugin(parser, mt ? { mtoonMaterialPlugin: new MToonMaterialLoaderPlugin(parser, { materialType: mt }) } : undefined));
      const gltf = await loader.parseAsync(bytes, '');
      if (disposed) { VRMUtils.deepDispose(gltf.scene); return null; }
      const vrm = gltf.userData.vrm || null;
      removeModel();
      let root = gltf.scene;
      if (vrm) {
        VRMUtils.removeUnnecessaryVertices(vrm.scene);
        VRMUtils.combineSkeletons(vrm.scene);
        VRMUtils.rotateVRM0(vrm); // a 0.x model faces the other way
        for (const [bone, z] of RELAXED) { const n = vrm.humanoid?.getNormalizedBoneNode(bone); if (n) n.rotation.z = z; }
        if (motion.pose === 'tpose') vrm.humanoid?.resetNormalizedPose();
        vrm.update(0);
        root = vrm.scene;
      }
      // which primitive of the file each mesh draws ("mesh/primitive", the importer's piece ids), and which
      // file node each object is (live edits give a Spec-fitted garment the body's bones by node, FITTING.md §5.6)
      root.traverse((o) => {
        const a = gltf.parser.associations.get(o);
        if (o.isMesh && a && a.meshes !== undefined) o.userData.piece = `${a.meshes}/${a.primitives ?? 0}`;
        if (a && a.nodes !== undefined) o.userData.node = a.nodes;
        // as the engine draws a character: never culled (skinned bounds lag the pose), casting and taking shadows
        if (o.isMesh) { o.frustumCulled = false; o.castShadow = true; o.receiveShadow = true; }
      });
      stage.add(root);
      root.updateMatrixWorld(true);
      state.vrm = vrm;
      state.root = root;
      // a character: its edits are applied to this model live (APP-6), from the file's own facts
      if (live && vrm) {
        try { state.live = createLiveEdits(vrm, parseGlb(new Uint8Array(bytes))); } catch (e) { console.info('[stage] live edits unavailable:', e.message || e); }
      }
      const box = new THREE.Box3().setFromObject(root);
      state.box = { min: box.min.toArray(), max: box.max.toArray() };
      const head = vrm?.humanoid?.getRawBoneNode('head');
      state.head = head ? head.getWorldPosition(new THREE.Vector3()).toArray() : null;
      // the eyes' centres (the iris), for the one-eye framings: the face's landmarks, placed from the head bone as it
      // stands now, so a body edit that moves the head moves them too
      const lm = state.live?.landmarks, hf = state.live?.frame;
      state.eyes = state.head && lm?.eyeL && hf ? (() => {
        const at = (p) => [0, 1, 2].map((i) => state.head[i] + p[i] - hf.world[12 + i]);
        return { left: at(lm.eyeL), right: at(lm.eyeR) };
      })() : null;
      buildRings();
      lightExtent();
      frame();
      if (motion.want && vrm) startMotion(motion.resumeAt ?? 0); // what was playing plays on the rebuilt model
      // Shown only once its materials are compiled. WebKit's WebGPU compiles a model's MToon pipelines the first time it
      // sees them for seconds (10-12 s measured for Spec and Mira, 0.13-0.18 s once cached), which would stall the stage
      // and eat the reveal. Meanwhile it is on layer 1, which the stage's camera doesn't draw. Compiling waits one task:
      // the caller applies the character's edits as soon as this resolves, and those can give a Spec-fitted garment the
      // body's wider skeleton and new skin attributes (FITTING.md §5.6), which on WebGPU must be in place before its
      // first compile (its bone buffer is sized then). Then the reveal is made (paused, so the cut and the wire it adds
      // compile too, before its clock runs) and played.
      const hidden = hideFromCamera(root);
      const ready = (async () => {
        await new Promise((res) => setTimeout(res, 0));
        if (disposed || state.root !== root) return null;
        noteSkins(root); // the skeletons this compile sizes each skinned mesh's bone buffer for
        const compileMs = await compileAll(COMPILE_WAIT_MS);
        if (disposed || state.root !== root) return null;
        const r = revealLook ? makeReveal(root, revealLook, revealPart) : null;
        state.reveal = r;
        const revealCompileMs = r ? await compileAll(COMPILE_WAIT_MS) : 0;
        if (disposed || state.root !== root) return null;
        hidden.restore();
        refreshSkins(); // an edit made while it compiled (a slider moved meanwhile)
        r?.play();
        console.debug(`[stage] compiled the model's materials in ${compileMs} ms and the reveal's in ${revealCompileMs} ms (${rh.backend})`);
        return { compileMs, revealCompileMs, reveal: r };
      })();
      state.ready = ready;
      const meta = vrm?.meta || {};
      return {
        // compiled and shown (with the reveal playing, if any) → { compileMs, revealCompileMs } or null if superseded
        ready: ready.then((x) => (x ? { compileMs: x.compileMs, revealCompileMs: x.revealCompileMs } : null)),
        // the reveal over (or, without one, shown)
        finished: ready.then((x) => (x?.reveal ? x.reveal.finished : undefined)),
        isVrm: !!vrm, version: meta.metaVersion === '0' ? '0.x' : vrm ? '1.0' : null, title: meta.name || meta.title || null, height: +(box.max.y - box.min.y).toFixed(3), backend: rh.backend,
      };
    },

    /** Apply a character's edits (readEdits(doc).edits) to the model shown, and the lift of worn shoes. Never reloads it. */
    applyEdits(edits, { lift = 0 } = {}) {
      if (!state.live || !edits) return false;
      state.live.apply(edits, { lift });
      refreshSkins();
      return true;
    },
    /**
     * Finished textures from the layered editors, by material name ({ [name]: { width, height, data } }), and the
     * materials to hide (an eye state's hidden targets): the stage's call to replace a texture's pixels live (VRMXA
     * §6.0, §6.1; PRD TEX-7). Called again with new pixels, it updates the same textures. Never reloads.
     */
    showTextures(pictures = {}, { hide = [] } = {}) {
      if (!state.live) return false;
      state.live.textures(pictures, { hide });
      return true;
    },
    /** One material's texture, live, leaving the others (a texture being painted, TEX-7). null puts back what showTextures gave it. */
    updateTexture(name, picture) {
      if (!state.live) return false;
      state.live.texture(name, picture || null);
      return true;
    },
    /** The fine-tuning of worn items ({ itemId: adjust }), live (CLO-7). Never reloads. */
    applyFitting(adjusts) {
      if (!state.live) return false;
      state.live.fit(adjusts || {});
      refreshSkins();
      return true;
    },
    /** Spec-fit's result for this model (fit/worn.js fitWorn's `accessors`), or null to go back to the merged shape. Never reloads. */
    applySpecFit(accessors) {
      if (!state.live) return false;
      state.live.specFit(accessors || null);
      refreshSkins();
      return true;
    },
    /**
     * The ease heat map (FITTING.md §10 step 2): `byAccessor` (Map: the merged model's POSITION accessor →
     * ease per vertex of that list, metres) colours those meshes from tight (red) through 3 mm (amber) to
     * loose (2 cm, blue); null takes the colours away (stage/heat.js).
     */
    setHeatMap(byAccessor) {
      if (!state.root) return false;
      heat.clear(state.root);
      if (byAccessor?.size) heat.show(state.root, byAccessor, state.live, { untoned: rh.renderer.isWebGPURenderer });
      return true;
    },
    /** Take items apart (the reveal backwards, design §7.1) before the model is rebuilt without them. Resolves when done. */
    revealOut(ids, look = {}) {
      if (!state.root || !ids?.length) return Promise.resolve();
      const parts = itemMeshes(state.root, ids);
      if (!parts.length) return Promise.resolve();
      state.reveal?.cancel();
      const handles = parts.map((o) => reveal(o, { kind: 'item', direction: 'out', autoplay: false, ...look }));
      const r = { finished: Promise.all(handles.map((h) => h.finished)), cancel: () => handles.forEach((h) => h.cancel()), play: () => handles.forEach((h) => h.play()) };
      state.reveal = r;
      // its cut and wire compiled first (the parts stay on the stage meanwhile: an 'out' reveal starts whole), then played
      return compileShown().then(() => { if (state.reveal === r) r.play(); return r.finished; });
    },
    /** The ids of the items whose meshes the model shows (merged with their marks). */
    shownItems() {
      const ids = new Set();
      state.root?.traverse((o) => { const id = itemOf(o); if (id && o.isMesh) ids.add(id); });
      return [...ids];
    },
    get live() { return state.live; },

    /**
     * Pick out pieces of the model (the importer's panel 2): `ids` are "mesh/primitive"; the pieces are
     * tinted in the accent, and with `only` everything else is hidden. Empty ids clear it.
     */
    highlightPieces(ids = [], { only = false, color = tokenAccent() } = {}) {
      for (const o of state.overlays || []) { o.removeFromParent(); o.material.dispose(); }
      state.overlays = [];
      if (!state.root) return 0;
      const want = new Set(ids);
      const meshes = [];
      state.root.traverse((o) => { if (o.isMesh && o.userData.piece && !o.userData.overlay) meshes.push(o); });
      let n = 0;
      for (const o of meshes) {
        const hit = want.has(o.userData.piece);
        o.visible = !only || !want.size || hit;
        if (!hit) continue;
        n++;
        const mat = new THREE.MeshBasicMaterial({ color: shown(color), transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, toneMapped: false });
        let ov;
        if (o.isSkinnedMesh) { ov = new THREE.SkinnedMesh(o.geometry, mat); ov.bind(o.skeleton, o.bindMatrix); }
        else ov = new THREE.Mesh(o.geometry, mat);
        ov.userData.overlay = true;
        ov.frustumCulled = false;
        ov.renderOrder = 10;
        o.parent.add(ov);
        ov.position.copy(o.position); ov.quaternion.copy(o.quaternion); ov.scale.copy(o.scale);
        state.overlays.push(ov);
      }
      return n;
    },
    /** The piece ("mesh/primitive") under a pointer at (clientX, clientY), or null. */
    pieceAt(clientX, clientY) {
      if (!state.root) return null;
      const rect = canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1), camera);
      const targets = [];
      state.root.traverse((o) => { if (o.isMesh && o.visible && o.userData.piece) targets.push(o); });
      for (const t of targets) if (t.isSkinnedMesh) t.computeBoundingSphere?.();
      return ray.intersectObjects(targets, false)[0]?.object.userData.piece || null;
    },

    /**
     * Place a closet item's meshes by a 4×4 (column-major, the library's placeMatrix) in the model's space,
     * live: a skinned mesh's vertices (bind space is the rest pose), a pinned mesh's node. null puts it back.
     */
    placeItem(id, matrix) {
      if (!state.root) return false;
      const M = matrix ? new THREE.Matrix4().fromArray(matrix) : null;
      for (const o of itemMeshes(state.root, [id])) {
        if (o.userData.overlay) continue;
        if (o.isSkinnedMesh) {
          const pos = o.geometry.attributes.position, nor = o.geometry.attributes.normal;
          o.userData.basePos ||= pos.array.slice();
          if (nor) o.userData.baseNor ||= nor.array.slice();
          const v = new THREE.Vector3(), n3 = M ? new THREE.Matrix3().getNormalMatrix(M) : null;
          for (let i = 0; i < pos.count; i++) {
            v.fromArray(o.userData.basePos, i * 3);
            if (M) v.applyMatrix4(M);
            v.toArray(pos.array, i * 3);
            if (nor) { v.fromArray(o.userData.baseNor, i * 3); if (n3) v.applyMatrix3(n3).normalize(); v.toArray(nor.array, i * 3); }
          }
          pos.needsUpdate = true;
          if (nor) nor.needsUpdate = true;
          o.geometry.computeBoundingSphere();
        } else {
          o.updateWorldMatrix(true, false);
          o.userData.baseWorld ||= o.matrixWorld.clone();
          o.userData.baseLocal ||= o.matrix.clone();
          if (!M) { o.matrix.copy(o.userData.baseLocal); o.matrix.decompose(o.position, o.quaternion, o.scale); continue; }
          const parentInv = o.parent.matrixWorld.clone().invert();
          const local = parentInv.multiply(M.clone().multiply(o.userData.baseWorld));
          local.decompose(o.position, o.quaternion, o.scale);
        }
      }
      return true;
    },
    /**
     * Handles on the stage (the importer's panel 3): move, turn or size a proxy at `centre`, starting from
     * `place` ({ move, turn (degrees), size }). onChange(place) while dragging, onCommit(place) when let go.
     * null removes them. three's TransformControls, as the engine's editor uses them, on either backend.
     */
    setHandles(opts) {
      // TransformControls is a Controls, not an Object3D (three r169): its gizmo is getHelper()
      if (state.handles) { state.handles.detach(); stage.remove(state.handles.getHelper()); state.handles.dispose(); stage.remove(state.proxy); state.handles = null; }
      if (!opts) return;
      const proxy = new THREE.Object3D();
      const tc = new TransformControls(camera, canvas);
      const set = (place) => {
        proxy.position.set(opts.centre[0] + place.move[0], opts.centre[1] + place.move[1], opts.centre[2] + place.move[2]);
        proxy.rotation.set(...place.turn.map((d) => THREE.MathUtils.degToRad(d)), 'XYZ');
        proxy.scale.setScalar(place.size);
      };
      set(opts.place);
      const read = () => ({
        move: [0, 1, 2].map((a) => Math.round((proxy.position.getComponent(a) - opts.centre[a]) * 1e5) / 1e5),
        turn: ['x', 'y', 'z'].map((k) => Math.round(THREE.MathUtils.radToDeg(proxy.rotation[k]) * 100) / 100),
        size: Math.round(proxy.scale.x * 1e4) / 1e4,
      });
      tc.setMode(opts.mode === 'turn' ? 'rotate' : opts.mode === 'size' ? 'scale' : 'translate');
      tc.setSize(0.8);
      tc.addEventListener('dragging-changed', (e) => { controls.enabled = !e.value; if (!e.value) opts.onCommit?.(read()); });
      tc.addEventListener('objectChange', () => {
        if (tc.mode === 'scale') { const k = tc.axis && tc.axis.length === 1 ? proxy.scale[tc.axis.toLowerCase()] : proxy.scale.x; proxy.scale.setScalar(Math.min(2, Math.max(0.5, k))); }
        opts.onChange?.(read());
      });
      stage.add(proxy);
      tc.attach(proxy);
      stage.add(tc.getHelper());
      state.handles = tc;
      state.proxy = proxy;
      state.handlesSet = set;
    },
    /** Move the handles to a place typed in the panel (no events). */
    setHandlesPlace(place) { state.handlesSet?.(place); },

    // ---- motion (PRD ANI-5) ----
    /**
     * Play a clip (.vrma bytes, cached by `key`) on the model as it is dressed: loop, rate, from `time`.
     * `onEnd` is called when a clip that doesn't loop reaches its end (it holds its last pose).
     */
    async play({ key, bytes, loop = true, rate = 1, time = 0, paused = false, onEnd = null }) {
      const anim = await vrmAnimationOf(key, bytes);
      motion.want = { key, anim };
      motion.key = key; motion.loop = !!loop; motion.rate = rate; motion.paused = !!paused; motion.onEnd = onEnd;
      motion.resumeAt = time;
      startMotion(time);
      return { key, duration: anim.duration };
    },
    /** A still pose instead: 'relaxed' (arms down, the design's) or 'tpose'. */
    setPose(pose = 'relaxed') {
      motion.pose = pose === 'tpose' ? 'tpose' : 'relaxed';
      motion.want = null; motion.key = null;
      stopMotion();
      stillPose(motion.pose);
      state.vrm?.update(0);
      state.vrm?.springBoneManager?.reset();
    },
    pause(on = true) { motion.paused = !!on; if (!on && motion.action && !motion.loop && motion.action.time >= motion.anim.duration - 1e-4) motion.action.time = 0; },
    /** Go to a time in the clip (seconds). The springs start again from that pose. */
    seek(t) {
      if (!motion.action) return 0;
      motion.action.time = Math.max(0, Math.min(t, motion.anim.duration));
      motion.mixer.update(0);
      state.vrm?.update(0);
      state.vrm?.springBoneManager?.reset();
      return motion.action.time;
    },
    setLoop(on) { motion.loop = !!on; motion.action?.setLoop(on ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); },
    setRate(r) { motion.rate = Math.max(0.05, Math.min(4, +r || 1)); },
    /** What plays: { key, time, duration, playing, loop, rate, pose } */
    playback() {
      if (motion.action) motion.resumeAt = motion.action.time;
      return { key: motion.key, time: motion.action ? +motion.action.time.toFixed(3) : 0, duration: motion.anim ? +motion.anim.duration.toFixed(3) : 0, playing: !!motion.action && !motion.paused, loop: motion.loop, rate: motion.rate, pose: motion.key ? 'clip' : motion.pose };
    },
    /**
     * The figure as it is dressed, for the clip checker and the corrections (anim/rig.js makeRig): every humanoid
     * bone's place in the T-pose with the edits and the shoes' lift applied (the raw bones the mesh follows),
     * and the hips height three-vrm scales a clip's hips by. → { restWorld, scaleHeight } or null
     */
    figure() {
      const vrm = state.vrm, h = vrm?.humanoid;
      if (!h) return null;
      const saved = h.getNormalizedPose();
      h.resetNormalizedPose();
      h.update();
      vrm.scene.updateMatrixWorld(true);
      const restWorld = {};
      const v = new THREE.Vector3();
      for (const b of Object.keys(h.humanBones)) { const n = h.getRawBoneNode(b); if (n) restWorld[b] = n.getWorldPosition(v).toArray().map((x) => +x.toFixed(5)); }
      h.setNormalizedPose(saved);
      h.update();
      vrm.scene.updateMatrixWorld(true);
      return { restWorld, scaleHeight: h.normalizedRestPose.hips.position[1] };
    },

    /** A picture of the model from the front, framed on the bust: PNG bytes (CHR-10). Resolves (both backends read back asynchronously). */
    thumbnail(size = 512) { return this.picture({ size, framing: 'bust', view: 'front' }); },

    /**
     * A picture of the model as a PNG (MCP-5: an agent sees what it fitted): from the front, side or back, framed on
     * the body, the bust, or one item's meshes (`item`: its id), without the floor rings. Drawn by the render host at
     * `size` and read back through @vrmxg/export (captureStill: WebGL reads the drawing buffer, WebGPU maps its output
     * target). → a promise of PNG bytes, or of null
     */
    picture(o = {}) {
      const next = pictures.then(() => takePicture(o));
      pictures = next.catch(() => {});
      return next;
    },

    /**
     * Where a pointer at (clientX, clientY) touches the model, as a point in the head bone's space
     * (EDITS.md §6: strokes are kept there), lifted `lift` metres off the surface. Off the model, the
     * point is on a plane facing the camera through `plane` (the last point that touched), so a
     * stroke can run on past the head as hair does. → [x, y, z] or null.
     */
    pointOnHead(clientX, clientY, { lift = 0.002, plane = null } = {}) {
      if (!state.root || !state.live) return null;
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, camera);
      const targets = [];
      state.root.traverse((o) => { if (o.isMesh && o.visible && !o.userData.vrmxaDrawnHair && !o.userData.revealWire && !o.userData.overlay) targets.push(o); });
      const hit = ray.intersectObjects(targets, false)[0];
      let p = null;
      if (hit) {
        p = hit.point.clone();
        if (hit.face) p.addScaledVector(hit.face.normal.clone().transformDirection(hit.object.matrixWorld), lift);
      } else if (plane) {
        const head = state.vrm?.humanoid?.getRawBoneNode('head');
        if (!head) return null;
        head.updateWorldMatrix(true, false);
        const at = new THREE.Vector3(...plane).applyMatrix4(head.matrixWorld);
        const n = camera.getWorldDirection(new THREE.Vector3());
        const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, at);
        p = ray.ray.intersectPlane(pl, new THREE.Vector3());
      }
      return p ? state.live.toHead(p) : null;
    },
    /** Show the stroke being drawn (head-space points) as a line over the model; null clears it. */
    drawPreview(points) {
      if (state.preview) { state.preview.removeFromParent(); state.preview.geometry.dispose(); state.preview.material.dispose(); state.preview = null; }
      const head = state.vrm?.humanoid?.getRawBoneNode('head');
      if (!points?.length || !head) return;
      const g = new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(...p)));
      state.preview = new THREE.Line(g, new THREE.LineBasicMaterial({ color: shown(tokenAccent()), depthTest: false, toneMapped: false }));
      state.preview.renderOrder = 999;
      head.add(state.preview);
    },
    /** Turning and zooming with the pointer on or off (off while drawing). */
    setOrbit(on) { controls.enabled = !!on; },

    setFraming(framing) { state.framing = framing || 'body'; frame(); },
    setView(view) { state.view = view || 'front'; frame(); },
    reframe: frame,
    setColors({ ring }) { if (ring) ringMaterial.color.copy(shown(ring)); },
    /** A colour (any THREE.Color input) as a material on this stage should take it to show as it is (see `shown`). */
    shownColor: (c) => shown(c),
    clear: removeModel,

    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      timer.dispose();
      ro.disconnect();
      controls.removeEventListener('start', onStart);
      controls.dispose();
      api.setHandles(null);
      rh.onLost = null;
      canvas.remove();
      // a compile still in flight (a screen left while its model compiled) makes pipelines from these materials on this
      // renderer: the GPU side goes after it, or the dead renderer reports each pipeline it couldn't make
      const host = rh;
      const gone = () => {
        removeModel();
        for (const c of rings.children) c.geometry.dispose();
        ringMaterial.dispose();
        host.dispose();
        if (host.renderer.isWebGLRenderer) host.renderer.forceContextLoss();
      };
      if (compiling) compiling.finally(gone); else gone();
    },
  };

  async function takePicture({ size = 768, framing = 'body', view = 'front', item = null } = {}) {
    await state.ready; // a model still compiling is on a layer the camera doesn't draw
    if (!state.box || disposed || rh.lost) return null;
    const cam = new THREE.PerspectiveCamera(camera.fov, 1, 0.01, 100);
    let box = state.box;
    // a clip may take her past the rest pose's box (arms up, a jump): frame what the posed bones reach too
    if (!item && motion.action && state.vrm?.humanoid) {
      const b = new THREE.Box3(new THREE.Vector3().fromArray(state.box.min), new THREE.Vector3().fromArray(state.box.max));
      const v = new THREE.Vector3(), pad = new THREE.Vector3(0.08, 0.08, 0.08);
      state.vrm.scene.updateMatrixWorld(true);
      for (const name of Object.keys(state.vrm.humanoid.humanBones)) { const n = state.vrm.humanoid.getRawBoneNode(name); if (n) { n.getWorldPosition(v); b.expandByPoint(v.clone().add(pad)); b.expandByPoint(v.clone().sub(pad)); } }
      box = { min: b.min.toArray(), max: b.max.toArray() };
    }
    if (item && state.root) {
      const b = new THREE.Box3();
      for (const o of itemMeshes(state.root, [item])) b.expandByObject(o);
      if (!b.isEmpty()) box = { min: b.min.toArray(), max: b.max.toArray() };
    }
    const c = cameraFor({ box, head: state.head, eyes: state.eyes }, item ? 'body' : framing, view, cam.fov);
    cam.position.fromArray(c.position);
    cam.lookAt(new THREE.Vector3().fromArray(c.target));
    cam.near = Math.max(c.distance / 200, 0.005);
    cam.far = c.distance * 40;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    capturing = true;
    const ringsWere = rings.visible;
    rings.visible = false;
    try {
      // the key light follows this camera for the picture, as it follows the stage's (the loop puts it back next frame)
      aimLight(new THREE.Vector3().fromArray(c.target), cam.position.clone().sub(new THREE.Vector3().fromArray(c.target)).normalize());
      rh.camera = cam;
      const still = await captureStill(rh, { width: size, height: size });
      return encodePng({ width: still.width, height: still.height, data: still.rgba });
    } finally {
      rh.camera = camera;
      rings.visible = ringsWere;
      capturing = false;
      resize();
    }
  }

  return api;
}

/** Resolves when the canvas has its WebGL context back (the browser restores a lost one), or rejects after `ms`. */
function contextRestored(canvas, ms) {
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (gl && !gl.isContextLost()) return Promise.resolve();
  return new Promise((ok, fail) => {
    const done = () => { clearTimeout(t); canvas.removeEventListener('webglcontextrestored', done); ok(); };
    const t = setTimeout(() => { canvas.removeEventListener('webglcontextrestored', done); fail(new Error('the WebGL context was not restored')); }, ms);
    canvas.addEventListener('webglcontextrestored', done);
  });
}
