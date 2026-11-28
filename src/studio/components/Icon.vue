<!-- One icon from the set the design uses (lucide), by its kebab-case name. size: '' | 'sm' | 'lg' -->
<script setup>
import { computed } from 'vue';
import { icons } from '@/icons.js';
const props = defineProps({ name: { type: String, required: true }, size: { type: String, default: '' } });
const comp = computed(() => {
  const c = icons[props.name];
  if (!c && import.meta.env.DEV) console.warn(`[Icon] no icon named "${props.name}"`);
  return c;
});
</script>
<template><component :is="comp" v-if="comp" :class="['ico', size]" :stroke-width="1.75" aria-hidden="true" /></template>
