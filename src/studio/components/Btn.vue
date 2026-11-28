<!-- A button, or a link that looks like one (`to`). variant: '' | 'primary' | 'ghost' | 'danger' -->
<script setup>
import Icon from './Icon.vue';
defineProps({
  variant: { type: String, default: '' },
  icon: String, // before the words
  iconSize: { type: String, default: '' },
  trail: String, // after the words, small
  iconOnly: Boolean, // a square button with just the icon
  on: Boolean,
  size: { type: String, default: '' }, // '' | 'lg' | 'xs'
  block: Boolean,
  disabled: Boolean,
  to: [String, Object],
  title: String,
});
</script>
<template>
  <component
    :is="to ? 'RouterLink' : 'button'"
    :to="to"
    :type="to ? undefined : 'button'"
    :class="['btn', variant, size, { on, block, icon: iconOnly, disabled }]"
    :disabled="!to && disabled ? true : undefined"
    :aria-disabled="disabled || undefined"
    :title="title"
    :aria-label="iconOnly ? title : undefined"
  >
    <Icon v-if="icon" :name="icon" :size="iconSize" />
    <slot />
    <Icon v-if="trail" :name="trail" size="sm" />
  </component>
</template>
