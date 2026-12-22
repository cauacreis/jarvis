<script setup lang="ts">
import { computed } from 'vue'
import { PHASES, PHASE_LABELS, type Phase } from '@shared/types'

const props = defineProps<{ phase: Phase }>()
const current = computed(() => Math.max(0, PHASES.indexOf(props.phase)))

function segmentClass(index: number) {
  if (index === current.value) return 'bg-accent'
  return index < current.value ? 'bg-fg/30' : 'bg-fg/8'
}
</script>

<template>
  <div>
    <div class="flex gap-1" role="img" :aria-label="`Etapa ${current + 1} de ${PHASES.length}: ${PHASE_LABELS[phase]}`">
      <span
        v-for="(item, index) in PHASES"
        :key="item"
        class="h-1 flex-1 rounded-full transition-colors duration-300"
        :class="segmentClass(index)"
        :title="PHASE_LABELS[item]"
      />
    </div>
    <p class="mt-2 flex items-center gap-2 text-[13px] text-fg-2">
      <span class="meta">{{ current + 1 }}/{{ PHASES.length }}</span>
      {{ PHASE_LABELS[phase] }}
    </p>
  </div>
</template>
