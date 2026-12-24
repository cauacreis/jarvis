<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { X } from 'lucide-vue-next'
import type { MessageImage } from '@shared/types'
import { photoUrl } from '@/camera'

const props = defineProps<{ messageId: string; image: MessageImage }>()
const enlarged = ref(false)
const thumb = ref<HTMLButtonElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const description = props.image.camera ? 'Foto da câmera' : 'Imagem enviada'

function enlarge() {
  enlarged.value = true
  void nextTick(() => closeButton.value?.focus())
}
function close() {
  enlarged.value = false
  thumb.value?.focus()
}
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  close()
}
</script>

<template>
  <button
    ref="thumb"
    type="button"
    class="block w-fit max-w-full overflow-hidden rounded-xl border hairline transition-colors hover:border-fg/20"
    title="Ver maior"
    @click="enlarge"
  >
    <img
      :src="photoUrl(messageId, true)"
      :width="image.width"
      :height="image.height"
      :alt="description"
      class="block h-auto max-h-[240px] w-auto max-w-full sm:max-w-[360px]"
      loading="lazy"
      decoding="async"
    />
  </button>
  <Teleport to="body">
    <Transition name="fundo">
      <div
        v-if="enlarged"
        role="dialog"
        aria-modal="true"
        :aria-label="description"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
        @click="close"
        @keydown="onKeydown"
      >
        <img :src="photoUrl(messageId)" :alt="description" class="max-h-full max-w-full rounded-lg object-contain" />
        <button
          ref="closeButton"
          type="button"
          class="btn btn-icon absolute right-4 top-4 bg-black/60 text-white hover:bg-black/80"
          aria-label="Fechar"
          title="Fechar (Esc)"
        >
          <X :size="16" :stroke-width="1.5" />
        </button>
      </div>
    </Transition>
  </Teleport>
</template>
