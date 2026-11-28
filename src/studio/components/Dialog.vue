<!-- A dialog over a dimmed screen. It covers the nearest positioned box (a frame, or the whole body). -->
<script setup>
import Icon from './Icon.vue';
defineProps({ title: String, icon: String, iconClass: String, wide: Boolean });
</script>
<template>
  <div class="scrim"></div>
  <div :class="['dialog', { wide }]" role="dialog" :aria-label="title">
    <h3><Icon v-if="icon" :name="icon" :class="iconClass" />{{ title }}</h3>
    <p v-if="$slots.default"><slot /></p>
    <slot name="body" />
    <div class="actions"><slot name="actions" /></div>
  </div>
</template>
