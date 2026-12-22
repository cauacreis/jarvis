<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { confirmState } from '@/ui'

const confirmButton = ref<HTMLButtonElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)

function close(ok: boolean) {
  const current = confirmState.current
  confirmState.current = null
  current?.resolve(ok)
}

watch(
  () => confirmState.current,
  (current) => {
    // Em ação destrutiva, o foco começa em Cancelar.
    if (current) void nextTick(() => (current.danger ? cancelButton.value : confirmButton.value)?.focus())
  },
)

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close(false)
  }
}
</script>

<template>
  <Transition name="fundo">
    <div
      v-if="confirmState.current"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6"
      @mousedown.self="close(false)"
      @keydown="onKeydown"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirmar-titulo"
        aria-describedby="confirmar-texto"
        class="entra w-full max-w-[420px] rounded-2xl border hairline bg-card p-6 shadow-float"
      >
        <h2 id="confirmar-titulo" class="text-[16px] font-medium leading-6">{{ confirmState.current.title }}</h2>
        <p id="confirmar-texto" class="mt-2 text-[14px] leading-[22px] text-fg-2">{{ confirmState.current.body }}</p>
        <div class="mt-6 flex justify-end gap-2">
          <button ref="cancelButton" type="button" class="btn btn-quiet btn-sm" @click="close(false)">Cancelar</button>
          <button
            ref="confirmButton"
            type="button"
            class="btn btn-sm"
            :class="confirmState.current.danger ? 'btn-danger' : 'btn-primary'"
            @click="close(true)"
          >
            {{ confirmState.current.confirmLabel }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
