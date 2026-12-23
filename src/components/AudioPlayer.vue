<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { LoaderCircle, Pause, Play } from 'lucide-vue-next'
import { audioUrl, clock, playOnly } from '@/audio'
import { toastError } from '@/ui'

/** De uma mensagem (messageId) ou de um áudio ainda não enviado (src). */
const props = defineProps<{ durationMs: number; peaks: number[]; messageId?: string; src?: string }>()

const on = ref(false)
const loading = ref(false)
const position = ref(0)
let audio: HTMLAudioElement | null = null
let opened: Promise<HTMLAudioElement> | null = null
let gone = false
let frame = 0

const progress = computed(() => Math.min(1, position.value / props.durationMs))
const bars = computed(() => (props.peaks.length ? props.peaks : Array.from({ length: 56 }, () => 8)))

function follow() {
  if (!audio) return
  position.value = audio.currentTime * 1000
  if (on.value) frame = requestAnimationFrame(follow)
}

/** Gravação do navegador vem sem a duração: ir até o fim uma vez faz ele descobrir, e aí dá para pular. */
async function measure(element: HTMLAudioElement) {
  if (Number.isFinite(element.duration)) return
  await new Promise<void>((resolve) => {
    const done = () => {
      element.removeEventListener('durationchange', check)
      window.clearTimeout(timer)
      element.currentTime = 0
      resolve()
    }
    const check = () => {
      if (Number.isFinite(element.duration)) done()
    }
    const timer = window.setTimeout(done, 1500)
    element.addEventListener('durationchange', check)
    element.currentTime = 1e7
  })
}

async function open(): Promise<HTMLAudioElement> {
  const element = new Audio(props.src ?? (await audioUrl(props.messageId as string)))
  element.preload = 'auto'
  await new Promise<void>((resolve, reject) => {
    element.addEventListener('loadedmetadata', () => resolve(), { once: true })
    element.addEventListener('error', () => reject(new Error('Não consegui tocar esse áudio.')), { once: true })
  })
  await measure(element)
  element.addEventListener('play', () => {
    on.value = true
    frame = requestAnimationFrame(follow)
  })
  element.addEventListener('pause', () => (on.value = false))
  element.addEventListener('ended', () => {
    on.value = false
    position.value = 0
    element.currentTime = 0
  })
  audio = element
  return element
}

/** Abre uma vez só, mesmo que a pessoa arraste a posição antes de o som carregar. */
function ready(): Promise<HTMLAudioElement> {
  opened ??= open().catch((error: unknown) => {
    opened = null
    throw error
  })
  return opened
}

async function toggle() {
  if (on.value) {
    audio?.pause()
    return
  }
  loading.value = !audio
  try {
    const element = await ready()
    if (!gone) await playOnly(element)
  } catch (error) {
    toastError(error)
  } finally {
    loading.value = false
  }
}

async function seek(event: Event) {
  const target = Number((event.target as HTMLInputElement).value)
  position.value = target
  try {
    ;(await ready()).currentTime = target / 1000
  } catch (error) {
    toastError(error)
  }
}

onBeforeUnmount(() => {
  gone = true
  cancelAnimationFrame(frame)
  audio?.pause()
  audio = null
})
</script>

<template>
  <div class="flex h-11 w-full max-w-[360px] items-center gap-3 rounded-xl border hairline bg-card pl-1.5 pr-3">
    <button type="button" class="btn btn-secondary btn-icon shrink-0" :aria-label="on ? 'Pausar o áudio' : 'Ouvir o áudio'" :disabled="loading" @click="toggle">
      <LoaderCircle v-if="loading" :size="16" :stroke-width="1.5" class="animate-spin" />
      <Pause v-else-if="on" :size="16" :stroke-width="1.5" />
      <Play v-else :size="16" :stroke-width="1.5" class="translate-x-px" />
    </button>
    <div class="relative h-7 min-w-0 flex-1 rounded-md focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
      <div class="flex h-full items-center justify-between" aria-hidden="true">
        <span
          v-for="(level, i) in bars"
          :key="i"
          class="w-0.5 rounded-full transition-colors"
          :class="(i + 0.5) / bars.length <= progress ? 'bg-fg' : 'bg-fg/25'"
          :style="{ height: `${Math.max(10, level)}%` }"
        />
      </div>
      <input
        type="range"
        class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        aria-label="Posição no áudio"
        :aria-valuetext="`${clock(position)} de ${clock(durationMs)}`"
        min="0"
        :max="durationMs"
        step="100"
        :value="position"
        @input="seek"
      />
    </div>
    <span class="meta w-9 shrink-0 text-right">{{ clock(position > 0 ? position : durationMs) }}</span>
  </div>
</template>
