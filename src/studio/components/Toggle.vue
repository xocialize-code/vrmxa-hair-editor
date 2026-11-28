<!-- A switch. Drawn, and it flips when clicked; nothing is wired to it yet. -->
<script setup>
defineProps({ label: String });
const on = defineModel({ type: Boolean, default: false });
</script>
<template>
  <button type="button" role="switch" :aria-checked="on" :aria-label="label" :class="['toggle', { on }]" @click.stop="on = !on"></button>
</template>
