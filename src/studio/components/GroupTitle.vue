<!-- The title of a group in a panel, with an optional count and things at its end. -->
<script setup>
import Icon from './Icon.vue';
defineProps({ title: String, count: [String, Number], icon: String });
</script>
<template>
  <div class="group-title">
    <Icon v-if="icon" :name="icon" size="sm" />
    <slot>{{ title }}<span v-if="count !== undefined" class="count">{{ count }}</span></slot>
    <template v-if="$slots.end"><span class="grow"></span><slot name="end" /></template>
  </div>
</template>
