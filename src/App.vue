<script setup>
// The VRMXA Hair Editor's one screen, on the studio's frame, tokens and components (plan §8): tools and the outliner on
// the left, the viewport in the centre, properties and display on the right. Phase 2: curves and walls on Spec's head,
// undo, save and open.
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue';
import Btn from '@/components/Btn.vue';
import Panel from '@/components/Panel.vue';
import Segmented from '@/components/Segmented.vue';
import Note from '@/components/Note.vue';
import Dialog from '@/components/Dialog.vue';
import KeyValues from '@/components/KeyValues.vue';
import ListRow from '@/components/ListRow.vue';
import GroupTitle from '@/components/GroupTitle.vue';
import Slider from '@/components/Slider.vue';
import Toggle from '@/components/Toggle.vue';
import ColourRow from '@/components/ColourRow.vue';
import Viewport from './viewport/Viewport.vue';
import TryOn from './viewport/TryOn.vue';
import ProfileEditor from './ProfileEditor.vue';
import { PROFILES } from './core/tube.js';
import { generateSample } from './samples/generate.js';
import { convertDocument } from './core/convert.js';
import { hairGlb, hairItem, documentFromItem, LICENCES } from './core/export.js';
import { serializeDocument } from './core/document.js';
import { mergeWorn } from '@vrmxa-core/closet/avatar.js';
import { createEditor } from './editor.js';
import { getCurve, getWall, getGroup, getGuide, GROUP_COLORS, tubeOfCurve, ribbonOfCurve, curveTaken } from './core/document.js';
import { APP_NAME, CREDIT_TEXT, CREDIT_URL } from './credit.js';
import { look, toggleLook } from '@/theme.js';

// Embedded in VRMXA Avatar Studio (its Hair › Locks screen): no New or Try on (the studio's stage shows the character),
// Keep hands the hair item back instead of downloading it, Back returns. `document`: the text to open; `previous`: the
// manifest of the hair piece being edited (Keep makes its next revision); `storageKey`: where the work is kept.
const props = defineProps({
  embedded: { type: Boolean, default: false },
  document: { type: String, default: '' },
  previous: { type: Object, default: null },
  storageKey: { type: String, default: '' },
  defaultName: { type: String, default: 'Hair' },
  defaultAuthor: { type: String, default: '' },
});
const emit = defineEmits(['keep', 'close']);

const params = new URLSearchParams(location.search);
const renderer = ['webgpu', 'webgl'].includes(params.get('renderer')) ? params.get('renderer') : 'auto';

const ed = createEditor(props.storageKey ? { key: props.storageKey } : {});
if (props.document) ed.open(props.document); // the piece being edited, its undo list starting from it
const tool = ref('select');
const showWalls = ref(true);
const mode = ref('walls'); // 'walls' while editing, 'mesh' for the converted hair
const converted = ref(null);
const about = ref(false);
const view = ref(null);
const fileInput = ref(null);
// ---- export and try on (phase 5) ----
const AUTHOR_KEY = 'vrmxa-hair-editor:author';
const exporting = ref(false), busy = ref(false), exportError = ref('');
const exportForm = reactive({ name: props.previous?.name || props.defaultName, author: props.defaultAuthor || (typeof localStorage !== 'undefined' && localStorage.getItem(AUTHOR_KEY)) || '', licence: props.previous?.meta?.licenseUrl || LICENCES[0].url });
const tryOnBytes = ref(null), tryOnInfo = ref(null), tryOnView = ref(null);
let specCache = null;
async function specBytes() {
  if (specCache) return specCache;
  const res = await fetch('models/spec.vrm');
  if (!res.ok) throw new Error('Spec is missing: run npm run spec');
  specCache = new Uint8Array(await res.arrayBuffer());
  return specCache;
}
function download(bytes, name, type) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([bytes], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fileName = (s) => (s.trim() || 'hair').replace(/[^\w.-]+/g, '-').toLowerCase();
async function doExport() {
  exportError.value = '';
  if (!exportForm.author.trim()) { exportError.value = 'Who made this hair? An item names its authors.'; return; }
  busy.value = true;
  try {
    if (ed.ui.drawing) ed.finishDrawing();
    const { bytes } = await hairItem(ed.document, { body: await specBytes(), name: exportForm.name.trim() || 'Hair', meta: { authors: [exportForm.author.trim()], licenseUrl: exportForm.licence }, previous: props.previous });
    try { localStorage.setItem(AUTHOR_KEY, exportForm.author.trim()); } catch { /* private mode */ }
    if (props.embedded) emit('keep', { bytes, name: exportForm.name.trim() || 'Hair', replaces: props.previous?.id || null });
    else download(bytes, `${fileName(exportForm.name)}.vrmxw`, 'application/zip');
    exporting.value = false;
  } catch (e) { exportError.value = String(e?.message || e); } finally { busy.value = false; }
}
async function openTryOn() {
  busy.value = true;
  try {
    if (ed.ui.drawing) ed.finishDrawing();
    const spec = await specBytes();
    const { glb } = hairGlb(ed.document, { body: spec });
    tryOnInfo.value = null;
    tryOnBytes.value = mergeWorn(spec, { hair: { model: glb, humanBones: { head: 0 } } });
  } catch (e) { ed.ui.message = String(e?.message || e); } finally { busy.value = false; }
}
const info = reactive({ backend: null, lines: null, title: null, version: null, failed: '' });
const accent = ref('#2f6fed');

const tools = [
  { value: 'select', label: '', icon: 'hand', title: 'Select and drag anchors, curves and walls (V)' },
  { value: 'draw', label: '', icon: 'pencil', title: 'Draw curves on the head (D)' },
  { value: 'move', label: '', icon: 'move-3d', title: 'Move the selected anchors with the gizmo (G)' },
  { value: 'guide', label: '', icon: 'ruler', title: 'Drag a line across curves: a loop goes along it (U)' },
  { value: 'scissors', label: '', icon: 'scissors', title: 'Draw a line on a wall to cut it in two along it (X)' },
  { value: 'twist', label: '', icon: 'rotate-cw', title: 'Paint twist along the selected profile lock (T)' },
];
const toolNames = { select: 'Select', draw: 'Draw', move: 'Move', guide: 'Guide', scissors: 'Scissors', twist: 'Twist' };
const hints = {
  select: 'Click to select · Shift adds · Drag an anchor to move it over the head · J welds anchors · C shows the mesh',
  draw: 'Click on the head to place anchors · Start on a green crown anchor to root a lock at the parting · Start or end on an anchor to share it · Enter or double-click finishes · Drag to draw freehand',
  move: 'Drag the gizmo to move the selected anchors',
  guide: 'Drag a line across two or more curves: a loop will go exactly along it',
  scissors: 'Draw along a wall, from its root towards its tip: it is cut in two along your line',
  twist: 'Paint along the selected profile lock: clockwise · Ctrl/⌘ anticlockwise · Alt erases · Shift smooths',
};
// ---- profile locks (phase 4a) ----
const presets = Object.keys(PROFILES).map((k) => ({ value: k, label: k }));
const places = [{ value: 0, label: 'Start' }, { value: 1, label: 'Middle' }, { value: 2, label: 'End' }];
const place = ref(0);
const brush = reactive({ strength: 0.5, radius: 60, amount: 0.35 });
const deg = (v) => `${Math.round(v)}°`;
const modes = [{ value: 'walls', label: 'Walls', icon: 'layers', title: 'Curves, anchors and walls, for editing' }, { value: 'mesh', label: 'Mesh', icon: 'grid-2x2', title: 'The converted hair (C)' }];
const tips = [{ value: 'point', label: 'Point', title: 'Every column meets in one vertex at the tip' }, { value: 'gradual', label: 'Gradual', title: 'Columns merge one per loop towards the tip' }, { value: 'open', label: 'Open', title: 'The tip is left as wide as its curves end' }];
const mm = (v) => `${(v * 1000).toFixed(1)} mm`;
const conv = computed(() => group.value?.conv || null);
const totals = computed(() => {
  const c = converted.value;
  if (!c) return null;
  const sum = (k) => c.reduce((s, g) => s + g[k], 0);
  return [['Locks', String(sum('locks'))], ...(sum('tubes') ? [['Profile locks', String(sum('tubes'))]] : []), ['Quads', String(sum('quads'))], ['Triangles', String(sum('tris'))], ['Vertices', String(sum('vertices'))]];
});
const backends = [{ value: 'auto', label: 'Auto' }, { value: 'webgpu', label: 'WebGPU' }, { value: 'webgl', label: 'WebGL' }];
const backendChoice = computed({
  get: () => renderer,
  set: (v) => { const q = new URLSearchParams(location.search); if (v === 'auto') q.delete('renderer'); else q.set('renderer', v); location.search = q.toString(); },
});

// the document object stays the same while it changes in place, so everything that reads it also reads the revision
const doc = computed(() => { ed.ui.revision; return ed.document; });
const live = () => { ed.ui.revision; return ed.document; };
const groups = computed(() => { const d = live(); return d.groups.map((g) => ({
  ...g,
  curves: d.curves.filter((c) => c.group === g.id && c.id !== ed.ui.drawing),
  walls: d.walls.filter((w) => w.group === g.id),
})); });
const curve = computed(() => { const d = live(); const c = ed.sel.curves.length === 1 ? getCurve(d, ed.sel.curves[0]) : null; return c && { ...c }; });
const tube = computed(() => { const d = live(); const u = curve.value ? tubeOfCurve(d, curve.value.id) : null; return u && structuredClone(u); });
const curveWalled = computed(() => { const d = live(); return !!curve.value && curveTaken(d, curve.value.id); });
const ribbon = computed(() => { const d = live(); const r = curve.value ? ribbonOfCurve(d, curve.value.id) : null; return r && structuredClone(r); });
// the width and rotation shown for a flat lock: at the selected anchor of its curve, else at its middle anchor
const ribAt = computed(() => {
  const r = ribbon.value, c = curve.value;
  if (!r || !c) return null;
  const a = ed.sel.anchors.find((x) => c.anchors.includes(x)) || c.anchors[Math.floor(c.anchors.length / 2)];
  const v = r.k[a] || { w: ed.ui.lockWidth / 2, r: 0 };
  return { anchor: a, width: v.w * 2, rot: v.r ?? 0, some: ed.sel.anchors.some((x) => c.anchors.includes(x)) };
});
const ribTargets = () => { const c = curve.value; const picked = ed.sel.anchors.filter((x) => c.anchors.includes(x)); return picked.length ? picked : null; };
const zipN = computed(() => { live(); return ed.sel.anchors.length === 1 ? ed.zipCounts() : { up: 0, down: 0 }; });
const drawModes = [{ value: false, label: 'Curve', icon: 'pencil', title: 'Draw curves' }, { value: true, label: 'Flat lock', icon: 'layers', title: 'Draw flat locks: a strip along the line (V1\'s Lock mode). Select two anchors first to branch from between them' }];
const setTube = (k, i, v) => { const u = tube.value; if (!u) return; const arr = [...u[k]]; arr[i] = v; ed.setProps('tube', u.id, { [k]: arr }); };
const wall = computed(() => { const d = live(); const w = ed.sel.walls.length === 1 ? getWall(d, ed.sel.walls[0]) : null; return w && { ...w }; });
const group = computed(() => { const d = live(); const g = ed.sel.group ? getGroup(d, ed.sel.group) : null; return g && { ...g }; });
const guide = computed(() => { const d = live(); const g = ed.sel.guides.length === 1 ? getGuide(d, ed.sel.guides[0]) : null; return g && { ...g }; });
const guidesAll = computed(() => live().guides || []);
const counts = computed(() => { const d = live(); return [
  ['Curves', String(d.curves.length)],
  ['Walls', String(d.walls.length)],
  ['Anchors', String(Object.keys(d.anchors).length)],
]; });
const display = computed(() => [
  ['Head', info.title ? `${info.title} (VRM ${info.version})` : '—'],
  ['Renderer', info.backend ?? '—'],
]);
const pct = (v) => `${Math.round(v * 100)} %`;

// ---- files ----
// a new document: empty, blocked out (the crown fitted on this head), or the sample hair
async function newFrom(kind) {
  if (kind === 'blockout') ed.blockOut(view.value?.fitCrown());
  else if (kind === 'sample') ed.openAsNew((await import('../samples/sample-hair.json?raw')).default, 'Open the sample hair');
  else ed.clearAll();
  newMenu.value = false;
}
const newMenu = ref(false);
function save() {
  const blob = new Blob([ed.saveText()], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'hair.vrmxa-hair.json' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function onFile(e) {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  if (/\.vrmxw$/i.test(f.name)) {
    const r = await documentFromItem(new Uint8Array(await f.arrayBuffer()));
    if (r.ok) ed.open(serializeDocument(r.document)); else ed.ui.message = r.message;
  } else ed.open(await f.text());
}

// ---- keys ----
function onKey(e) {
  if (e.target?.closest?.('input, textarea, select')) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) ed.redo(); else ed.undo(); return; }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
  if (mod) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); ed.deleteSelected(); }
  else if (e.key === 'v' || e.key === 'V') tool.value = 'select';
  else if (e.key === 'd' || e.key === 'D') tool.value = 'draw';
  else if (e.key === 'g' || e.key === 'G') tool.value = 'move';
  else if (e.key === 'w' || e.key === 'W') ed.wallSelected();
  else if (e.key === 'j' || e.key === 'J') ed.weldSelected();
  else if (e.key === 'u' || e.key === 'U') tool.value = 'guide';
  else if (e.key === 'x' || e.key === 'X') tool.value = 'scissors';
  else if (e.key === 't' || e.key === 'T') tool.value = 'twist';
  else if (e.key === 'c' || e.key === 'C') mode.value = mode.value === 'mesh' ? 'walls' : 'mesh';
  else if (e.key === 'Escape' && tool.value !== 'draw') ed.clearSelection();
}

// ---- probe commands (plan §10): the page driven by tests and the preview, through window.__hairEditor.commands ----
const commands = {
  /** The sample hair made afresh on this head (samples/generate.js): its document's text. */
  generateSample: () => generateSample(view.value),
  /** A new document: 'empty', 'blockout' or 'sample'. */
  newDocument: (kind = 'empty') => newFrom(kind),
  /** The converted hair now: per group quads, triangles, vertices, and edges with one face (open) or more than two (over). */
  convert: () => convertDocument(ed.document, { head: view.value?.head }).map((g) => {
    const e = new Map();
    for (const f of g.faces) f.forEach((a, k) => { const b = f[(k + 1) % f.length]; const key = a < b ? `${a}_${b}` : `${b}_${a}`; e.set(key, (e.get(key) || 0) + 1); });
    return { group: g.group, quads: g.quads, tris: g.tris, vertices: g.pos.length, open: [...e.values()].filter((n) => n === 1).length, over: [...e.values()].filter((n) => n > 2).length };
  }),
  /** The hair item made now: its size, and the rig's counts. */
  exportItem: async (meta = { authors: ['probe'], licenseUrl: LICENCES[0].url }) => { const r = await hairItem(ed.document, { body: await specBytes(), meta }); return { bytes: r.bytes.length, ...r.hair.stats, springs: r.hair.rig.springs.length }; },
  /** A still of the stage (PNG bytes as a data URL), in Walls or Mesh display. */
  still: async ({ size = 512, framing = 'hair', view: side = 'front' } = {}) => {
    const png = await view.value?.stage?.picture({ size, framing, view: side });
    if (!png) return null;
    let s = '';
    for (let i = 0; i < png.length; i += 0x8000) s += String.fromCharCode(...png.subarray(i, i + 0x8000));
    return `data:image/png;base64,${btoa(s)}`;
  },
};

function onReady(r) { Object.assign(info, r); }
function onFailed(m) { info.failed = m; }

onMounted(() => {
  window.addEventListener('keydown', onKey);
  try { accent.value = getComputedStyle(document.documentElement).getPropertyValue('--c-accent').trim() || accent.value; } catch { /* happy-dom */ }
  // for the preview and the tests: the editor and its viewport, from the page
  window.__hairEditor = {
    info, editor: ed, tool, view: () => view.value,
    tryOn: openTryOn, tryOnInfo: () => ({ ...tryOnInfo.value }), tryOnStage: () => tryOnView.value?.stage,
    item: async (meta = { authors: ['preview'], licenseUrl: LICENCES[0].url }) => hairItem(ed.document, { body: await specBytes(), meta }),
    commands,
  };
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="app">
    <header class="topbar">
      <div class="left">
        <Btn v-if="embedded" id="back" variant="ghost" icon="chevron-left" title="Back to Hair, without keeping" @click="emit('close')">Hair</Btn>
        <span v-else class="mark" aria-hidden="true">VX</span><span class="title">{{ APP_NAME }}</span>
      </div>
      <Segmented id="mode" v-model="mode" :options="modes" label="Display" />
      <div class="right">
        <Btn id="undo" variant="ghost" icon-only icon="undo-2" :title="ed.ui.undoName ? `Undo ${ed.ui.undoName}` : 'Undo'" :disabled="!ed.ui.undoName" @click="ed.undo()" />
        <Btn id="redo" variant="ghost" icon-only icon="redo-2" :title="ed.ui.redoName ? `Redo ${ed.ui.redoName}` : 'Redo'" :disabled="!ed.ui.redoName" @click="ed.redo()" />
        <Btn v-if="!embedded" id="new" variant="ghost" icon-only icon="file" title="New document…" @click="newMenu = true" />
        <Btn id="open" variant="ghost" icon-only icon="folder-open" title="Open…" @click="fileInput.click()" />
        <Btn id="save" variant="ghost" icon-only icon="save" title="Save (⌘S)" @click="save" />
        <input ref="fileInput" type="file" accept=".json,application/json,.vrmxw" hidden @change="onFile" />
        <Btn v-if="!embedded" id="try-on" variant="ghost" icon="shirt" :disabled="busy" title="Try the hair on: worn by Spec, springs moving" @click="openTryOn">Try on</Btn>
        <Btn v-if="embedded" id="keep" icon="check" :disabled="busy" :title="previous ? 'Keep as the next revision of this hair piece, and wear it' : 'Keep as a hair piece of this character, and wear it'" @click="exporting = true">Keep</Btn>
        <Btn v-else id="export" variant="ghost" icon="download" :disabled="busy" title="Export the hair item (.vrmxw)" @click="exporting = true">Export</Btn>
        <Btn id="look" variant="ghost" icon-only :icon="look.dark ? 'sun' : 'moon'" :title="look.dark ? 'Light look' : 'Dark look'" @click="toggleLook" />
        <Btn id="about" variant="ghost" icon="info" @click="about = true">About</Btn>
      </div>
    </header>
    <main class="body two-right">
      <Panel title="Hair">
        <Segmented id="tool" v-model="tool" :options="tools" block label="Tool" />
        <div class="hstack-between mt-2 gap-1" style="display: flex; gap: 6px">
          <Btn id="add-wall" class="grow" icon="layers" :disabled="ed.sel.curves.length < 2" title="A wall between the selected curves (W)" @click="ed.wallSelected()">Wall</Btn>
          <Btn v-if="ed.sel.anchors.length >= 2" id="weld" class="grow" icon="merge" title="Weld the selected anchors into one (J)" @click="ed.weldSelected()">Weld</Btn>
          <Btn v-if="ed.sel.anchors.length === 1" id="cut" class="grow" icon="scissors" title="Cut the curve at the selected anchor" @click="ed.splitAtAnchor()">Cut</Btn>
          <Btn v-if="ed.sel.walls.length === 1" id="split-wall" class="grow" icon="split" title="Split the wall along its middle with a new curve" @click="ed.splitSelectedWall(view?.head)">Split</Btn>
          <Btn id="delete" class="grow" icon="trash-2" :disabled="!ed.sel.curves.length && !ed.sel.walls.length && !ed.sel.anchors.length && !ed.sel.guides.length" title="Delete the selection (⌫)" @click="ed.deleteSelected()">Delete</Btn>
        </div>
        <template v-if="tool === 'draw'">
          <Segmented id="draw-mode" class="mt-2" :model-value="ed.ui.lock" :options="drawModes" block label="Draw" @update:model-value="(v) => (ed.ui.lock = v)" />
          <Slider v-if="ed.ui.lock" id="lock-width" class="mt-2" name="Width" :value="ed.ui.lockWidth" :min="0.002" :max="0.06" :step="0.0005" :display="mm(ed.ui.lockWidth)" :reset-to="0.012" @update:value="(v) => (ed.ui.lockWidth = v)" />
        </template>
        <Note v-if="ed.ui.message" class="mt-2" kind="warn">{{ ed.ui.message }}</Note>
        <div id="outliner" class="mt-2">
          <template v-for="g in groups" :key="g.id">
            <GroupTitle :count="g.curves.length">
              <button :id="`group-${g.id}`" type="button" class="link" :style="{ fontWeight: ed.sel.group === g.id ? 600 : 400 }" @click="ed.selectGroup(g.id)"><span class="swatch round" :style="{ background: g.color, display: 'inline-block', width: '10px', height: '10px', marginRight: '6px' }"></span>{{ g.name }}</button>
            </GroupTitle>
            <ListRow v-for="c in g.curves" :id="`row-${c.id}`" :key="c.id" as="button" :icon="tubeOfCurve(doc, c.id) ? 'shapes' : ribbonOfCurve(doc, c.id) ? 'layers' : 'pencil'" :name="c.name" :caption="tubeOfCurve(doc, c.id) ? `profile${tubeOfCurve(doc, c.id).curl ? ', curls' : ''}` : ribbonOfCurve(doc, c.id) ? 'flat lock' : `${c.anchors.length}`" :on="ed.sel.curves.includes(c.id)" @click="ed.select('curve', c.id, { add: $event.shiftKey })" />
            <ListRow v-for="w in g.walls" :id="`row-${w.id}`" :key="w.id" as="button" icon="layers" :name="w.name" :caption="`${getCurve(doc, w.a)?.name} · ${getCurve(doc, w.b)?.name}`" :on="ed.sel.walls.includes(w.id)" @click="ed.select('wall', w.id, { add: $event.shiftKey })" />
          </template>
          <template v-if="guidesAll.length">
            <GroupTitle title="Guides" :count="guidesAll.length" icon="ruler" />
            <ListRow v-for="u in guidesAll" :id="`row-${u.id}`" :key="u.id" as="button" icon="ruler" :name="u.name" :caption="`${u.hits.length} curves`" :on="ed.sel.guides.includes(u.id)" @click="ed.select('guide', u.id, { add: $event.shiftKey })" />
          </template>
          <div style="display: flex; gap: 6px" class="mt-2">
            <Btn id="new-group" class="grow" variant="ghost" icon="plus" @click="ed.newGroup()">New group</Btn>
            <Btn id="add-crown" class="grow" variant="ghost" icon="sparkles" title="The crown around the parting, fitted on the head" @click="ed.addCrown(view?.fitCrown())">Crown</Btn>
          </div>
        </div>
      </Panel>
      <Viewport ref="view" :editor="ed" :tool="tool" :mode="mode" :show-walls="showWalls" @converted="(c) => (converted = c)" :renderer="renderer" :accent="accent" :brush="brush" @ready="onReady" @failed="onFailed">
        <div class="stage-hint"><b>{{ toolNames[tool] }}</b> · {{ hints[tool] }}</div>
      </Viewport>
      <Panel side="right" title="Properties">
        <template v-if="curve">
          <div class="caption">{{ curve.name }} · {{ curve.anchors.length }} anchors</div>
          <Slider id="curve-round" class="mt-2" name="Roundness" :value="curve.round" :display="pct(curve.round)" :reset-to="0.6" @update:value="(v) => ed.setProps('curve', curve.id, { round: v })" @release="ed.commitProps('Roundness')" />
          <Slider id="curve-fair" name="Smoothing" :value="curve.fair" :display="pct(curve.fair)" :reset-to="0.5" @update:value="(v) => ed.setProps('curve', curve.id, { fair: v })" @release="ed.commitProps('Smoothing')" />
          <div class="caption mt-2">Group</div>
          <select id="curve-group" class="field" :value="curve.group" @change="ed.moveToGroup($event.target.value)">
            <option v-for="g in doc.groups" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select>
          <template v-if="tube">
            <div class="caption" style="margin-top: 16px">{{ tube.name }} · a profile swept along this curve</div>
            <select id="profile-preset" class="field mt-2" value="" @change="ed.setProfilePreset(tube.id, $event.target.value, null); $event.target.value = ''">
              <option value="" disabled>Preset for all three…</option>
              <option v-for="p in presets" :key="p.value" :value="p.value">{{ p.label }}</option>
            </select>
            <Segmented id="profile-place" class="mt-2" v-model="place" :options="places" block label="Profile" />
            <ProfileEditor id="profile-editor" class="mt-2" :points="tube.profs[place]" :ghost="place > 0 ? tube.profs[place - 1] : null"
              @move="(j, xy) => ed.moveProfilePoint(tube.id, place, j, xy)" @release="ed.commitProps('Move profile point')"
              @insert="(j) => ed.insertProfilePoint(tube.id, j)" @remove="(j) => ed.removeProfilePoint(tube.id, j)" />
            <div style="display: flex; gap: 6px" class="mt-2">
              <Btn v-if="place > 0" id="profile-same" class="grow" variant="ghost" icon="copy" @click="ed.copyProfile(tube.id, place - 1, place)">Same as {{ places[place - 1].label.toLowerCase() }}</Btn>
              <span class="caption grow">{{ tube.profs[0].length }} points · click an edge to add · double-click to remove</span>
            </div>
            <Slider id="tube-radius" class="mt-2" :name="`Radius, ${places[place].label.toLowerCase()}`" :value="tube.r[place]" :min="0.001" :max="0.06" :step="0.0005" :display="mm(tube.r[place])" @update:value="(v) => setTube('r', place, v)" @release="ed.commitProps('Profile radius')" />
            <Slider id="tube-rot" :name="`Rotation, ${places[place].label.toLowerCase()}`" :value="tube.rot[place]" :min="-180" :max="180" :step="1" centred :display="deg(tube.rot[place])" :reset-to="0" @update:value="(v) => setTube('rot', place, v)" @release="ed.commitProps('Profile rotation')" />
            <div class="setting mt-2" style="display: flex; align-items: center; justify-content: space-between"><span class="small">Narrow the tip to a point</span><Toggle id="tube-collapse" :model-value="tube.collapse" label="Narrow the tip" @update:model-value="(v) => ed.setProps('tube', tube.id, { collapse: v }, v ? 'Tip to a point' : 'Open tip')" /></div>
            <Slider v-if="tube.collapse" id="tube-tip" name="Tip length" :value="tube.tipLen" :min="0.02" :max="0.8" :step="0.01" :display="pct(tube.tipLen)" :reset-to="0.25" @update:value="(v) => ed.setProps('tube', tube.id, { tipLen: v })" @release="ed.commitProps('Tip length')" />
            <div class="caption" style="margin-top: 16px">Curls</div>
            <template v-if="tube.curl">
              <Slider id="curl-radius" class="mt-2" name="Coil radius" :value="tube.curl.r[0]" :min="0.001" :max="0.06" :step="0.0005" :display="mm(tube.curl.r[0])" @update:value="(v) => ed.setCurl(tube.id, { radius: v })" @release="ed.commitProps('Coil radius')" />
              <Slider id="curl-turns" name="Turns" :value="Math.abs(tube.curl.d.reduce((s, v) => s + v, 0))" :min="0.5" :max="24" :step="0.5" :display="`${Math.abs(tube.curl.d.reduce((s, v) => s + v, 0))}`" :reset-to="6" @update:value="(v) => ed.setCurl(tube.id, { turns: v })" @release="ed.commitProps('Curl turns')" />
              <Slider id="curl-phase" name="Start angle" :value="tube.curl.phase" :min="-180" :max="180" :step="5" centred :reset-to="0" :display="deg(tube.curl.phase)" @update:value="(v) => ed.setCurl(tube.id, { phase: v })" @release="ed.commitProps('Curl start')" />
              <div class="setting mt-2" style="display: flex; align-items: center; justify-content: space-between"><span class="small">Wind the other way</span><Toggle id="curl-way" :model-value="tube.curl.d[0] < 0" label="Wind the other way" @update:model-value="(v) => { ed.setCurl(tube.id, { way: v ? -1 : 1 }); ed.commitProps('Curl direction'); }" /></div>
              <div class="setting" style="display: flex; align-items: center; justify-content: space-between"><span class="small">Profile turns with the coil</span><Toggle id="curl-follow" :model-value="tube.curl.follow" label="Profile turns with the coil" @update:model-value="(v) => { ed.setCurl(tube.id, { follow: v }); ed.commitProps('Curl follow'); }" /></div>
              <Btn id="curl-remove" class="mt-2" variant="ghost" icon="trash-2" block @click="ed.removeCurl(tube.id)">Remove curls</Btn>
            </template>
            <Btn v-else id="curl-add" class="mt-2" variant="ghost" icon="rotate-cw" block @click="ed.addCurlTo(tube.id)">Add curls</Btn>
            <div class="caption" style="margin-top: 16px">Waves</div>
            <template v-if="tube.wave">
              <Slider id="wave-amp" class="mt-2" name="Depth" :value="tube.wave.amp" :min="0" :max="0.06" :step="0.0005" :display="mm(tube.wave.amp)" @update:value="(v) => ed.setWave(tube.id, { amp: v })" @release="ed.commitProps('Wave depth')" />
              <Slider id="wave-freq" name="Waves" :value="tube.wave.freq" :min="0.5" :max="12" :step="0.5" :reset-to="3" :display="`${tube.wave.freq}`" @update:value="(v) => ed.setWave(tube.id, { freq: v })" @release="ed.commitProps('Waves')" />
              <Slider id="wave-rot" name="Plane" :value="tube.wave.rot" :min="-180" :max="180" :step="5" centred :reset-to="0" :display="deg(tube.wave.rot)" @update:value="(v) => ed.setWave(tube.id, { rot: v })" @release="ed.commitProps('Wave plane')" />
              <Slider id="wave-pure" name="Regular" :value="tube.wave.pure" :reset-to="1" :display="pct(tube.wave.pure)" title="100 %: one clean S-curve; lower: an irregular mix of waves" @update:value="(v) => ed.setWave(tube.id, { pure: v })" @release="ed.commitProps('Wave regularity')" />
              <Btn id="wave-remove" class="mt-2" variant="ghost" icon="trash-2" block @click="ed.removeWave(tube.id)">Remove waves</Btn>
            </template>
            <Btn v-else id="wave-add" class="mt-2" variant="ghost" icon="wind" block @click="ed.addWaveTo(tube.id)">Add waves</Btn>
            <div class="caption" style="margin-top: 16px">Twist</div>
            <template v-if="tube.twist">
              <Slider id="twist-deg" class="mt-2" name="Angle at full weight" :value="tube.twist.deg" :min="0" :max="720" :step="5" :display="deg(tube.twist.deg)" :reset-to="180" @update:value="(v) => ed.setProps('tube', tube.id, { twist: { ...tube.twist, deg: v } })" @release="ed.commitProps('Twist angle')" />
              <Slider id="brush-strength" name="Brush weight" :value="brush.strength" :min="0.05" :max="1" :step="0.05" :display="pct(brush.strength)" @update:value="(v) => (brush.strength = v)" />
              <Slider id="brush-radius" name="Brush size" :value="brush.radius" :min="10" :max="300" :step="5" :display="`${brush.radius} px`" @update:value="(v) => (brush.radius = v)" />
              <div style="display: flex; gap: 6px" class="mt-2">
                <Btn id="twist-brush" class="grow" :variant="tool === 'twist' ? 'primary' : 'ghost'" icon="rotate-cw" @click="tool = 'twist'">Paint twist (T)</Btn>
                <Btn id="twist-remove" class="grow" variant="ghost" icon="trash-2" @click="ed.removeTwist(tube.id)">Remove</Btn>
              </div>
            </template>
            <Btn v-else id="twist-add" class="mt-2" variant="ghost" icon="rotate-cw" block @click="ed.addTwistTo(tube.id); tool = 'twist'">Add twist</Btn>
          </template>
          <template v-else-if="ribbon">
            <div class="caption" style="margin-top: 16px">{{ ribbon.name }} · a flat strip along this curve{{ ribbon.ends ? ', branching from two anchors' : '' }}</div>
            <div class="caption mt-2">{{ ribAt.some ? 'At the selected anchors' : 'At every anchor (select anchors to set them one by one)' }}</div>
            <Slider id="flat-width" class="mt-2" name="Width" :value="ribAt.width" :min="0" :max="0.08" :step="0.0005" :display="mm(ribAt.width)" @update:value="(v) => ed.setRibbonAt(ribbon.id, ribTargets(), { width: v })" @release="ed.commitProps('Flat lock width')" />
            <Slider id="flat-rot" name="Rotation" :value="ribAt.rot" :min="-180" :max="180" :step="1" centred :reset-to="0" :display="deg(ribAt.rot)" @update:value="(v) => ed.setRibbonAt(ribbon.id, ribTargets(), { rot: v })" @release="ed.commitProps('Flat lock rotation')" />
            <Slider id="flat-smooth" name="Smoothing" :value="ribbon.smooth" :display="pct(ribbon.smooth)" :reset-to="0.4" @update:value="(v) => ed.setProps('ribbon', ribbon.id, { smooth: v })" @release="ed.commitProps('Flat lock smoothing')" />
            <Slider id="flat-tip" name="Tip" :value="ribbon.tip" :min="0" :max="0.8" :step="0.01" :display="pct(ribbon.tip)" :reset-to="0.25" @update:value="(v) => ed.setProps('ribbon', ribbon.id, { tip: v })" @release="ed.commitProps('Flat lock tip')" />
            <div style="display: flex; gap: 6px" class="mt-2">
              <Btn id="flat-convert" class="grow" icon="check" title="Two curves along its edges and a wall between them, as any lock" @click="ed.convertFlatLock(ribbon.id)">Convert to curves and a wall</Btn>
              <Btn id="flat-plain" variant="ghost" icon="pencil" title="Back to a plain curve" @click="ed.plainCurve(ribbon.id)">Plain</Btn>
            </div>
          </template>
          <div v-else-if="!curveWalled" style="display: flex; gap: 6px" class="mt-2">
            <Btn id="add-profile" class="grow" variant="ghost" icon="shapes" title="Make a lock of this one curve by sweeping a profile along it" @click="ed.addProfile()">Add profile</Btn>
            <Btn id="make-flat" class="grow" variant="ghost" icon="layers" title="Make a flat strip along this curve (V1's Lock mode)" @click="ed.makeFlatLock()">Flat lock</Btn>
          </div>
        </template>
        <template v-else-if="wall">
          <div class="caption">{{ wall.name }} · {{ getCurve(doc, wall.a)?.name }} to {{ getCurve(doc, wall.b)?.name }}</div>
          <Slider id="wall-bulge" class="mt-2" name="Bulge" :value="wall.bulge" :min="-1" :max="1" centred :reset-to="0.15" @update:value="(v) => ed.setProps('wall', wall.id, { bulge: v })" @release="ed.commitProps('Bulge')" />
          <Slider id="wall-segs" name="Segments" :value="wall.segs" :min="1" :max="8" :step="1" :display="String(wall.segs)" :reset-to="1" @update:value="(v) => ed.setProps('wall', wall.id, { segs: Math.round(v) })" @release="ed.commitProps('Segments')" />
          <div class="setting mt-2" style="display: flex; align-items: center; justify-content: space-between"><span class="small">Bulge inward</span><Toggle id="wall-flip" :model-value="wall.flip" label="Bulge inward" @update:model-value="(v) => ed.setProps('wall', wall.id, { flip: v }, 'Flip')" /></div>
        </template>
        <template v-else-if="group">
          <ColourRow id="group-colour" name="Colour" :value="group.color" @update:value="(v) => ed.setProps('group', group.id, { color: v })" @reset="ed.setProps('group', group.id, { color: GROUP_COLORS[0] }, 'Colour')" />
          <Btn id="group-colour-done" class="mt-2" variant="ghost" @click="ed.commitProps('Colour')">Keep colour</Btn>
          <div class="caption" style="margin-top: 16px">Conversion</div>
          <Slider id="conv-step" class="mt-2" name="Loop step" :value="conv.step" :min="0.002" :max="0.03" :step="0.0005" :display="mm(conv.step)" :reset-to="0.0094" @update:value="(v) => ed.setConv(group.id, { step: v })" @release="ed.commitProps('Loop step')" />
          <Slider id="conv-dev" name="Closer on bends" :value="conv.dev" :display="pct(conv.dev)" :reset-to="0.3" @update:value="(v) => ed.setConv(group.id, { dev: v })" @release="ed.commitProps('Closer on bends')" />
          <Slider id="conv-volume" name="Volume" :value="conv.volume || 0" :min="0" :max="0.03" :step="0.0005" :display="mm(conv.volume || 0)" :reset-to="0" title="Lift the hair off the head: little at the root, the full amount from 6 cm along" @update:value="(v) => ed.setConv(group.id, { volume: v })" @release="ed.commitProps('Volume')" />
          <Slider id="conv-orient" name="Loops across the lock" :value="conv.loopOrient" :display="pct(conv.loopOrient)" :reset-to="0.8" @update:value="(v) => ed.setConv(group.id, { loopOrient: v })" @release="ed.commitProps('Loop orientation')" />
          <div class="setting mt-2" style="display: flex; align-items: center; justify-content: space-between"><span class="small">Mirror across the head</span><Toggle id="group-sym" :model-value="group.sym" label="Mirror across the head" @update:model-value="(v) => ed.setProps('group', group.id, { sym: v }, v ? 'Mirror on' : 'Mirror off')" /></div>
          <Btn v-if="group.sym" id="bake-mirror" class="mt-2" variant="ghost" icon="copy" block title="Make the mirrored half real, editable curves in a group of its own" @click="ed.bakeMirror(group.id)">Make the mirror real</Btn>
          <div class="caption mt-2">Tips</div>
          <Segmented id="conv-tip" :model-value="conv.tip" :options="tips" block label="Tips" @update:model-value="(v) => ed.setConv(group.id, { tip: v }, 'Tips')" />
        </template>
        <template v-else-if="guide">
          <div class="caption">{{ guide.name }} · across {{ guide.hits.length }} curves</div>
          <Slider id="guide-density" class="mt-2" name="Loop density" :value="guide.density" :min="0.25" :max="4" :step="0.05" :display="`${guide.density.toFixed(2)}×`" :reset-to="1" @update:value="(v) => ed.setProps('guide', guide.id, { density: v })" @release="ed.commitProps('Loop density')" />
          <Slider id="guide-radius" name="Radius" :value="guide.radius" :min="0" :max="20" :step="0.5" :display="`${guide.radius} loops`" :reset-to="4" @update:value="(v) => ed.setProps('guide', guide.id, { radius: v })" @release="ed.commitProps('Guide radius')" />
          <Slider id="guide-blend" name="Fade" :value="guide.blend" :display="pct(guide.blend)" :reset-to="1" @update:value="(v) => ed.setProps('guide', guide.id, { blend: v })" @release="ed.commitProps('Guide fade')" />
        </template>
        <template v-else-if="ed.sel.anchors.length">
          <div class="caption">{{ ed.sel.anchors.length }} anchor{{ ed.sel.anchors.length === 1 ? '' : 's' }} selected. Drag to move{{ ed.sel.anchors.length >= 2 ? ', or weld them into one (J)' : '' }}{{ ed.sel.anchors.length === 2 ? '. In Flat lock drawing, a new lock branches from between them' : '' }}.</div>
          <div v-if="zipN.up >= 2 || zipN.down >= 2" style="display: flex; gap: 6px" class="mt-2">
            <Btn v-if="zipN.up >= 2" id="zip-up" class="grow" variant="ghost" icon="merge" :title="`Pull the ${zipN.up} curves above this anchor into one trunk`" @click="ed.zip('up')">Zip {{ zipN.up }} above</Btn>
            <Btn v-if="zipN.down >= 2" id="zip-down" class="grow" variant="ghost" icon="merge" :title="`Pull the ${zipN.down} curves below this anchor into one trunk`" @click="ed.zip('down')">Zip {{ zipN.down }} below</Btn>
          </div>
        </template>
        <template v-else>
          <div class="caption">Nothing selected. Draw curves on the head, select two and add a wall. Select a group for its colour and how it converts.</div>
          <KeyValues class="mt-2" :items="counts" />
        </template>
        <template v-if="totals">
          <div class="caption" style="margin-top: 20px">Converted</div>
          <KeyValues id="converted" class="mt-2" :items="totals" />
        </template>
        <div class="caption mt-2" style="margin-top: 20px">Display</div>
        <div class="setting" style="display: flex; align-items: center; justify-content: space-between"><span class="small">Walls</span><Toggle id="show-walls" v-model="showWalls" label="Show walls" /></div>
        <KeyValues class="mt-2" :items="display" />
        <Segmented id="backend" class="mt-2" v-model="backendChoice" :options="backends" block label="Renderer" />
        <template #foot>
          <a id="credit" class="caption" :href="CREDIT_URL" target="_blank" rel="noopener">{{ CREDIT_TEXT }}</a>
        </template>
      </Panel>
    </main>
    <Dialog v-if="about" :title="APP_NAME" icon="info">
      <template #body>
        <p id="about-credit"><a :href="CREDIT_URL" target="_blank" rel="noopener">{{ CREDIT_TEXT }}</a>.</p>
        <p class="caption mt-2">Adapted from Stylized HairMesh Creator V1 with the author's written permission, and released under the Apache License 2.0 with her agreement. Rigging by hair-locks. Built on the VRMXG engine. Head: Spec, the VRMXA base model (VRM Public License 1.0).</p>
      </template>
      <template #actions><Btn id="about-close" @click="about = false">Close</Btn></template>
    </Dialog>
    <Dialog v-if="newMenu" title="New document" icon="file">
      <template #body>
        <p class="caption">The document open now is replaced; Undo brings it back.</p>
        <div class="vstack mt-2" style="display: flex; flex-direction: column; gap: 6px">
          <Btn id="new-blockout" icon="layers" @click="newFrom('blockout')">Block out: Fringe, Sides and Back groups and the crown</Btn>
          <Btn id="new-sample" variant="ghost" icon="sparkles" @click="newFrom('sample')">The sample hair</Btn>
          <Btn id="new-empty" variant="ghost" icon="file" @click="newFrom('empty')">Empty</Btn>
        </div>
      </template>
      <template #actions><Btn id="new-cancel" variant="ghost" @click="newMenu = false">Cancel</Btn></template>
    </Dialog>
    <Dialog v-if="exporting" :title="embedded ? 'Keep the hair piece' : 'Export the hair item'" :icon="embedded ? 'check' : 'download'">
      <template #body>
        <p class="caption">{{ embedded ? (previous ? `The next revision of “${previous.name}”, worn by this character.` : 'A hair piece kept in this character and worn.') : 'A VRMXW hair item' }}: the hair rigged with spring bones, placed for Spec, with this document inside so it opens here again.</p>
        <label class="caption mt-2" for="export-name">Name</label>
        <input id="export-name" v-model="exportForm.name" class="field" />
        <label class="caption mt-2" for="export-author">Made by</label>
        <input id="export-author" v-model="exportForm.author" class="field" placeholder="Your name or handle" />
        <label class="caption mt-2" for="export-licence">Licence</label>
        <select id="export-licence" v-model="exportForm.licence" class="field">
          <option v-for="l in LICENCES" :key="l.url" :value="l.url">{{ l.name }}</option>
        </select>
        <Note v-if="exportError" class="mt-2" kind="warn">{{ exportError }}</Note>
      </template>
      <template #actions>
        <Btn id="export-cancel" variant="ghost" @click="exporting = false">Cancel</Btn>
        <Btn id="export-go" :icon="embedded ? 'check' : 'download'" :disabled="busy" @click="doExport">{{ embedded ? 'Keep' : 'Export' }}</Btn>
      </template>
    </Dialog>
    <Dialog v-if="tryOnBytes" title="Try on" icon="shirt" wide>
      <template #body>
        <TryOn ref="tryOnView" :bytes="tryOnBytes" :renderer="renderer" @ready="(r) => (tryOnInfo = r)" />
        <p v-if="tryOnInfo" id="tryon-info" class="caption mt-2">{{ tryOnInfo.springJoints ?? '—' }} spring joints on Spec, drawn with {{ tryOnInfo.backend }}.</p>
      </template>
      <template #actions><Btn id="tryon-close" @click="tryOnBytes = null">Close</Btn></template>
    </Dialog>
  </div>
</template>
