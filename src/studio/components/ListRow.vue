<!-- A row in a list. Lead with an icon or a thumbnail; a name and an optional line under it;
     a caption at the end. Slots replace any part: lead, default (the middle), end. -->
<script setup>
import Icon from './Icon.vue';
defineProps({
  as: { type: String, default: 'div' }, to: [String, Object], on: Boolean,
  icon: String, iconSize: { type: String, default: '' }, iconClass: String, thumb: String,
  name: String, sub: String, caption: String, muted: Boolean, top: Boolean,
});
</script>
<template>
  <component :is="to ? 'RouterLink' : as" :to="to" :type="as === 'button' && !to ? 'button' : undefined" :class="['list-row', { on }]" :style="top ? { alignItems: 'flex-start' } : undefined">
    <slot name="lead"><Icon v-if="icon" :name="icon" :size="iconSize" :class="iconClass" /><img v-if="thumb" class="thumb" :src="thumb" alt="" /></slot>
    <slot>
      <div v-if="sub" class="grow"><div class="name truncate">{{ name }}</div><div class="sub">{{ sub }}</div></div>
      <span v-else :class="['name grow', { muted }]">{{ name }}</span>
    </slot>
    <span v-if="caption" class="caption">{{ caption }}</span>
    <slot name="end" />
  </component>
</template>
