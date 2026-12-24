<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowUp, ArrowUpRight, Camera, Crosshair, MapPin, Mic, Microscope, Paperclip, Signpost, Square, Trash2, X } from 'lucide-vue-next'
import { LIMITS, QUICK_ACTIONS, QUICK_ACTION_LABELS, type DepthChoice, type QuickAction, type SessionKind } from '@shared/types'
import { AUDIO_ACCEPT, cancelRecording, finishRecording, looksLikeAudio, openClip, prepareListening, recording, startRecording, type Clip } from '@/audio'
import { camera, closeCamera, IMAGE_ACCEPT, looksLikeImage, openCamera, openPhoto, snap, type Photo } from '@/camera'
import { assistantName, preferredDepth, readAhead, store } from '@/store'
import { offerEyes, offerVoiceInstall, toast, toastError } from '@/ui'
import AudioPlayer from './AudioPlayer.vue'
import CameraPreview from './CameraPreview.vue'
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
  submit: [payload: { content: string; depth: DepthChoice; photo: Photo | null }]
  audio: [clip: Clip, depth: DepthChoice, photo: Photo | null]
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
const canSend = computed(
  () => !props.busy && !props.disabled && !snapping.value && (text.value.trim().length > 0 || !!photo.value || (cameraHere.value && camera.phase === 'aberta')),
)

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
  // Com a câmera aberta, o que falta ler é a foto.
  if (!props.disabled && !props.busy && !cameraHere.value) readAhead(props.sessionId, props.projectId, photoId.value)
}

const router = useRouter()

// Foto: da câmera, de um arquivo, colada ou solta na caixa. Segue junto com o texto ou com o áudio.

const photo = computed(() => store.photos[props.draftKey] ?? null)
const photoId = ref<string | null>(null)
const cameraHere = computed(() => camera.key === props.draftKey)
const snapping = ref(false)

async function eyesReady(): Promise<boolean> {
  if (store.status?.eyes) return true
  if (await offerEyes()) void router.push('/ajustes')
  return false
}

async function showCamera() {
  if (!canAttach.value || !(await eyesReady())) return
  dropPhoto()
  void nextTick(() => area.value?.focus())
  try {
    await openCamera(props.draftKey)
  } catch (error) {
    toastError(error)
  }
}

/** Tira a foto e fecha a câmera. */
async function takePhoto(): Promise<boolean> {
  snapping.value = true
  try {
    usePhoto(await snap())
    return true
  } catch (error) {
    toastError(error)
    return false
  } finally {
    closeCamera(props.draftKey)
    snapping.value = false
  }
}

/** O envio começa já: quando a pergunta sair, a foto provavelmente já foi lida. */
function usePhoto(next: Photo) {
  dropPhoto()
  store.photos[props.draftKey] = next
  next.send().then((id) => {
    if (photo.value !== next) return
    photoId.value = id
    prepare()
  }, toastError)
  void nextTick(() => area.value?.focus())
}

function dropPhoto() {
  photo.value?.drop()
  forgetPhoto()
}

/** A foto saiu da caixa: foi com a mensagem, ou a pessoa desistiu dela. */
function forgetPhoto(): Photo | null {
  const current = photo.value
  delete store.photos[props.draftKey]
  photoId.value = null
  return current
}

async function attachPhoto(file: File) {
  if (!canAttach.value || !(await eyesReady())) return
  closeCamera(props.draftKey)
  try {
    usePhoto(await openPhoto(file))
  } catch (error) {
    toastError(error)
  }
}

function onPaste(event: ClipboardEvent) {
  const data = event.clipboardData
  const file = [...(data?.files ?? [])].find(looksLikeImage)
  // Um trecho copiado do Word ou do Excel traz também a figura dele: vale o texto.
  if (!file || data?.types.includes('text/plain')) return
  event.preventDefault()
  void attachPhoto(file)
}

// Áudio: gravar aqui, escolher um arquivo ou soltar um na caixa.

const fileInput = ref<HTMLInputElement | null>(null)
const sendButton = ref<HTMLButtonElement | null>(null)
const opening = ref(false)
const dropping = ref(false)
const recordingHere = computed(() => recording.key === props.draftKey)
const clip = computed(() => store.clips[props.draftKey] ?? null)
const typing = computed(() => !recordingHere.value && !clip.value && !opening.value)
const canAttach = computed(() => !props.disabled && !props.busy && typing.value && recording.phase === 'parada')
const canSendAudio = computed(() => !props.busy && !snapping.value && (recordingHere.value ? recording.phase === 'gravando' : !!clip.value))

async function voiceReady(): Promise<boolean> {
  if (store.status?.voiceInstalled) return true
  if (await offerVoiceInstall('enviar áudio')) void router.push('/ajustes')
  return false
}

async function record() {
  if (!canAttach.value || !(await voiceReady())) return
  if (cameraHere.value && !(await takePhoto())) return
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
  // O áudio pode ter vindo de um arquivo, com a câmera ainda aberta.
  if (cameraHere.value && !(await takePhoto())) return
  try {
    const ready = recordingHere.value ? await finishRecording() : clip.value
    if (!ready) return
    delete store.clips[props.draftKey]
    emit('audio', ready, effectiveDepth.value, forgetPhoto())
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
  const file = input.files?.[0]
  if (file && looksLikeImage(file)) void attachPhoto(file)
  else void attach(file)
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
  if (looksLikeImage(file)) void attachPhoto(file)
  else if (looksLikeAudio(file)) void attach(file)
  else toast('Aqui dá para enviar foto ou áudio. Para outro arquivo, diga o nome dele e peça para ler.', 'erro')
}

/** Gravando, o Esc para sem apagar: descartar é só no botão. Com a câmera aberta, ele a fecha. */
function onEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !(recordingHere.value || cameraHere.value)) return
  event.preventDefault()
  event.stopPropagation()
  if (recordingHere.value) void keepRecording()
  else closeCamera(props.draftKey)
}

async function submit() {
  if (!canSend.value) return
  // Com a câmera aberta, enviar já tira a foto.
  if (cameraHere.value && !(await takePhoto())) return
  const content = text.value.trim()
  text.value = ''
  emit('submit', { content, depth: effectiveDepth.value, photo: forgetPhoto() })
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
  window.addEventListener('keydown', onEscape, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onEscape, true)
  closeCamera(props.draftKey)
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
        Solte a foto ou o áudio aqui
      </p>
      <div v-if="cameraHere" class="flex flex-wrap items-end gap-2 p-2 pb-0">
        <CameraPreview class="w-full max-w-[400px]" />
        <div class="flex gap-1 @[540px]:flex-col @[540px]:items-start">
          <button type="button" class="btn btn-secondary btn-sm" :disabled="camera.phase !== 'aberta' || snapping" @click="takePhoto">
            <Camera :size="16" :stroke-width="1.5" />
            Tirar foto
          </button>
          <button type="button" class="btn btn-quiet btn-sm" title="Fechar a câmera (Esc)" @click="closeCamera(draftKey)">Fechar</button>
        </div>
      </div>
      <div v-else-if="photo" class="flex p-2 pb-0">
        <div class="relative">
          <img :src="photo.url" :width="photo.width" :height="photo.height" alt="A foto que vai junto" class="block h-24 w-auto rounded-lg" />
          <button
            type="button"
            class="btn btn-icon-sm absolute right-1 top-1 bg-black/60 text-white hover:bg-black/80"
            aria-label="Tirar a foto da mensagem"
            title="Tirar a foto da mensagem"
            @click="dropPhoto"
          >
            <X :size="16" :stroke-width="1.5" />
          </button>
        </div>
      </div>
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
        class="block max-h-[40vh] w-full resize-none bg-transparent px-4 pb-2 pt-3.5 text-[15px] leading-6 outline-none placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap disabled:opacity-60"
        :placeholder="photo || cameraHere ? 'O que você quer saber sobre isso?' : placeholder"
        :disabled="disabled"
        :maxlength="LIMITS.message"
        @paste="onPaste"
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
            aria-label="Enviar uma foto ou um áudio"
            title="Enviar uma foto ou um áudio"
            :disabled="!canAttach"
            @click="fileInput?.click()"
          >
            <Paperclip :size="16" :stroke-width="1.5" />
          </button>
          <input ref="fileInput" type="file" class="hidden" :accept="`${IMAGE_ACCEPT},${AUDIO_ACCEPT}`" @change="onFile" />
          <button
            type="button"
            class="btn btn-quiet btn-icon"
            aria-label="Mostrar na câmera"
            title="Mostrar na câmera"
            :disabled="!canAttach || cameraHere"
            @click="showCamera"
          >
            <Camera :size="16" :stroke-width="1.5" />
          </button>
          <RouterLink
            v-if="store.status?.outside"
            to="/ajustes"
            class="flex min-w-0 items-center gap-1 rounded-md px-1 text-[12px] text-accent-ink hover:underline"
            :title="`O que você enviar vai para a ${store.status.outside}. Dá para trocar em Ajustes.`"
          >
            <ArrowUpRight :size="14" :stroke-width="1.5" class="shrink-0" />
            <span class="truncate"><span class="hidden @[400px]:inline">Vai para a </span>{{ store.status.outside }}</span>
          </RouterLink>
          <p v-else class="hidden pl-1 text-[12px] text-fg-3 @[620px]:block">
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
