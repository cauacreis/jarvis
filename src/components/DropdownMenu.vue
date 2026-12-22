<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { Ellipsis } from 'lucide-vue-next'
import type { MenuItem } from '@/ui'

defineProps<{ items: MenuItem[]; label: string }>()

const open = ref(false)
const root = ref<HTMLElement | null>(null)

function onDocument(event: MouseEvent) {
  if (root.value && !root.value.contains(event.target as Node)) setOpen(false)
}
function setOpen(value: boolean) {
  open.value = value
  if (value) document.addEventListener('mousedown', onDocument)
  else document.removeEventListener('mousedown', onDocument)
}
function choose(item: MenuItem) {
  setOpen(false)
  item.run()
}
onBeforeUnmount(() => document.removeEventListener('mousedown', onDocument))
</script>

<template>
  <div ref="root" class="relative" @keydown.esc.stop="setOpen(false)">
    <button
      type="button"
      class="btn btn-quiet btn-icon"
      :aria-label="label"
      :title="label"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click="setOpen(!open)"
    >
      <Ellipsis :size="16" :stroke-width="1.5" />
    </button>
    <Transition name="surge">
      <div
        v-if="open"
        role="menu"
        class="absolute right-0 top-full z-20 mt-1 min-w-[220px] rounded-xl border hairline bg-card p-1 shadow-float"
      >
        <button
          v-for="item in items"
          :key="item.label"
          type="button"
          role="menuitem"
          class="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors hover:bg-fg/6"
          :class="item.danger ? 'text-bad' : 'text-fg'"
          @click="choose(item)"
        >
          <component :is="item.icon" v-if="item.icon" :size="16" :stroke-width="1.5" :class="item.danger ? '' : 'text-fg-3'" />
          {{ item.label }}
        </button>
      </div>
    </Transition>
  </div>
</template>
