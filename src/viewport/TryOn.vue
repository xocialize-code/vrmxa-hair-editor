<!-- Try on: the exported hair merged onto Spec, on a stage of its own, with a clip playing so its springs move (plan
     §7 step 7: the hair item merges onto spec.vrm with its springs and loads in three-vrm). -->
<script setup>
import { ref, shallowRef, onMounted, onBeforeUnmount, watch } from 'vue';
import { createStage, rendererChoice } from '@/stage/engine.js';
import Segmented from '@/components/Segmented.vue';

const props = defineProps({
  bytes: { type: Uint8Array, required: true }, // the merged VRM
  renderer: { type: String, default: '' },
});
const emit = defineEmits(['ready', 'failed']);
const host = ref(null), stage = shallowRef(null), status = ref('Putting the hair on…'), failed = ref('');
const motion = ref('dance');
const motions = [{ value: 'still', label: 'Still' }, { value: 'idle', label: 'Idle' }, { value: 'dance', label: 'Dance' }];

async function play(name) {
  const s = stage.value;
  if (!s) return;
  if (name === 'still') { s.setPose('relaxed'); return; }
  const res = await fetch(`models/clips/${name}.vrma`);
  if (!res.ok) { status.value = 'No clips here (npm run spec copies them): standing still'; s.setPose('relaxed'); return; }
  await s.play({ key: name, bytes: new Uint8Array(await res.arrayBuffer()), loop: true });
}
watch(motion, (m) => play(m));

onMounted(async () => {
  try {
    const s = await createStage(host.value, { renderer: rendererChoice(props.renderer), onLost: (m) => { failed.value = m; } });
    stage.value = s;
    const buf = props.bytes.buffer.slice(props.bytes.byteOffset, props.bytes.byteOffset + props.bytes.byteLength);
    const loaded = await s.load(buf, { live: true });
    s.setFraming('bust');
    await loaded.ready;
    await play(motion.value);
    status.value = '';
    const springs = s.model?.springBoneManager?.joints?.size ?? null;
    emit('ready', { backend: s.backend, springJoints: springs });
  } catch (e) {
    failed.value = String(e?.message || e);
    status.value = '';
    emit('failed', failed.value);
  }
});
onBeforeUnmount(() => stage.value?.dispose());
defineExpose({ get stage() { return stage.value; } });
</script>

<template>
  <div class="tryon">
    <div ref="host" class="tryon-stage"></div>
    <p v-if="status" class="tryon-note">{{ status }}</p>
    <p v-if="failed" class="tryon-note err">{{ failed }}</p>
    <Segmented id="tryon-motion" v-model="motion" :options="motions" label="Motion" />
  </div>
</template>

<style scoped>
.tryon { display: flex; flex-direction: column; gap: 8px; }
.tryon-stage { position: relative; width: min(560px, 70vw); height: min(560px, 60vh); border-radius: 8px; overflow: hidden; background: var(--c-surface-2, #111); }
.tryon-note { margin: 0; font-size: 12px; color: var(--c-text-2, #999); }
.tryon-note.err { color: var(--c-danger, #e55); }
</style>
