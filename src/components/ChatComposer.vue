<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowUp, Crosshair, MapPin, Mic, Microscope, Paperclip, Signpost, Square, Trash2 } from 'lucide-vue-next'
import { LIMITS, QUICK_ACTIONS, QUICK_ACTION_LABELS, type DepthChoice, type QuickAction, type SessionKind } from '@shared/types'
import { AUDIO_ACCEPT, cancelRecording, finishRecording, looksLikeAudio, openClip, prepareListening, recording, startRecording, type Clip } from '@/audio'
import { assistantName, preferredDepth, readAhead, store } from '@/store'
import { offerVoiceInstall, toast, toastError } from '@/ui'
import AudioPlayer from './AudioPlayer.vue'
import RecordingMeter from './RecordingMeter.vue'

const props = withDefaults(
  defineProps<{
    draftKey: string
    /** A conversa desta caixa; sem ela, é uma conversa nova. */
    sessionId?: string | null
    /** O projeto em que a conversa nova vai nascer. */
    projectId?: string | null
    kind?: SessionKind | null
    busy?: boolean
    disabled?: boolean
    placeholder?: string
    autofocus?: boolean
  }>(),
  { sessionId: null, projectId: null, kind: null, busy: false, disabled: false, placeholder: 'Escreva aqui', autofocus: false },
)
const emit = defineEmits<{
  submit: [payload: { content: string; depth: DepthChoice }]
  audio: [clip: Clip, depth: DepthChoice]
  action: [action: QuickAction, depth: DepthChoice]
  stop: []
}>()

const ACTION_ICONS = { aprofundar: Microscope, caminhos: Signpost, atacar: Crosshair, onde: MapPin } as const
const ACTION_HINTS = computed<Record<QuickAction, string>>(() => ({
  aprofundar: `${assistantName.value} faz as perguntas que ainda faltam`,
  caminhos: 'Pelo menos três caminhos, um fora do óbvio, comparados',
  atacar: 'Pré-mortem: por que isso daria errado daqui a um ano',
  onde: 'O que está decidido, o que falta e a próxima pergunta',
}))
const DEPTHS = [
  { value: 'auto', label: 'Automático', hint: 'Conversa rápido e avisa quando a pergunta pede para pensar' },
  { value: 'rapido', label: 'Rápido', hint: 'Responde direto' },
  { value: 'profundo', label: 'Profundo', hint: 'Pensa antes de responder. Demora mais.' },
] as const

const area = ref<HTMLTextAreaElement | null>(null)
const text = computed({
  get: () => store.drafts[props.draftKey] ?? '',
  set: (value: string) => {
    store.drafts[props.draftKey] = value
  },
})
const depth = ref<DepthChoice>(preferredDepth())
watch(depth, (value) => {
  try {
    localStorage.setItem('jarvis-profundidade', value)
  } catch {
    // sem armazenamento: vale só nesta aba
  }
})
const thinking = computed(() => store.status?.thinking ?? false)
const effectiveDepth = computed<DepthChoice>(() => (thinking.value ? depth.value : 'auto'))
const canSend = computed(() => !props.busy && !props.disabled && text.value.trim().length > 0)

function autosize() {
  const el = area.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`
}
watch(text, (value) => {
  void nextTick(autosize)
  if (value) prepare()
})

/** Quem põe o cursor aqui vai escrever: o modelo já adianta a leitura. */
function prepare() {
  if (!props.disabled && !props.busy) readAhead(props.sessionId, props.projectId)
}

// Áudio: gravar aqui, escolher um arquivo ou soltar um na caixa.

const router = useRouter()
const fileInput = ref<HTMLInputElement | null>(null)
const sendButton = ref<HTMLButtonElement | null>(null)
const opening = ref(false)
const dropping = ref(false)
const recordingHere = computed(() => recording.key === props.draftKey)
const clip = computed(() => store.clips[props.draftKey] ?? null)
const typing = computed(() => !recordingHere.value && !clip.value && !opening.value)
const canAttach = computed(() => !props.disabled && !props.busy && typing.value && recording.phase === 'parada')
const canSendAudio = computed(() => !props.busy && (recordingHere.value ? recording.phase === 'gravando' : !!clip.value))

async function voiceReady(): Promise<boolean> {
  if (store.status?.voiceInstalled) return true
  if (await offerVoiceInstall('enviar áudio')) void router.push('/ajustes')
  return false
}

async function record() {
  if (!canAttach.value || !(await voiceReady())) return
  prepare()
  try {
    await startRecording(props.draftKey, () => {
      void keepRecording()
      toast(`Cheguei aos ${LIMITS.audioSeconds / 60} minutos. O áudio está pronto para enviar.`)
    })
    await nextTick()
    sendButton.value?.focus()
  } catch (error) {
    toastError(error)
  }
}

/** Para de gravar e deixa o áudio na caixa, para ouvir antes. */
async function keepRecording() {
  const key = props.draftKey
  try {
    const recorded = await finishRecording()
    if (recorded) store.clips[key] = recorded
  } catch (error) {
    toastError(error)
  }
}

async function sendAudio() {
  if (!canSendAudio.value) return
  try {
    const ready = recordingHere.value ? await finishRecording() : clip.value
    if (!ready) return
    delete store.clips[props.draftKey]
    emit('audio', ready, effectiveDepth.value)
  } catch (error) {
    toastError(error)
  }
}

function discard() {
  if (recordingHere.value) cancelRecording()
  delete store.clips[props.draftKey]
  void nextTick(() => area.value?.focus())
}

async function attach(file: File | undefined) {
  if (!file || !canAttach.value || !(await voiceReady())) return
  opening.value = true
  prepare()
  prepareListening()
  try {
    store.clips[props.draftKey] = await openClip(file, file.name)
    void nextTick(() => sendButton.value?.focus())
  } catch (error) {
    toastError(error)
  } finally {
    opening.value = false
  }
}

function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  void attach(input.files?.[0])
  input.value = ''
}

function onDragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files') || !canAttach.value) return
  event.preventDefault()
  dropping.value = true
}
function onDragLeave(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) dropping.value = false
}
function onDrop(event: DragEvent) {
  dropping.value = false
  const file = event.dataTransfer?.files[0]
  if (!file || !canAttach.value) return
  event.preventDefault()
  if (looksLikeAudio(file)) void attach(file)
  else toast('Por enquanto, só dá para enviar áudio.', 'erro')
}

/** Gravando, o Esc para sem apagar: descartar é só no botão. */
function onRecordingKey(event: KeyboardEvent) {
  if (!recordingHere.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  void keepRecording()
}

function submit() {
  if (!canSend.value) return
  const content = text.value.trim()
  text.value = ''
  emit('submit', { content, depth: effectiveDepth.value })
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    submit()
  }
}

function runAction(action: QuickAction) {
  if (props.busy || props.disabled || recordingHere.value) return
  emit('action', action, effectiveDepth.value)
}

onMounted(() => {
  autosize()
  if (props.autofocus && !props.disabled) area.value?.focus()
  window.addEventListener('keydown', onRecordingKey, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onRecordingKey, true)
  // Saiu da conversa gravando: o que já foi dito fica guardado na caixa dela.
  if (recordingHere.value) void keepRecording()
})

defineExpose({ focus: () => area.value?.focus() })
</script>

<template>
  <div>
    <div v-if="kind === 'ideia'" class="mb-2 flex flex-wrap gap-1.5">
      <button
        v-for="action in QUICK_ACTIONS"
        :key="action"
        type="button"
        class="inline-flex h-7 items-center gap-1.5 rounded-lg border hairline px-2.5 text-[13px] text-fg-2 transition-colors hover:border-fg/16 hover:text-fg disabled:opacity-45 disabled:hover:border-fg/8 disabled:hover:text-fg-2"
        :title="ACTION_HINTS[action]"
        :disabled="busy || disabled"
        @click="runAction(action)"
      >
        <component :is="ACTION_ICONS[action]" :size="16" :stroke-width="1.5" class="text-fg-3" />
        {{ QUICK_ACTION_LABELS[action] }}
      </button>
    </div>

    <div
      class="@container relative rounded-2xl border bg-card shadow-top transition-colors"
      :class="dropping ? 'border-accent' : disabled ? 'border-fg/6' : 'border-fg/10 focus-within:border-fg/20'"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <p v-if="dropping" class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-card text-[14px] text-fg-2">
        Solte o áudio aqui
      </p>
      <RecordingMeter v-if="recordingHere" />
      <p v-else-if="opening" class="flex h-[52px] items-center px-4 text-[14px] text-fg-3" role="status">Abrindo o áudio</p>
      <div v-else-if="clip" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1 pt-2">
        <AudioPlayer :key="clip.url" :src="clip.url" :duration-ms="clip.durationMs" :peaks="clip.peaks" />
        <span v-if="clip.name" class="min-w-0 flex-1 truncate px-2 text-[13px] text-fg-3" :title="clip.name">{{ clip.name }}</span>
      </div>
      <label class="sr-only" :for="`caixa-${draftKey}`">Mensagem</label>
      <textarea
        v-show="typing"
        :id="`caixa-${draftKey}`"
        ref="area"
        v-model="text"
        rows="1"
        class="block max-h-[40vh] w-full resize-none bg-transparent px-4 pb-2 pt-3.5 text-[15px] leading-6 outline-none disabled:opacity-60"
        :placeholder="placeholder"
        :disabled="disabled"
        :maxlength="LIMITS.message"
        @keydown="onKeydown"
        @focus="prepare"
      />
      <div class="flex items-center gap-1 px-2 pb-2 @[400px]:gap-1.5">
        <button
          v-if="recordingHere || clip"
          type="button"
          class="btn btn-quiet btn-icon @[400px]:h-7 @[400px]:w-auto @[400px]:gap-1.5 @[400px]:px-2.5 @[400px]:text-[13px]"
          aria-label="Descartar"
          title="Descartar o áudio"
          @click="discard"
        >
          <Trash2 :size="16" :stroke-width="1.5" />
          <span class="hidden @[400px]:inline">Descartar</span>
        </button>
        <template v-else>
          <button
            type="button"
            class="btn btn-quiet btn-icon"
            aria-label="Enviar um arquivo de áudio"
            title="Enviar um arquivo de áudio"
            :disabled="!canAttach"
            @click="fileInput?.click()"
          >
            <Paperclip :size="16" :stroke-width="1.5" />
          </button>
          <input ref="fileInput" type="file" class="hidden" :accept="AUDIO_ACCEPT" @change="onFile" />
          <p class="hidden pl-1 text-[12px] text-fg-3 @[620px]:block">
            <kbd class="keycap">Enter</kbd> envia
            <span class="mx-1">·</span>
            <kbd class="keycap">Shift</kbd> <kbd class="keycap">Enter</kbd> quebra a linha
          </p>
        </template>
        <div class="flex-1" />
        <div
          v-if="thinking"
          class="h-7 items-center rounded-lg border hairline bg-raised p-0.5"
          :class="recordingHere ? 'hidden @[400px]:flex' : 'flex'"
          role="radiogroup"
          aria-label="Profundidade da resposta"
        >
          <button
            v-for="option in DEPTHS"
            :key="option.value"
            type="button"
            role="radio"
            :aria-checked="depth === option.value"
            class="h-6 rounded-md px-2 text-[12px] font-medium transition-colors @[400px]:px-2.5"
            :class="depth === option.value ? 'bg-card text-fg shadow-top' : 'text-fg-3 hover:text-fg-2'"
            :title="option.hint"
            @click="depth = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <button
          v-if="recordingHere"
          type="button"
          class="btn btn-secondary btn-icon"
          aria-label="Parar e ouvir antes de enviar"
          title="Parar e ouvir antes de enviar (Esc)"
          :disabled="recording.phase !== 'gravando'"
          @click="keepRecording"
        >
          <Square :size="12" :stroke-width="1.5" fill="currentColor" />
        </button>
        <button
          v-else-if="!clip"
          type="button"
          class="btn btn-quiet btn-icon"
          aria-label="Gravar um áudio"
          title="Gravar um áudio"
          :disabled="!canAttach"
          @click="record"
        >
          <Mic :size="16" :stroke-width="1.5" />
        </button>
        <button
          v-if="busy && !recordingHere"
          type="button"
          class="btn btn-secondary btn-icon"
          aria-label="Parar a resposta"
          title="Parar (Esc)"
          @click="emit('stop')"
        >
          <Square :size="12" :stroke-width="1.5" fill="currentColor" />
        </button>
        <button
          v-else
          ref="sendButton"
          type="button"
          class="btn btn-primary btn-icon"
          :aria-label="typing ? 'Enviar' : 'Enviar o áudio'"
          :title="typing ? 'Enviar (Enter)' : 'Enviar o áudio (Enter)'"
          :disabled="typing ? !canSend : !canSendAudio"
          @click="typing ? submit() : sendAudio()"
        >
          <ArrowUp :size="16" :stroke-width="1.5" />
        </button>
      </div>
    </div>
  </div>
</template>
