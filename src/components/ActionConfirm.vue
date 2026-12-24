<script setup lang="ts">
import { ref } from 'vue'
import type { ConfirmRequest } from '@shared/types'
import { answerConfirm } from '@/store'
import { toastError } from '@/ui'

// A pergunta antes do que não tem volta. Ela não rouba o teclado: quem está escrevendo
// poderia dizer sim sem ler.
const props = defineProps<{ request: ConfirmRequest }>()
const answering = ref(false)

async function answer(yes: boolean) {
  if (answering.value) return
  answering.value = true
  try {
    await answerConfirm(props.request.id, yes)
  } catch (error) {
    toastError(error)
  } finally {
    answering.value = false
  }
}
</script>

<template>
  <section class="rounded-2xl border border-fg/16 bg-card p-4" role="alert" :aria-labelledby="`pergunta-${request.id}`">
    <h2 :id="`pergunta-${request.id}`" class="text-[14px] font-medium leading-5">{{ request.question }}</h2>
    <ul v-if="request.details.length" class="mt-2 max-h-40 overflow-y-auto rounded-lg bg-base px-3 py-2 font-mono text-[12px] leading-5 text-fg-2">
      <li v-for="(detail, i) in request.details" :key="i" class="whitespace-pre-wrap break-all">{{ detail }}</li>
    </ul>
    <div class="mt-4 flex justify-end gap-2">
      <button type="button" class="btn btn-quiet btn-sm" :disabled="answering" @click="answer(false)">Cancelar</button>
      <button type="button" class="btn btn-sm" :class="request.danger ? 'btn-danger' : 'btn-primary'" :disabled="answering" @click="answer(true)">
        {{ request.yes }}
      </button>
    </div>
  </section>
</template>
