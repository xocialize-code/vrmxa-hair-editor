<!-- A note. kind: '' | info | ok | warn. An icon fits the kind unless one is given (or `plain`). -->
<script setup>
import { computed } from 'vue';
import Icon from './Icon.vue';
const props = defineProps({ kind: { type: String, default: '' }, icon: String, iconClass: String, plain: Boolean });
const shown = computed(() => (props.plain ? null : props.icon || { info: 'info', ok: 'circle-check', warn: 'triangle-alert' }[props.kind] || null));
</script>
<template><div :class="['note', kind]"><Icon v-if="shown" :name="shown" :class="iconClass" /><span><slot /></span></div></template>
