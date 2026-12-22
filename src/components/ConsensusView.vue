<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Copy, Download, Printer } from 'lucide-vue-next'
import type { ConsensusDocument } from '@shared/types'
import type { StreamState } from '@/store'
import { fullDate, toastError } from '@/ui'
import MarkdownText from './MarkdownText.vue'
import { assistantName } from '@/store'

const props = defineProps<{ sessionId: string; document: ConsensusDocument | null; stream: StreamState | null }>()

const copied = ref(false)
const content = computed(() => (props.stream ? props.stream.content : (props.document?.content ?? '')))

async function copy() {
  if (!props.document) return
  try {
    await navigator.clipboard.writeText(props.document.content)
    copied.value = true
    setTimeout(() => (copied.value = false), 1500)
  } catch {
    toastError(new Error('Não consegui copiar.'))
  }
}

function print() {
  window.print()
}
</script>

<template>
  <div class="mx-auto max-w-[48rem] px-6 py-8">
    <div class="mb-4 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
      <p class="label">Documento de consenso</p>
      <span v-if="document && !stream" class="meta">{{ fullDate(document.createdAt) }}</span>
      <span v-if="stream" class="flex items-center gap-2 text-[13px] text-fg-3">
        <span class="ponto-vivo size-1.5 rounded-full bg-accent" />
        {{ stream.status }}
      </span>
      <div class="flex-1" />
      <div v-if="document && !stream" class="flex items-center gap-1">
        <button type="button" class="btn btn-quiet btn-xs" @click="copy">
          <Check v-if="copied" :size="16" :stroke-width="1.5" />
          <Copy v-else :size="16" :stroke-width="1.5" />
          {{ copied ? 'Copiado' : 'Copiar' }}
        </button>
        <a class="btn btn-quiet btn-xs" :href="`/api/sessions/${sessionId}/export`" download>
          <Download :size="16" :stroke-width="1.5" />
          Markdown
        </a>
        <button type="button" class="btn btn-quiet btn-xs" title="Abre a impressão; escolha Salvar como PDF" @click="print">
          <Printer :size="16" :stroke-width="1.5" />
          PDF
        </button>
      </div>
    </div>
    <article class="documento-impresso rounded-2xl border hairline bg-card px-6 py-8 sm:px-10 sm:py-10">
      <MarkdownText v-if="content" :text="content" />
      <p v-else-if="stream" class="text-[14px] text-fg-3">O documento aparece aqui enquanto é escrito.</p>
      <p v-else class="text-[14px] leading-[22px] text-fg-3">
        Esta sessão foi encerrada sem documento. Reabra e encerre de novo para {{ assistantName }} escrever um.
      </p>
    </article>
  </div>
</template>
