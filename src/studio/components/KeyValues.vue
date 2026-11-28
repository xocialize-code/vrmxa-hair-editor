<!-- A list of names and values. With `heads`, a third column (hers, the base's). -->
<script setup>
defineProps({ items: { type: Array, required: true }, heads: Array });
</script>
<template>
  <dl :class="['kv', { three: heads }]">
    <template v-if="heads"><dt></dt><dd v-for="h in heads" :key="h" class="head">{{ h }}</dd></template>
    <template v-for="row in items" :key="row[0]">
      <dt>{{ row[0] }}</dt>
      <dd :class="{ num: heads }">{{ row[1] }}</dd>
      <dd v-if="heads" class="base">{{ row[2] }}</dd>
    </template>
  </dl>
</template>
