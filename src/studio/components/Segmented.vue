<!-- A segmented control: one of a few choices. options: strings, or { value, label, icon }.
     A radio group (TST-2); with an `id`, each choice is `<id>-<value>` (view-front, view-side). -->
<script setup>
import { computed } from 'vue';
import Icon from './Icon.vue';
import { childId } from '@/ids.js';
const props = defineProps({ options: { type: Array, required: true }, block: Boolean, label: String, id: String });
const items = computed(() => props.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : { label: o.value, ...o })));
const model = defineModel({ type: String });
const current = computed(() => model.value ?? items.value[0]?.value);
</script>
<template>
  <div :id="id" :class="['seg', { block }]" role="radiogroup" :aria-label="label">
    <button v-for="o in items" :id="childId(id, o.value)" :key="o.value" type="button" role="radio" :aria-checked="o.value === current" :aria-label="o.label ? undefined : o.title" :class="{ on: o.value === current }" :title="o.title" @click="model = o.value">
      <Icon v-if="o.icon" :name="o.icon" size="sm" />{{ o.label }}
    </button>
  </div>
</template>
