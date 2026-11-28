<script setup>
// The viewport: Spec on the studio's stage (the VRMXG render host, app/src/stage/engine.js), framed for hair, with the
// document drawn over its head (hairView.js, on overlay.js) and the tools' pointer handling:
//   draw    click on the head to place anchors one by one (Enter, Esc or a double click finishes the curve), or drag to
//           draw freehand: the stroke is fitted with anchors about every 2.5 cm (V1 places anchors by clicks; the
//           freehand stroke is ours)
//   select  click an anchor, a curve or a wall (Shift adds); drag an anchor to move it, and the selected anchors with
//           it, over the head's surface (or in the view's plane off the head)
//   move    the stage's gizmo (three's TransformControls) on the selected anchors
// Points are lifted off the head by 1.2 % of its size, as V1 does (placePoint).
import { ref, shallowRef, onMounted, onBeforeUnmount, watch } from 'vue';
import * as THREE from 'three';
import { createStage, rendererChoice } from '@/stage/engine.js';
import { hasGPU } from '@/stage/webgl.js';
import { createOverlay } from './overlay.js';
import { createHairView, pickNearest, strokeAnchors } from './hairView.js';
import { headFrame } from '../core/wall.js';
import { placeCrown, CROWN_TEMPLATE } from '../core/crown.js';
import { resample } from '../core/curve.js';
import { pointAt } from '../core/convert.js';

const props = defineProps({
  editor: { type: Object, required: true },
  tool: { type: String, default: 'select' }, // 'select' | 'draw' | 'move' | 'guide' | 'scissors' | 'twist'
  brush: { type: Object, default: () => ({ strength: 0.5, radius: 60, amount: 0.35 }) }, // the twist brush
  showWalls: { type: Boolean, default: true },
  mode: { type: String, default: 'walls' }, // 'walls' | 'mesh'
  accent: { type: String, default: '#2f6fed' },
  renderer: { type: String, default: 'auto' },
});
const emit = defineEmits(['ready', 'failed', 'converted']);

const host = ref(null);
const status = ref('Loading Spec…');
const failed = ref('');
const gl = hasGPU();
const stage = shallowRef(null);
let overlay = null, view = null, headBone = null, head = null, ro = null;
const ed = props.editor;

const v3 = new THREE.Vector3();
function toScreen(p) {
  v3.set(p[0], p[1], p[2]);
  headBone.localToWorld(v3).project(stage.value.camera);
  const r = host.value.getBoundingClientRect();
  return [r.left + ((v3.x + 1) / 2) * r.width, r.top + ((1 - v3.y) / 2) * r.height];
}
const toWorld = (p) => headBone.localToWorld(new THREE.Vector3(p[0], p[1], p[2]));
const toHead = (w) => { const l = headBone.worldToLocal(w.clone()); return [l.x, l.y, l.z]; };
const lift = () => head.scale * 0.012;
const onHead = (e, plane = null) => stage.value.pointOnHead(e.clientX, e.clientY, { lift: lift(), plane });

function render() {
  if (!view) return;
  view.render(ed.document, ed.sel, { drawing: ed.ui.drawing, showWalls: props.showWalls, mode: props.mode, roots: props.tool === 'draw' });
  emit('converted', props.mode === 'mesh' ? view.meshes.map((g) => ({ group: g.group, quads: g.quads, tris: g.tris, vertices: g.pos.length, locks: g.locks, tubes: g.tubes || 0 })) : null);
  if (props.tool === 'move') placeGizmo();
}

// one dab of the twist brush (V1's paintMask): the mask's samples along the curve, on the screen, within the brush
// radius, weighted by a smooth falloff. Ctrl/⌘ paints anticlockwise, Alt erases, Shift smooths.
function dabTwist(e, pr) {
  const u = (ed.document.tubes || []).find((x) => x.id === pr.tube);
  const line = u && view.samples.get(u.curve);
  if (!line) return;
  const { strength, radius, amount } = props.brush;
  const n = 96;
  const near = Array.from({ length: n }, (_, i) => { const s = toScreen(pointAt(line, i / (n - 1))); const d = Math.hypot(s[0] - e.clientX, s[1] - e.clientY) / radius; return d < 1 ? (1 - d * d) ** 2 : 0; });
  if (!near.some((w) => w > 0)) return;
  const sign = e.metaKey || e.ctrlKey ? -1 : 1;
  ed.paintTwist(pr.tube, (i) => near[i], { target: e.altKey ? 0 : sign * strength, amount, smooth: e.shiftKey });
}

// ---- pointer ----
let press = null; // { x, y, kind: 'draw' | 'stroke' | 'drag', … }
const FREEHAND_PX = 6;

function onDownCapture(e) {
  if (!stage.value || !view || e.button !== 0) return;
  if (props.tool === 'draw') {
    // the direction the camera looks, in head space: a flat lock drawn now faces it
    const dir = new THREE.Vector3();
    stage.value.camera.getWorldDirection(dir);
    const inv = new THREE.Matrix4().copy(headBone.matrixWorld).invert();
    dir.transformDirection(inv);
    ed.ui.view = [-dir.x, -dir.y, -dir.z];
    // an existing anchor under the pointer: the curve starts from it or runs into it (a fork, a shared root or tip);
    // the crown's parting and connector anchors catch from further away, so locks root there (plan §11.1)
    const crownIds = new Set((ed.document.crowns || []).flatMap((k) => [k.part, k.low]).flatMap((id) => ed.document.curves.find((c) => c.id === id)?.anchors || []));
    const a = pickNearest(view.anchors.filter((x) => crownIds.has(x.id)), toScreen, e.clientX, e.clientY, 18) || pickNearest(view.anchors, toScreen, e.clientX, e.clientY, 10);
    const p = a ? ed.document.anchors[a.id].slice() : onHead(e);
    if (!p) return; // off the head: let the view turn
    stage.value.setOrbit(false);
    press = { x: e.clientX, y: e.clientY, kind: 'draw', start: p, stroke: [p], anchor: a?.id || null };
  } else if (props.tool === 'scissors') {
    // scissors: a line drawn ON a wall becomes the curve that splits it
    const w = wallHit(e);
    if (!w) return;
    stage.value.setOrbit(false);
    press = { x: e.clientX, y: e.clientY, kind: 'scissors', wall: w.wall, stroke: [w.p] };
  } else if (props.tool === 'twist') {
    // the twist brush paints along the selected curve's profile lock
    const tube = (ed.document.tubes || []).find((u) => ed.sel.curves.includes(u.curve));
    if (!tube) { ed.ui.message = 'Select a curve with a profile, then paint twist along it'; return; }
    stage.value.setOrbit(false);
    press = { x: e.clientX, y: e.clientY, kind: 'twist', tube: tube.id };
    dabTwist(e, press);
  } else if (props.tool === 'guide') {
    // a guide: a line dragged across the curves on the screen
    stage.value.setOrbit(false);
    press = { x: e.clientX, y: e.clientY, kind: 'guide', from: [e.clientX, e.clientY], to: [e.clientX, e.clientY] };
  } else if (props.tool === 'select') {
    const a = pickNearest(view.anchors, toScreen, e.clientX, e.clientY, 10);
    if (a) {
      stage.value.setOrbit(false);
      if (!ed.sel.anchors.includes(a.id)) ed.select('anchor', a.id, { add: e.shiftKey });
      const ids = ed.movingAnchors();
      press = { x: e.clientX, y: e.clientY, kind: 'drag', anchor: a.id, from: ed.document.anchors[a.id].slice(), start: new Map(ids.map((id) => [id, ed.document.anchors[id].slice()])), moved: false };
      render();
      return;
    }
    press = { x: e.clientX, y: e.clientY, kind: 'pick', shift: e.shiftKey };
  }
  e.target.setPointerCapture?.(e.pointerId);
}

function onMove(e) {
  if (!stage.value || !view) return;
  if (!press) {
    if (props.tool === 'draw' && ed.ui.drawing) {
      const c = ed.document.curves.find((x) => x.id === ed.ui.drawing);
      const last = c && ed.document.anchors[c.anchors[c.anchors.length - 1]];
      view.setGhost(last, last ? onHead(e, last) : null);
    }
    return;
  }
  if (press.kind === 'scissors') {
    const w = wallHit(e, press.wall);
    const last = press.stroke[press.stroke.length - 1];
    if (w && Math.hypot(w.p[0] - last[0], w.p[1] - last[1], w.p[2] - last[2]) >= 0.003) { press.stroke.push(w.p); view.setStroke(press.stroke); }
    return;
  }
  if (press.kind === 'twist') { dabTwist(e, press); return; }
  if (press.kind === 'guide') {
    press.to = [e.clientX, e.clientY];
    const a = onHead({ clientX: press.from[0], clientY: press.from[1] }), b = onHead(e, a);
    view.setStroke(a && b ? [a, b] : null);
    return;
  }
  if (press.kind === 'draw' || press.kind === 'stroke') {
    if (press.kind === 'draw' && Math.hypot(e.clientX - press.x, e.clientY - press.y) > FREEHAND_PX && !ed.ui.drawing) press.kind = 'stroke';
    if (press.kind !== 'stroke') return;
    const p = onHead(e, press.stroke[press.stroke.length - 1]);
    const last = press.stroke[press.stroke.length - 1];
    if (p && Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) >= 0.003) { press.stroke.push(p); view.setStroke(press.stroke); }
  } else if (press.kind === 'drag') {
    const p = onHead(e, press.from);
    if (!p) return;
    const d = [p[0] - press.from[0], p[1] - press.from[1], p[2] - press.from[2]];
    press.moved = true;
    ed.setAnchors([...press.start].map(([id, q]) => [id, id === press.anchor ? p : [q[0] + d[0], q[1] + d[1], q[2] + d[2]]]));
  }
}

function onUp(e) {
  if (!press) return;
  const pr = press;
  press = null;
  stage.value?.setOrbit(true);
  if (pr.kind === 'draw') ed.drawPoint(pr.start, { anchor: pr.anchor });
  else if (pr.kind === 'stroke') { view.setStroke(null); ed.addStroke(strokeAnchors(pr.stroke, 0.025, resample), { start: pr.anchor }); }
  else if (pr.kind === 'drag') { if (pr.moved) ed.commitMove(); }
  else if (pr.kind === 'twist') ed.commitProps('Paint twist');
  else if (pr.kind === 'guide') { view.setStroke(null); ed.addGuide(guideHits(pr.from, pr.to)); }
  else if (pr.kind === 'scissors') { view.setStroke(null); ed.cutWallAlong(pr.wall, strokeAnchors(pr.stroke, 0.025, resample)); }
  else if (pr.kind === 'pick' && Math.hypot(e.clientX - pr.x, e.clientY - pr.y) < 4) pick(e, pr.shift);
}

function onDouble() { if (props.tool === 'draw') { ed.finishDrawing(); view?.setGhost(null); } }

// where a line drawn on the screen from a to b crosses each curve: [{ curve, t }], in order along the line
function guideHits(a, b) {
  const hits = [];
  const cross = (p, q) => { // segment a–b against segment p–q, both on the screen: [u along a–b, v along p–q] or null
    const r = [b[0] - a[0], b[1] - a[1]], s = [q[0] - p[0], q[1] - p[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9) return null;
    const w = [p[0] - a[0], p[1] - a[1]], u = (w[0] * s[1] - w[1] * s[0]) / den, v = (w[0] * r[1] - w[1] * r[0]) / den;
    return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [u, v] : null;
  };
  for (const [id, pts] of view.samples) {
    const scr = pts.map(toScreen);
    let L = 0, best = null;
    const lens = [0];
    for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    L = lens[lens.length - 1] || 1;
    for (let i = 0; i < scr.length - 1; i++) {
      const c = cross(scr[i], scr[i + 1]);
      if (c && (!best || c[0] < best.u)) best = { u: c[0], t: (lens[i] + (lens[i + 1] - lens[i]) * c[1]) / L };
    }
    if (best) hits.push({ curve: id, t: best.t, u: best.u });
  }
  return hits.sort((x, y) => x.u - y.u).map(({ curve, t }) => ({ curve, t }));
}

// a click that didn't start on an anchor: a curve (within 8 px of its line), else a wall under the pointer, else nothing
function pick(e, add) {
  const items = [];
  for (const [id, pts] of view.samples) for (const p of pts) items.push({ id, p });
  const g = pickNearest(view.guides.flatMap((x) => x.pts.map((p) => ({ id: x.id, p }))), toScreen, e.clientX, e.clientY, 8);
  if (g) return ed.select('guide', g.id, { add });
  const c = pickNearest(items, toScreen, e.clientX, e.clientY, 8);
  if (c) return ed.select('curve', c.id, { add });
  const w = wallAt(e);
  if (w) return ed.select('wall', w, { add });
  if (!add) ed.clearSelection();
}
// the point under the pointer on a wall (only `only`, when given): { wall, p (head space) } or null
function wallHit(e, only = null) {
  const r = host.value.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), stage.value.camera);
  const meshes = overlay.root.children.filter((o) => o.userData.wall && (!only || o.userData.wall === only));
  const hit = ray.intersectObjects(meshes, false)[0];
  return hit ? { wall: hit.object.userData.wall, p: toHead(hit.point) } : null;
}

// a ray at the head, in head space: the first point it hits on Spec, or null
function headRay(origin, dir) {
  const o = toWorld(origin), d = toWorld([origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]]).sub(o).normalize();
  const ray = new THREE.Raycaster(o, d);
  const meshes = [];
  stage.value.model.scene.traverse((m) => { if (m.isMesh && m.visible && !m.userData.overlay) meshes.push(m); });
  const hit = ray.intersectObjects(meshes, false)[0];
  return hit ? toHead(hit.point) : null;
}

// V1's crownFit, on Spec: the top of the head (rays from above), its width at the lower connector's height (rays from
// the sides) → the scale; the back of the head there (a ray from behind) → where the connector's back point goes. Then
// any anchor inside the head is lifted out of it, along a ray from well below the crown (V1's createCrown).
function fitCrown() {
  const T = CROWN_TEMPLATE, big = 1, R = head.scale * 0.06, c = head.center;
  let top = null;
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    const h = headRay([c[0] + (i * R) / 3, 0.6, c[2] + (j * R) / 3], [0, -1, 0]);
    if (h && (!top || h[1] > top[1])) top = h;
  }
  if (!top) return null;
  let s = 0.0125, cx = top[0], y = top[1];
  for (let it = 0; it < 4; it++) {
    y = top[1] - T.depth * s;
    const l = headRay([top[0] - big, y, top[2]], [1, 0, 0]), r = headRay([top[0] + big, y, top[2]], [-1, 0, 0]);
    if (!l || !r || !(r[0] - l[0] > 1e-6)) break;
    s = (r[0] - l[0]) / T.width; cx = (l[0] + r[0]) / 2;
  }
  const bk = headRay([cx, y, -big], [0, 0, 1]);
  const placed = placeCrown({ scale: s, back: [cx, y, bk ? bk[2] : top[2] - 6 * s] });
  const all = [...placed.part, ...placed.rad.flat()];
  const lo = all.reduce((m, p) => [Math.min(m[0], p[0]), Math.min(m[1], p[1]), Math.min(m[2], p[2])], [Infinity, Infinity, Infinity]);
  const hi = all.reduce((m, p) => [Math.max(m[0], p[0]), Math.max(m[1], p[1]), Math.max(m[2], p[2])], [-Infinity, -Infinity, -Infinity]);
  const size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const C0 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2 - size * 0.6, (lo[2] + hi[2]) / 2];
  const out = (p) => {
    const d = [p[0] - C0[0], p[1] - C0[1], p[2] - C0[2]], L = Math.hypot(...d);
    const far = [C0[0] + (d[0] / L) * L * 3, C0[1] + (d[1] / L) * L * 3, C0[2] + (d[2] / L) * L * 3];
    const h = headRay(far, [-d[0], -d[1], -d[2]]); // from outside, back towards the centre: the head's outer surface
    if (!h) return p;
    const hd = Math.hypot(h[0] - C0[0], h[1] - C0[1], h[2] - C0[2]);
    if (hd < L) return p;
    const k = (hd + lift()) / L;
    return [C0[0] + d[0] * k, C0[1] + d[1] * k, C0[2] + d[2] * k];
  };
  return { part: placed.part.map(out), rad: placed.rad.map((r) => r.map(out)), scale: s };
}

function wallAt(e) {
  const r = host.value.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), stage.value.camera);
  const meshes = overlay.root.children.filter((o) => o.userData.wall);
  return ray.intersectObjects(meshes, false)[0]?.object.userData.wall ?? null;
}

// ---- the move gizmo ----
let gizmo = null; // { centre (world), start: Map }
function placeGizmo() {
  const ids = ed.movingAnchors();
  if (!ids.length) { stage.value.setHandles(null); gizmo = null; return; }
  if (gizmo?.dragging) return;
  const c = ids.reduce((s, id) => s.add(toWorld(ed.document.anchors[id])), new THREE.Vector3()).divideScalar(ids.length);
  gizmo = { centre: c, ids };
  stage.value.setHandles({
    centre: c.toArray(), place: { move: [0, 0, 0], turn: [0, 0, 0], size: 1 }, mode: 'move',
    onChange: (place) => {
      if (!gizmo.dragging) gizmo = { ...gizmo, dragging: true, start: new Map(ids.map((id) => [id, toWorld(ed.document.anchors[id])])) };
      const m = new THREE.Vector3(...place.move);
      ed.setAnchors([...gizmo.start].map(([id, w]) => [id, toHead(w.clone().add(m))]));
    },
    onCommit: () => { if (gizmo?.dragging) { gizmo.dragging = false; ed.commitMove(); placeGizmo(); } },
  });
}

watch(() => props.tool, (t, old) => {
  if (old === 'draw' && ed.ui.drawing) ed.finishDrawing();
  view?.setGhost(null);
  if (t === 'move') placeGizmo(); else { stage.value?.setHandles(null); gizmo = null; }
  if (t === 'draw' || old === 'draw') render(); // the crown anchors shown while drawing
});
watch(() => [ed.ui.revision, ed.sel.curves, ed.sel.walls, ed.sel.anchors, ed.sel.guides, props.showWalls, props.mode], render, { deep: true });

function onKey(e) {
  if (e.target?.closest?.('input, textarea, select')) return;
  if (props.tool === 'draw' && (e.key === 'Enter' || e.key === 'Escape')) { ed.finishDrawing(); view?.setGhost(null); e.preventDefault(); }
}

defineExpose({ get stage() { return stage.value; }, get overlay() { return overlay; }, get view() { return view; }, toScreen: (p) => toScreen(p), get head() { return head; }, fitCrown: () => fitCrown(), headRay: (o, d) => headRay(o, d) });

onMounted(async () => {
  window.addEventListener('keydown', onKey);
  if (!gl) { failed.value = 'This browser cannot draw 3D (no WebGPU or WebGL).'; emit('failed', failed.value); return; }
  try {
    const s = await createStage(host.value, { renderer: rendererChoice(props.renderer), onLost: (m) => { failed.value = m; emit('failed', m); } });
    stage.value = s;
    const res = await fetch('models/spec.vrm');
    if (!res.ok) throw new Error('Spec is missing: run npm run spec (it copies spec.vrm from the specification repository)');
    const loaded = await s.load(await res.arrayBuffer(), { live: true }); // an ArrayBuffer: GLTFLoader reads its magic from one
    s.setFraming('hair');
    headBone = s.model?.humanoid?.getRawBoneNode('head');
    if (!headBone) throw new Error('Spec has no head bone');
    head = measureHead(s.model, headBone);
    overlay = await createOverlay(s.renderer, headBone);
    view = createHairView(overlay, { accent: props.accent, head });
    const fit = () => overlay?.setSize(host.value.clientWidth, host.value.clientHeight);
    fit();
    ro = new ResizeObserver(fit);
    ro.observe(host.value);
    render();
    await loaded.ready;
    status.value = '';
    emit('ready', { backend: s.backend, lines: overlay.kind, title: loaded.title, version: loaded.version, head });
  } catch (e) {
    failed.value = String(e?.message || e);
    status.value = '';
    emit('failed', failed.value);
  }
});

// the head's size and middle in head-bone space, from the skinned meshes' vertices around and above the head bone
function measureHead(vrm, bone) {
  bone.updateWorldMatrix(true, false);
  const inv = bone.matrixWorld.clone().invert(), v = new THREE.Vector3(), pts = [];
  vrm.scene.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const n = o.geometry.attributes.position.count;
    for (let i = 0; i < n; i += 4) {
      o.getVertexPosition(i, v);
      v.applyMatrix4(o.matrixWorld).applyMatrix4(inv);
      if (v.y > -0.02 && v.y < 0.35 && Math.hypot(v.x, v.z) < 0.2) pts.push([v.x, v.y, v.z]);
    }
  });
  return headFrame(pts);
}

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  ro?.disconnect();
  view?.dispose();
  overlay?.dispose();
  stage.value?.dispose();
});
</script>

<template>
  <section id="viewport" :class="['stage', { drawing: tool === 'draw' }]" aria-label="Viewport">
    <div ref="host" class="stage-canvas" @pointerdown.capture="onDownCapture" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp" @dblclick="onDouble"></div>
    <div v-if="status" class="stage-message caption" role="status">{{ status }}</div>
    <div v-if="failed" class="stage-message warn" role="alert">{{ failed }}</div>
    <slot />
  </section>
</template>
