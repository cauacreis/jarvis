<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronRight } from 'lucide-vue-next'

const props = defineProps<{ text: string; live?: boolean; startedAt?: number }>()

const open = ref(false)
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null

watch(
  () => props.live,
  (live) => {
    if (live && !timer) timer = setInterval(() => (now.value = Date.now()), 1000)
    if (!live && timer) {
      clearInterval(timer)
      timer = null
    }
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})

const elapsed = computed(() => (props.startedAt ? Math.max(0, Math.round((now.value - props.startedAt) / 1000)) : 0))
</script>

<template>
  <div class="mb-2">
    <button
      type="button"
      class="-ml-1 inline-flex h-7 items-center gap-1.5 rounded-md px-1 text-[13px] text-fg-3 transition-colors hover:text-fg-2"
      :aria-expanded="open"
      @click="open = !open"
    >
      <ChevronRight :size="16" :stroke-width="1.5" class="transition-transform" :class="open ? 'rotate-90' : ''" />
      <template v-if="live">
        Pensando
        <span class="meta">{{ elapsed }} s</span>
      </template>
      <template v-else>Raciocínio</template>
    </button>
    <div
      v-if="open"
      class="mt-1 max-h-80 overflow-y-auto whitespace-pre-wrap border-l-2 border-fg/10 pl-3 text-[13px] leading-5 text-fg-3"
    >
      {{ text }}
    </div>
  </div>
</template>
