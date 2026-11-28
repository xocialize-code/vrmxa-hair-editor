<!-- A colour to choose: its name, a swatch with the system's colour picker behind it, and a reset
     that shows once it has changed. The picker is a real <input type="color"> (TST-2) with the id
     colour-<name> unless one is given; it emits update:value with a CSS hex colour. -->
<script setup>
import { computed } from 'vue';
import { slug } from '@/ids.js';
const props = defineProps({ name: { type: String, required: true }, value: { type: String, default: '#ffffff' }, changed: Boolean, id: String, caption: String });
const emit = defineEmits(['update:value', 'reset']);
const base = computed(() => props.id || `colour-${slug(props.name)}`);
</script>
<template>
  <div :class="['colour-row', { changed }]">
    <label class="swatch-pick" :for="base"><span class="swatch round" :style="{ background: value }"></span><input :id="base" type="color" :value="value" :aria-label="name" @input="emit('update:value', $event.target.value)" /></label>
    <div class="grow"><div class="small">{{ name }}</div><div v-if="caption" class="caption">{{ caption }}</div></div>
    <span class="caption num">{{ value }}</span>
    <button :id="`${base}-reset`" type="button" class="reset small" :aria-label="`Reset ${name}`" @click="emit('reset')">Reset</button>
  </div>
</template>
