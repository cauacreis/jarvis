<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Check,
  Copy,
  Crosshair,
  MapPin,
  Mic,
  Microscope,
  Pencil,
  PenLine,
  RotateCcw,
  Signpost,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-vue-next'
import { isOrder, LIMITS, type Message } from '@shared/types'
import { assistantName, rateMessage } from '@/store'
import { seconds, time, toastError, ui } from '@/ui'
import ActionList from './ActionList.vue'
import AudioPlayer from './AudioPlayer.vue'
import InlineEditor from './InlineEditor.vue'
import MessagePhoto from './MessagePhoto.vue'
import MarkdownText from './MarkdownText.vue'
import ThinkingBlock from './ThinkingBlock.vue'

const props = defineProps<{
  message: Message
  canRegenerate: boolean
  canEdit: boolean
  /** Áudio ainda sendo transcrito: quanto já foi, em porcentagem. */
  listening?: number
}>()
const emit = defineEmits<{ regenerate: []; edit: [content: string] }>()

const ACTION_ICONS = { aprofundar: Microscope, caminhos: Signpost, atacar: Crosshair, onde: MapPin } as const

const isUser = computed(() => props.message.role === 'user')
/** Um pedido atendido na hora, sem modelo: não há resposta a avaliar nem a refazer. */
const order = computed(() => isOrder(props.message))
const copied = ref(false)
const correcting = ref(false)
const editing = ref(false)

// Um áudio comprido vira muito texto: aparece o começo, e o resto a um clique.
const LONG_TRANSCRIPT = 900
const unfolded = ref(false)
const folds = computed(() => !!props.message.audio && props.message.content.length > LONG_TRANSCRIPT)
const editLabel = computed(() => (props.message.audio ? 'Corrigir o texto e enviar de novo' : 'Editar e enviar de novo'))

const meta = computed(() => {
  const parts: string[] = []
  if (props.message.model) parts.push(props.message.model.replace(/^@[^/]+\//, ''))
  if (props.message.durationMs) parts.push(seconds(props.message.durationMs))
  return parts.join(' · ')
})

async function copy() {
  try {
    await navigator.clipboard.writeText(props.message.content)
    copied.value = true
    setTimeout(() => (copied.value = false), 1500)
  } catch {
    toastError(new Error('Não consegui copiar.'))
  }
}

async function rate(value: -1 | 1) {
  const next = props.message.rating === value ? 0 : value
  try {
    await rateMessage(props.message.sessionId, props.message.id, { rating: next })
    // Resposta ruim: o jeito certo de responder é o que mais ensina.
    if (next === -1 && !props.message.correction) correcting.value = true
  } catch (error) {
    toastError(error)
  }
}

async function saveCorrection(text: string) {
  try {
    await rateMessage(props.message.sessionId, props.message.id, { correction: text })
    correcting.value = false
  } catch (error) {
    toastError(error)
  }
}

async function clearCorrection() {
  try {
    await rateMessage(props.message.sessionId, props.message.id, { correction: null })
  } catch (error) {
    toastError(error)
  }
}

function saveEdit(text: string) {
  editing.value = false
  if (text !== props.message.content) emit('edit', text)
}
</script>

<template>
  <article :data-seq="message.seq" class="group -mx-3 scroll-mt-24 rounded-xl px-3 py-2">
    <header class="mb-1.5 flex h-6 items-center gap-2">
      <span class="rastro" :class="{ ativo: ui.hoverSeq === message.seq }">{{ message.seq }}</span>
      <span class="text-[13px] font-medium" :class="isUser ? 'text-fg-2' : 'text-fg'">{{ isUser ? 'Você' : assistantName }}</span>
      <span class="meta">{{ time(message.createdAt) }}</span>
      <Mic v-if="message.via === 'voz'" :size="14" :stroke-width="1.5" class="shrink-0 text-fg-3" aria-label="Falada na ligação" />
      <span v-if="!isUser && message.depth === 'profundo'" class="text-[12px] text-fg-3">Profundo</span>
      <div
        v-if="isUser && !editing && listening === undefined"
        class="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
      >
        <button type="button" class="btn btn-quiet btn-icon-sm" :aria-label="copied ? 'Copiado' : 'Copiar'" :title="copied ? 'Copiado' : 'Copiar'" @click="copy">
          <Check v-if="copied" :size="16" :stroke-width="1.5" />
          <Copy v-else :size="16" :stroke-width="1.5" />
        </button>
        <button
          v-if="canEdit && !message.action"
          type="button"
          class="btn btn-quiet btn-icon-sm"
          :aria-label="editLabel"
          :title="editLabel"
          @click="editing = true"
        >
          <Pencil :size="16" :stroke-width="1.5" />
        </button>
      </div>
    </header>

    <template v-if="isUser">
      <MessagePhoto v-if="message.image" class="mb-3" :message-id="message.id" :image="message.image" />
      <AudioPlayer v-if="message.audio" class="mb-2.5" :message-id="message.id" :duration-ms="message.audio.durationMs" :peaks="message.audio.peaks" />
      <p v-if="listening !== undefined" class="flex items-baseline gap-2 text-[14px] text-fg-3" role="status">
        {{ assistantName }} está ouvindo
        <span v-if="listening > 0" class="meta" aria-hidden="true">{{ listening }}%</span>
      </p>
      <InlineEditor
        v-else-if="editing"
        :initial="message.content"
        :maxlength="LIMITS.message"
        save-label="Enviar de novo"
        @save="saveEdit"
        @cancel="editing = false"
      />
      <p v-else-if="message.action" class="inline-flex items-center gap-2 text-[15px] leading-6">
        <component :is="ACTION_ICONS[message.action]" :size="16" :stroke-width="1.5" class="text-fg-3" />
        {{ message.content }}
      </p>
      <template v-else>
        <p class="whitespace-pre-wrap break-words text-[15px] leading-6" :class="folds && !unfolded ? 'line-clamp-[8]' : ''">{{ message.content }}</p>
        <button v-if="folds" type="button" class="btn btn-quiet btn-xs -ml-2.5 mt-1" @click="unfolded = !unfolded">
          {{ unfolded ? 'Mostrar menos' : 'Mostrar tudo' }}
        </button>
      </template>
    </template>

    <template v-else>
      <ThinkingBlock v-if="message.thinking" :text="message.thinking" />
      <ActionList v-if="message.actions?.length" :actions="message.actions" :said="message.content" />
      <MarkdownText :text="message.content" />
      <p v-if="message.interrupted" class="mt-2 text-[13px] text-fg-3">
        {{ message.via === 'voz' ? 'Fala interrompida na ligação.' : 'Resposta interrompida antes do fim.' }}
      </p>

      <div v-if="message.correction && !correcting" class="mt-4 rounded-xl border hairline bg-card px-4 py-3">
        <p class="label">Como deveria ter sido</p>
        <p class="mt-1 whitespace-pre-wrap text-[14px] leading-[22px] text-fg-2">{{ message.correction }}</p>
        <div class="mt-2 flex gap-1">
          <button type="button" class="btn btn-quiet btn-xs" @click="correcting = true">Editar</button>
          <button type="button" class="btn btn-quiet btn-xs" @click="clearCorrection">Apagar</button>
        </div>
      </div>
      <div v-if="correcting" class="mt-4">
        <p class="mb-2 text-[13px] leading-5 text-fg-2">
          Escreva como {{ assistantName }} deveria ter respondido. Isso entra nos dados de treino.
        </p>
        <InlineEditor
          :initial="message.correction ?? ''"
          :maxlength="LIMITS.message"
          save-label="Guardar correção"
          @save="saveCorrection"
          @cancel="correcting = false"
        />
      </div>

      <div
        class="mt-2 flex h-7 items-center gap-0.5"
        :class="canRegenerate && !order ? '' : 'opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100'"
      >
        <button type="button" class="btn btn-quiet btn-icon-sm" :aria-label="copied ? 'Copiado' : 'Copiar'" :title="copied ? 'Copiado' : 'Copiar'" @click="copy">
          <Check v-if="copied" :size="16" :stroke-width="1.5" />
          <Copy v-else :size="16" :stroke-width="1.5" />
        </button>
        <button
          v-if="!order"
          type="button"
          class="btn btn-quiet btn-icon-sm"
          :class="message.rating === 1 ? 'text-accent-ink hover:text-accent-ink' : ''"
          aria-label="Boa resposta"
          title="Boa resposta"
          :aria-pressed="message.rating === 1"
          @click="rate(1)"
        >
          <ThumbsUp :size="16" :stroke-width="1.5" />
        </button>
        <button
          v-if="!order"
          type="button"
          class="btn btn-quiet btn-icon-sm"
          :class="message.rating === -1 ? 'text-accent-ink hover:text-accent-ink' : ''"
          aria-label="Resposta ruim"
          title="Resposta ruim"
          :aria-pressed="message.rating === -1"
          @click="rate(-1)"
        >
          <ThumbsDown :size="16" :stroke-width="1.5" />
        </button>
        <button
          v-if="!correcting && !order"
          type="button"
          class="btn btn-quiet btn-icon-sm"
          aria-label="Escrever como deveria ter sido"
          title="Escrever como deveria ter sido"
          @click="correcting = true"
        >
          <PenLine :size="16" :stroke-width="1.5" />
        </button>
        <button
          v-if="canRegenerate && !order"
          type="button"
          class="btn btn-quiet btn-xs"
          title="Gerar outra resposta"
          @click="emit('regenerate')"
        >
          <RotateCcw :size="16" :stroke-width="1.5" />
          Refazer
        </button>
        <span class="meta ml-auto truncate pl-3">{{ meta }}</span>
      </div>
    </template>
  </article>
</template>
