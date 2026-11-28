// Demo: hair locks on the base model's head.
//
//   ?vrm=<url>   body model to load (default /body.vrm, served by demo/serve.mjs)
//   ?doc=<url>   hair document to load (default ./example.json); ?doc=none shows the body file as it is
//
// The page is plain ES modules. three and three-vrm come from node_modules through the import map
// in index.html; the module under test is imported from ../src.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, MToonMaterial, VRMSpringBoneJoint, VRMSpringBoneManager } from '@pixiv/three-vrm';
import { createHairBuilder, parseDocument, buildCurve } from '../src/index.js';
import { createHairObjects, exportHairGlb } from '../src/three-adapter.js';

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const canvas = $('canvas');

// ---- scene -----------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe9edf3);
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 20);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
const sun = new THREE.DirectionalLight(0xffffff, Math.PI);
sun.position.set(0.6, 1.2, 1.5);
scene.add(sun, new THREE.AmbientLight(0xffffff, 0.45));

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);

// ---- state -----------------------------------------------------------------------------------
const builder = createHairBuilder();
let vrm = null, headBone = null, ownSprings = null;
let doc = null, hair = null, objects = null, springJoints = [];
let selected = null;        // id of the selected lock or stroke
let playing = false, pendingRebuild = false, lastBuildMs = 0;
const headTarget = new THREE.Vector3(0, 1.45, 0);

const overlay = { wire: null, flash: null, flashUntil: 0, handles: [], curves: [], bones: null };
const handleGeometry = new THREE.SphereGeometry(0.0038, 16, 12);
const handleMaterial = new THREE.MeshBasicMaterial({ color: 0x2f6fde, depthTest: false, transparent: true });
const handleHot = new THREE.MeshBasicMaterial({ color: 0xff7a1a, depthTest: false, transparent: true });

const message = (text) => { $('message').textContent = text || ''; };

function findPiece(id) {
  for (const g of doc?.groups || []) {
    for (const def of g.locks || []) if (def.id === id) return { group: g, kind: 'lock', def };
    for (const def of g.strokes || []) if (def.id === id) return { group: g, kind: 'stroke', def };
  }
  return null;
}

// ---- hair --------------------------------------------------------------------------------------
function hairMaterial(group, map) {
  return new MToonMaterial({ map, shadeMultiplyTexture: map, shadeColorFactor: new THREE.Color(0.68, 0.64, 0.72), side: THREE.DoubleSide });
}

function springManager() {
  if (vrm.springBoneManager) return vrm.springBoneManager;
  ownSprings ||= new VRMSpringBoneManager();
  return ownSprings;
}
function removeSprings() {
  for (const j of springJoints) springManager().deleteJoint(j);
  springJoints = [];
}
function addSprings() {
  for (const s of hair.rig.springs) {
    for (let k = 0; k < s.joints.length - 1; k++) {
      const j = s.joints[k];
      const joint = new VRMSpringBoneJoint(objects.bones[j.joint], objects.bones[s.joints[k + 1].joint], {
        hitRadius: j.hitRadius, stiffness: j.stiffness, gravityPower: j.gravityPower, gravityDir: new THREE.Vector3(...j.gravityDir), dragForce: j.dragForce,
      }, []);
      springManager().addJoint(joint);
      joint.setInitState();
      springJoints.push(joint);
    }
  }
}

/** Build the document and put the result on the head. Returns false if the document was refused. */
function rebuild() {
  pendingRebuild = false;
  let next;
  const t0 = performance.now();
  try { next = builder.build(doc); } catch (e) { message(e.message); return false; }
  lastBuildMs = performance.now() - t0;
  const before = new Map();
  for (const g of hair?.groups || []) for (const p of g.pieces) before.set(p.id, p.mesh);
  removeSprings();
  objects?.dispose();
  hair = next;
  objects = createHairObjects(hair, headBone, { material: hairMaterial });
  addSprings();
  const rebuilt = [];
  for (const g of hair.groups) for (const p of g.pieces) if (before.get(p.id) !== p.mesh) rebuilt.push(p);
  refreshOverlays(rebuilt);
  const s = hair.stats;
  const names = s.built && rebuilt.length <= 4 ? ` (${rebuilt.map((p) => p.id).join(', ')})` : '';
  $('stats').innerHTML = `Rebuilt <b>${s.built}</b> of ${s.built + s.reused} locks and strokes${names}; ${s.reused} from the cache.<br>`
    + `${s.pieces} pieces with mirror images · ${s.vertices} vertices · ${s.triangles} triangles<br>`
    + `${s.chains} bone chains, ${s.sharedChains} of them shared by strokes · ${s.joints - 1} joints · ${lastBuildMs.toFixed(1)} ms`;
  message('');
  return true;
}

// ---- overlays (all in the head bone's own space, so they sit on the hair at rest) ----------------
function edgeLines(pieces, color, opacity) {
  const pts = [];
  for (const p of pieces) {
    const m = p.mesh, P = m.positions;
    const edge = (a, b) => pts.push(P[a * 3], P[a * 3 + 1], P[a * 3 + 2], P[b * 3], P[b * 3 + 1], P[b * 3 + 2]);
    for (let i = 0; i < m.quads.length; i += 4) for (let k = 0; k < 4; k++) edge(m.quads[i + k], m.quads[i + ((k + 1) % 4)]);
    for (let i = 0; i < m.tris.length; i += 3) for (let k = 0; k < 3; k++) edge(m.tris[i + k], m.tris[i + ((k + 1) % 3)]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: true }));
  lines.renderOrder = 5;
  return lines;
}
function drop(object) {
  if (!object) return;
  object.removeFromParent();
  object.geometry?.dispose();
  if (object.material && object.material !== handleMaterial && object.material !== handleHot) object.material.dispose();
}

function refreshOverlays(rebuilt = []) {
  drop(overlay.wire); overlay.wire = null;
  if ($('wire').checked && hair) {
    overlay.wire = edgeLines(hair.groups.flatMap((g) => g.pieces), 0x10131a, 0.55);
    headBone.add(overlay.wire);
  }
  if (rebuilt.length && rebuilt.length < hair.stats.pieces) {
    drop(overlay.flash);
    overlay.flash = edgeLines(rebuilt, 0xff7a1a, 1);
    overlay.flash.material.depthTest = false;
    overlay.flashUntil = performance.now() + 900;
    headBone.add(overlay.flash);
  }
  refreshAnchors();
}

function refreshAnchors() {
  for (const h of overlay.handles) drop(h);
  for (const c of overlay.curves) drop(c);
  overlay.handles = []; overlay.curves = [];
  const piece = selected && findPiece(selected);
  if (!piece || !$('anchors').checked || !headBone) return;
  piece.def.anchors.forEach((p, i) => {
    const h = new THREE.Mesh(handleGeometry, handleMaterial);
    h.position.set(p[0], p[1], p[2]);
    h.renderOrder = 20;
    h.userData.anchor = i;
    headBone.add(h);
    overlay.handles.push(h);
  });
  const curves = piece.kind === 'lock'
    ? piece.def.curves.map((c) => ({ pts: c.anchors.map((i) => piece.def.anchors[i]), corners: c.corners }))
    : [{ pts: piece.def.anchors, corners: piece.def.corners }];
  for (const c of curves) {
    const curve = buildCurve(c.pts, { corners: c.corners });
    const pts = [];
    for (let k = 0; k <= 48; k++) pts.push(...curve.pointAtLength((curve.length * k) / 48));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0x2f6fde, depthTest: false, transparent: true }));
    line.renderOrder = 15;
    headBone.add(line);
    overlay.curves.push(line);
  }
}

function refreshBones() {
  drop(overlay.bones); overlay.bones = null;
  if (!$('bones').checked || !objects) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((objects.bones.length - 1) * 6), 3));
  overlay.bones = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x0aa66c, depthTest: false, transparent: true }));
  overlay.bones.renderOrder = 18;
  overlay.bones.frustumCulled = false;
  scene.add(overlay.bones); // world space: follows the bones while the springs play
}
const boneA = new THREE.Vector3(), boneB = new THREE.Vector3();
function updateBones() {
  if (!overlay.bones || !objects) return;
  const attr = overlay.bones.geometry.getAttribute('position');
  if (attr.count !== (objects.bones.length - 1) * 2) { refreshBones(); return; }
  objects.bones.forEach((bone, k) => {
    if (k === 0) return;
    // a chain's first joint is drawn from its own place; later joints from their parent
    const parent = hair.rig.joints[k].parent === 0 ? bone : bone.parent;
    parent.getWorldPosition(boneA); bone.getWorldPosition(boneB);
    attr.setXYZ((k - 1) * 2, boneA.x, boneA.y, boneA.z);
    attr.setXYZ((k - 1) * 2 + 1, boneB.x, boneB.y, boneB.z);
  });
  attr.needsUpdate = true;
}

// ---- side panel --------------------------------------------------------------------------------
function refreshList() {
  const box = $('pieces');
  box.textContent = '';
  for (const g of doc?.groups || []) {
    const head = document.createElement('div');
    head.className = 'group';
    const sw = document.createElement('span');
    sw.className = 'swatch';
    const c = g.color?.root || [0.3, 0.22, 0.2];
    sw.style.background = `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`;
    head.append(sw, g.name || g.id);
    box.append(head);
    const row = (def, kind) => {
      const el = document.createElement('div');
      el.className = `piece${def.id === selected ? ' selected' : ''}`;
      el.dataset.id = def.id;
      const info = kind === 'lock' ? `${def.closed ? 'tube' : 'sheet'}, ${def.curves.length} curves` : 'stroke';
      el.innerHTML = `<span>${def.id}</span><small>${info}${def.mirror ? ', mirrored' : ''}</small>`;
      el.addEventListener('click', () => select(def.id));
      box.append(el);
    };
    for (const def of g.locks || []) row(def, 'lock');
    for (const def of g.strokes || []) row(def, 'stroke');
  }
  const piece = selected && findPiece(selected);
  $('mirror').checked = !!piece?.def.mirror;
  $('mirror').disabled = !piece;
}
function select(id) {
  selected = id;
  refreshList();
  refreshAnchors();
}

$('mirror').addEventListener('change', (e) => {
  const piece = selected && findPiece(selected);
  if (!piece) return;
  if (e.target.checked) piece.def.mirror = true; else delete piece.def.mirror;
  rebuild();
  refreshList();
});
$('wire').addEventListener('change', () => refreshOverlays());
$('anchors').addEventListener('change', refreshAnchors);
$('bones').addEventListener('change', refreshBones);
$('play').addEventListener('change', (e) => setPlaying(e.target.checked));
$('doc').addEventListener('change', (e) => loadDocument(e.target.value));
$('export').addEventListener('click', () => {
  if (!hair) return;
  setPlaying(false);
  const glb = exportHairGlb(hair, headBone, { name: 'Hair_locks' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
  a.download = 'hair-locks.glb';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

// ---- springs ---------------------------------------------------------------------------------
function setPlaying(on) {
  playing = on;
  $('play').checked = on;
  if (!vrm) return;
  if (!on) {
    for (const name of ['head', 'neck', 'chest']) vrm.humanoid.getNormalizedBoneNode(name)?.rotation.set(0, 0, 0);
    vrm.update(0);
    vrm.scene.updateMatrixWorld(true);
    springManager().reset();
  }
  // overlays drawn in rest position would not follow the swaying hair
  for (const o of [overlay.wire, overlay.flash, ...overlay.handles, ...overlay.curves]) if (o) o.visible = !on;
}

// ---- dragging an anchor --------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const dragPlane = new THREE.Plane();
let drag = null;
function setPointer(e) {
  const r = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
}
canvas.addEventListener('pointerdown', (e) => {
  if (!overlay.handles.length || playing) return;
  setPointer(e);
  // handles are small: accept a hit within 9 mm of the pointer's ray
  let best = null, bestD = 0.009;
  const p = new THREE.Vector3();
  for (const h of overlay.handles) {
    h.getWorldPosition(p);
    const d = raycaster.ray.distanceToPoint(p);
    if (d < bestD) { bestD = d; best = h; }
  }
  if (!best) return;
  best.getWorldPosition(p);
  dragPlane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), p);
  drag = { anchor: best.userData.anchor, id: selected };
  controls.enabled = false;
  canvas.setPointerCapture(e.pointerId);
  e.preventDefault();
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  setPointer(e);
  const hit = raycaster.ray.intersectPlane(dragPlane, new THREE.Vector3());
  if (!hit) return;
  moveAnchor(drag.id, drag.anchor, headBone.worldToLocal(hit).toArray());
});
const endDrag = (e) => {
  if (!drag) return;
  drag = null;
  controls.enabled = true;
  if (e.pointerId !== undefined && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

/** Move one anchor of a piece (head space, metres) and rebuild. A move the validator refuses is undone. */
function moveAnchor(id, index, position) {
  const piece = findPiece(id);
  if (!piece) return false;
  const old = piece.def.anchors[index];
  piece.def.anchors[index] = position.map((v) => Math.round(v * 10000) / 10000); // tenth of a millimetre
  if (!rebuild()) { piece.def.anchors[index] = old; return false; }
  return true;
}

// ---- loading -----------------------------------------------------------------------------------
async function loadBody(source) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = source instanceof ArrayBuffer ? await loader.parseAsync(source, '') : await loader.loadAsync(source);
  vrm = gltf.userData.vrm;
  if (!vrm) throw new Error('the file is not a VRM');
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  scene.add(vrm.scene);
  vrm.scene.updateMatrixWorld(true);
  headBone = vrm.humanoid.getRawBoneNode('head');
  headBone.getWorldPosition(headTarget);
  headTarget.y += 0.07;
  setView('front');
}

async function loadDocument(url) {
  const text = await (await fetch(url)).text();
  const parsed = parseDocument(text);
  if (!parsed.ok) { message(parsed.errors.map((e) => `${e.path}: ${e.message}`).join('; ')); return; }
  doc = parsed.document;
  const first = doc.groups.flatMap((g) => [...(g.locks || []), ...(g.strokes || [])])[0];
  selected = first?.id || null;
  rebuild();
  refreshList();
  refreshBones();
}

const VIEWS = { front: [0, 0.03, 0.95], side: [0.95, 0.03, 0.05], back: [0, 0.05, -0.95], quarter: [0.62, 0.12, 0.72], 'quarter-back': [-0.6, 0.12, -0.74], top: [0.02, 0.95, 0.25] };
function setView(name, distance = 1) {
  const v = VIEWS[name] || VIEWS.front;
  camera.position.set(headTarget.x + v[0] * distance, headTarget.y + v[1] * distance, headTarget.z + v[2] * distance);
  controls.target.copy(headTarget);
  controls.update();
}

async function start() {
  resize();
  const bodyUrl = params.get('vrm') || '/body.vrm';
  try { await loadBody(bodyUrl); } catch (e) {
    $('overlay').textContent = `Could not load ${bodyUrl}`;
    $('drop').classList.add('show');
    await new Promise((done) => $('file').addEventListener('change', async (ev) => {
      await loadBody(await ev.target.files[0].arrayBuffer());
      $('drop').classList.remove('show');
      done();
    }, { once: true }));
  }
  const docUrl = params.get('doc') || './example.json';
  if (docUrl === 'none') {
    $('overlay').textContent = `Showing ${bodyUrl} as it is (no hair document)`;
    $('stats').textContent = 'No hair document loaded.';
  } else {
    if ([...$('doc').options].some((o) => o.value === docUrl)) $('doc').value = docUrl;
    await loadDocument(docUrl);
    $('overlay').textContent = 'Drag to orbit · scroll to zoom · drag a blue anchor to edit';
  }
  window.demo.ready = true;
}

// ---- frame loop --------------------------------------------------------------------------------
const timer = new THREE.Timer(); // Clock is deprecated since three r183
timer.connect(document);
let swayTime = 0;
function frame(now) {
  timer.update(now);
  const dt = Math.min(0.05, timer.getDelta());
  if (pendingRebuild) rebuild();
  if (vrm) {
    if (playing) {
      swayTime += dt;
      const h = vrm.humanoid.getNormalizedBoneNode('head'), n = vrm.humanoid.getNormalizedBoneNode('neck'), c = vrm.humanoid.getNormalizedBoneNode('chest');
      h?.rotation.set(0.16 * Math.sin(swayTime * 2.3), 0.45 * Math.sin(swayTime * 1.5), 0.1 * Math.sin(swayTime * 1.9));
      n?.rotation.set(0.05 * Math.sin(swayTime * 2.3), 0.2 * Math.sin(swayTime * 1.5), 0);
      c?.rotation.set(0, 0.1 * Math.sin(swayTime * 0.9), 0.04 * Math.sin(swayTime * 1.1));
    }
    vrm.update(dt);
    ownSprings?.update(dt);
  }
  if (overlay.flash) {
    const left = overlay.flashUntil - performance.now();
    if (left <= 0) { drop(overlay.flash); overlay.flash = null; } else overlay.flash.material.opacity = Math.min(1, left / 500);
  }
  updateBones();
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// ---- hooks for scripted checks and screenshots ---------------------------------------------------
window.demo = {
  ready: false,
  setView, select, moveAnchor, setPlaying, rebuild,
  get stats() { return hair?.stats; },
  get document() { return doc; },
  get hair() { return hair; },
  get vrm() { return vrm; },
  check(id, value) { const el = $(id); el.checked = value; el.dispatchEvent(new Event('change')); },
  /** Where an anchor of the selected piece is on screen (CSS pixels in the page), for pointer tests. */
  anchorOnScreen(index) {
    const h = overlay.handles[index];
    if (!h) return null;
    const p = h.getWorldPosition(new THREE.Vector3()).project(camera);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
  },
  /** How far the hair's bones are from rest right now (metres, largest over all chain joints). */
  swing() {
    if (!objects) return 0;
    let worst = 0;
    const local = new THREE.Vector3();
    objects.bones.forEach((bone, k) => {
      if (k === 0) return;
      headBone.worldToLocal(bone.getWorldPosition(local));
      const rest = hair.rig.joints[k].position;
      worst = Math.max(worst, Math.hypot(local.x - rest[0], local.y - rest[1], local.z - rest[2]));
    });
    return worst;
  },
  /** Render now and save the canvas as demo/shots/<name>.png (needs the server's --shots flag). */
  async capture(name) {
    renderer.render(scene, camera);
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
    const res = await fetch(`/shots/${name}.png`, { method: 'POST', body: blob });
    return `${res.status} ${await res.text()}`;
  },
};

start().catch((e) => { $('overlay').textContent = `Error: ${e.message}`; console.error(e); });
requestAnimationFrame(frame);
