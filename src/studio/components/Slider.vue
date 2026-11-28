<!-- A slider with its number and a reset that shows once it has changed.
     `centred` marks the middle and fills from it (either way); otherwise it fills from the left.
     Two real inputs (TST-3): a range over the drawn track, and the number field, which tests type
     into. Ids: slider-<name> and slider-<name>-value, unless an id is given. Changing either moves
     the knob here and emits update:value; letting go of the knob, a typed number or a reset emits
     release (work that waits for the drag to end, such as fitting clothes, listens for it). Reset goes back to `resetTo` when given (a default),
     else to `value`. -->
<script setup>
import { ref, computed, watch } from 'vue';
import { slug } from '@/ids.js';
const props = defineProps({
  name: { type: String, required: true },
  value: { type: Number, default: 0 },
  min: { type: Number, default: 0 },
  max: { type: Number, default: 1 },
  step: { type: Number, default: 0.01 },
  centred: Boolean,
  display: String, // the number as shown, with its unit
  changed: Boolean,
  noFill: Boolean,
  id: String,
  resetTo: { type: Number, default: undefined },
});
const emit = defineEmits(['update:value', 'release']);
const current = ref(props.value);
const typed = ref(null); // what the person typed, shown until the value comes from elsewhere
watch(() => props.value, (v) => { current.value = v; typed.value = null; });
const base = computed(() => props.id || `slider-${slug(props.name)}`);
const at = computed(() => Math.min(1, Math.max(0, (current.value - props.min) / (props.max - props.min || 1))));
const fill = computed(() => {
  if (props.noFill) return null;
  const from = props.centred ? Math.min(0.5, at.value) : 0;
  const width = props.centred ? Math.abs(at.value - 0.5) : at.value;
  return width > 0 ? { left: `${+(from * 100).toFixed(3)}%`, width: `${+(width * 100).toFixed(3)}%` } : null;
});
const moved = computed(() => current.value !== props.value);
const shown = computed(() => typed.value ?? (moved.value ? current.value.toFixed(2) : props.display ?? props.value.toFixed(2)));
const width = computed(() => `max(52px, calc(${shown.value.length}ch + 14px))`);
function set(v) {
  if (!Number.isFinite(v)) return;
  current.value = Math.min(props.max, Math.max(props.min, v));
  emit('update:value', current.value);
}
function onRange(e) { typed.value = null; set(parseFloat(e.target.value)); }
// a slider shown as a percentage of 0…1 takes a typed percentage: "60" or "60 %" is 0.6
const percent = computed(() => /%\s*$/.test(props.display || '') && props.max <= 1);
function onField(e) {
  typed.value = e.target.value;
  const n = parseFloat(e.target.value.replace(',', '.'));
  set(percent.value && Number.isFinite(n) ? n / 100 : n);
  emit('release', current.value);
}
function onRelease() { emit('release', current.value); }
function reset() { typed.value = null; current.value = props.resetTo ?? props.value; emit('update:value', current.value); emit('release', current.value); }
</script>
<template>
  <div :class="['slider', { changed: changed || moved }]">
    <div class="name"><label :for="`${base}-value`">{{ name }}</label><button :id="`${base}-reset`" type="button" class="reset small" :aria-label="`Reset ${name}`" @click="reset">Reset</button></div>
    <div class="track">
      <div v-if="centred" class="mid"></div>
      <div v-if="fill" class="fill" :style="fill"></div>
      <div class="knob" :style="{ left: `${+(at * 100).toFixed(3)}%` }"></div>
      <input :id="base" class="track-input" type="range" :min="min" :max="max" :step="step" :value="current" :aria-label="name" :aria-valuetext="shown" @input="onRange" @change="onRelease" />
    </div>
    <input :id="`${base}-value`" class="val" type="text" inputmode="decimal" :value="shown" :style="{ width }" :aria-label="`${name}, value`" @change="onField" />
  </div>
</template>
