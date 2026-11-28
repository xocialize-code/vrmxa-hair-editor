<!-- A profile, drawn and edited in 2D (V1's profileEditor): x across the lock, y outward (up here). Drag a point to
     move it (Shift snaps to 0.05), click an edge to add a point there, double-click a point to take it away. -->
<script setup>
import { ref } from 'vue';

const props = defineProps({ points: { type: Array, required: true }, ghost: { type: Array, default: null } });
const emit = defineEmits(['move', 'release', 'insert', 'remove']);
const svg = ref(null);
let drag = null;
const S = 1.25; // the view: −1.25…1.25 on both axes

const toXY = (e) => {
  const r = svg.value.getBoundingClientRect();
  let x = ((e.clientX - r.left) / r.width) * 2 * S - S, y = S - ((e.clientY - r.top) / r.height) * 2 * S;
  if (e.shiftKey) { x = Math.round(x / 0.05) * 0.05; y = Math.round(y / 0.05) * 0.05; }
  return [Math.max(-2, Math.min(2, x)), Math.max(-2, Math.min(2, y))];
};
const path = (P) => (P?.length ? `${P.map((q, i) => `${i ? 'L' : 'M'}${q[0]} ${-q[1]}`).join(' ')} Z` : '');
const edges = () => props.points.map((a, j) => [a, props.points[(j + 1) % props.points.length], j]);

function down(e, j) { e.preventDefault(); drag = j; svg.value.setPointerCapture?.(e.pointerId); }
function move(e) { if (drag !== null) emit('move', drag, toXY(e)); }
function up() { if (drag !== null) { drag = null; emit('release'); } }
</script>

<template>
  <svg ref="svg" class="profile-editor" :viewBox="`${-S} ${-S} ${2 * S} ${2 * S}`" @pointermove="move" @pointerup="up" @pointercancel="up">
    <line :x1="-S" y1="0" :x2="S" y2="0" class="axis" />
    <line x1="0" :y1="-S" x2="0" :y2="S" class="axis" />
    <text :x="S - 0.05" :y="-S + 0.18" class="label" text-anchor="end">out</text>
    <path v-if="ghost" :d="path(ghost)" class="ghost" />
    <path :d="path(points)" class="shape" />
    <line v-for="[a, b, j] in edges()" :key="`e${j}`" :x1="a[0]" :y1="-a[1]" :x2="b[0]" :y2="-b[1]" class="edge" @click="emit('insert', j)" />
    <circle v-for="(q, j) in points" :key="`p${j}`" :cx="q[0]" :cy="-q[1]" r="0.07" class="point" :class="{ first: j === 0 }" @pointerdown="down($event, j)" @dblclick.stop="emit('remove', j)" />
  </svg>
</template>

<style scoped>
.profile-editor { width: 100%; aspect-ratio: 1; display: block; background: var(--c-surface-2, rgba(127, 127, 127, 0.08)); border-radius: 6px; touch-action: none; }
.axis { stroke: currentColor; opacity: 0.15; stroke-width: 0.01; }
.label { font-size: 0.12px; fill: currentColor; opacity: 0.4; }
.shape { fill: var(--c-accent, #2f6fed); fill-opacity: 0.15; stroke: var(--c-accent, #2f6fed); stroke-width: 0.02; }
.ghost { fill: none; stroke: currentColor; stroke-opacity: 0.3; stroke-width: 0.015; stroke-dasharray: 0.05 0.04; }
.edge { stroke: transparent; stroke-width: 0.12; cursor: copy; }
.point { fill: var(--c-surface, #fff); stroke: var(--c-accent, #2f6fed); stroke-width: 0.025; cursor: grab; }
.point.first { fill: var(--c-accent, #2f6fed); }
</style>
