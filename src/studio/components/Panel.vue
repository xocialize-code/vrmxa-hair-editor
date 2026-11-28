<!-- A panel with a head, a body and a foot. side: left | right.
     `bare` drops the head and body wrappers, for a panel that lays out its own content. -->
<script setup>
defineProps({ side: { type: String, default: 'left' }, title: String, caption: String, bare: Boolean, footColumn: Boolean, footTight: Boolean });
</script>
<template>
  <aside :class="['panel', { right: side === 'right' }]">
    <slot name="top" />
    <template v-if="bare"><slot /></template>
    <template v-else>
      <div class="panel-head">
        <h2 :class="{ grow: $slots['head-end'] || caption }">{{ title }}</h2>
        <span v-if="caption" class="caption">{{ caption }}</span>
        <slot name="head-end" />
      </div>
      <div class="panel-body"><slot /></div>
    </template>
    <div v-if="$slots.foot" :class="['panel-foot', { col: footColumn }]" :style="footColumn ? { alignItems: 'stretch', gap: footTight ? 'var(--s-1)' : undefined } : undefined"><slot name="foot" /></div>
  </aside>
</template>
