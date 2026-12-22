<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { CircleStop, Mic, MicOff, PhoneOff } from 'lucide-vue-next'
import { call, endCall, interrupt, meters, press, setMode, setMuted } from '@/call'
import { assistantName } from '@/store'

const canvas = ref<HTMLCanvasElement | null>(null)
const now = ref(Date.now())
let frame = 0
let clock = 0

const MODES = [
  { value: 'maos-livres', label: 'Mãos livres' },
  { value: 'aperte', label: 'Aperte para falar' },
] as const

const label = computed(() => {
  const name = assistantName.value
  if (call.muted && (call.phase === 'ouvindo' || call.phase === 'escutando')) return 'Microfone desligado'
  switch (call.phase) {
    case 'conectando':
    case 'preparando':
      return 'Preparando a voz'
    case 'ouvindo':
      return call.mode === 'aperte' ? 'Segure o espaço para falar' : 'Pode falar'
    case 'escutando':
      return 'Ouvindo você'
    case 'transcrevendo':
      return 'Entendendo o que você disse'
    case 'pensando':
      return `${name} está pensando`
    case 'falando':
      return `${name} está falando`
    case 'erro':
      return 'A ligação teve um problema'
    default:
      return ''
  }
})

const hint = computed(() => {
  if (call.notice) return call.notice
  if (call.phase === 'conectando' || call.phase === 'preparando') {
    return 'Na primeira ligação depois de abrir o app, a voz leva alguns segundos para carregar.'
  }
  if (call.phase === 'falando') return call.mode === 'aperte' ? 'Segure o espaço para interromper.' : 'Fale por cima para interromper.'
  return ''
})

const dot = computed(() => {
  if (call.phase === 'falando') return 'bg-accent'
  if (call.phase === 'escutando' && !call.muted) return 'bg-good'
  if (call.phase === 'erro') return 'bg-bad'
  return 'bg-fg/25'
})

const elapsed = computed(() => {
  const s = Math.max(0, Math.floor((now.value - call.startedAt) / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
})

const canInterrupt = computed(() => call.phase === 'falando' || call.phase === 'pensando')

// Forma de onda: o histórico do volume das duas vozes, a pessoa em cinza e o
// assistente no âmbar. É o som de verdade, não uma animação.

const BARS = 96
const history = { mic: Array.from({ length: BARS }, () => 0), voice: Array.from({ length: BARS }, () => 0) }
const samples = new Float32Array(512)
let colors = { mic: '#85858b', voice: '#e8a33d' }
let tickCount = 0

function level(analyser: AnalyserNode | null): number {
  if (!analyser) return 0
  analyser.getFloatTimeDomainData(samples)
  let sum = 0
  for (const v of samples) sum += v * v
  const rms = Math.sqrt(sum / samples.length)
  const db = 20 * Math.log10(rms + 1e-9)
  return Math.min(1, Math.max(0, (db + 60) / 48))
}

function readColors() {
  const css = getComputedStyle(document.documentElement)
  colors = {
    mic: css.getPropertyValue('--c-fg-3').trim() || colors.mic,
    voice: css.getPropertyValue('--c-accent').trim() || colors.voice,
  }
}

function draw() {
  frame = requestAnimationFrame(draw)
  const el = canvas.value
  if (!el) return
  if (tickCount++ % 2 === 0) {
    history.mic.push(call.muted ? 0 : level(meters.mic))
    history.voice.push(level(meters.voice))
    history.mic.shift()
    history.voice.shift()
  }
  if (tickCount % 60 === 0) readColors()
  const ratio = window.devicePixelRatio || 1
  const width = el.clientWidth
  const height = el.clientHeight
  if (el.width !== Math.round(width * ratio) || el.height !== Math.round(height * ratio)) {
    el.width = Math.round(width * ratio)
    el.height = Math.round(height * ratio)
  }
  const ctx = el.getContext('2d')
  if (!ctx) return
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const step = width / BARS
  const bar = Math.max(1, Math.min(3, step * 0.5))
  const mid = height / 2
  for (let i = 0; i < BARS; i++) {
    const x = i * step + (step - bar) / 2
    for (const [key, color] of [['mic', colors.mic], ['voice', colors.voice]] as const) {
      const h = Math.max(1, (history[key][i] as number) * (height - 4))
      if ((history[key][i] as number) < 0.02 && key === 'voice') continue
      ctx.fillStyle = color
      ctx.globalAlpha = key === 'mic' ? 0.9 : 1
      ctx.fillRect(x, mid - h / 2, bar, Math.max(1, h))
    }
  }
  ctx.globalAlpha = 1
}

// Teclado: segurar o espaço fala no modo aperte; Esc interrompe.

function typing(target: EventTarget | null) {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(el.tagName))
}

function onKeyDown(event: KeyboardEvent) {
  if (event.code === 'Space' && call.mode === 'aperte' && !typing(event.target)) {
    event.preventDefault()
    if (!event.repeat) press(true)
  } else if (event.key === 'Escape' && canInterrupt.value) {
    interrupt()
  }
}

function onKeyUp(event: KeyboardEvent) {
  if (event.code === 'Space' && call.mode === 'aperte') {
    event.preventDefault()
    press(false)
  }
}

onMounted(() => {
  readColors()
  frame = requestAnimationFrame(draw)
  clock = window.setInterval(() => (now.value = Date.now()), 1000)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', releasePress)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  window.clearInterval(clock)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', releasePress)
})

function releasePress() {
  press(false)
}
</script>

<template>
  <section class="rounded-2xl border hairline bg-card px-4 pb-3 pt-3" aria-label="Ligação">
    <div class="flex items-center gap-2.5">
      <span class="size-2 shrink-0 rounded-full transition-colors" :class="dot" />
      <p class="min-w-0 truncate text-[14px] font-medium" aria-live="polite">{{ label }}</p>
      <span class="meta ml-auto shrink-0 tabular-nums">{{ elapsed }}</span>
    </div>

    <canvas ref="canvas" class="mt-3 block h-12 w-full" aria-hidden="true" />

    <p v-if="call.partial" class="mt-2 line-clamp-2 text-[13px] leading-5 text-fg-2">{{ call.partial }}</p>
    <p v-if="hint" class="mt-2 text-[13px] leading-5" :class="call.phase === 'erro' ? 'text-bad' : 'text-fg-3'">{{ hint }}</p>

    <div class="mt-3 flex flex-wrap items-center gap-2">
      <button
        v-if="call.mode === 'aperte'"
        type="button"
        class="btn btn-sm select-none"
        :class="call.pressing ? 'btn-primary' : 'btn-secondary'"
        :aria-pressed="call.pressing"
        @pointerdown.prevent="press(true)"
        @pointerup="press(false)"
        @pointerleave="press(false)"
        @pointercancel="press(false)"
      >
        <Mic :size="16" :stroke-width="1.5" />
        {{ call.pressing ? 'Falando' : 'Segure para falar' }}
      </button>
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        :aria-pressed="call.muted"
        @click="setMuted(!call.muted)"
      >
        <MicOff v-if="call.muted" :size="16" :stroke-width="1.5" />
        <Mic v-else :size="16" :stroke-width="1.5" />
        {{ call.muted ? 'Ligar o microfone' : 'Silenciar' }}
      </button>
      <div class="flex h-8 items-center rounded-lg border hairline bg-raised p-0.5" role="radiogroup" aria-label="Como falar">
        <button
          v-for="option in MODES"
          :key="option.value"
          type="button"
          role="radio"
          :aria-checked="call.mode === option.value"
          class="h-6 rounded-md px-2.5 text-[12px] font-medium transition-colors"
          :class="call.mode === option.value ? 'bg-card text-fg shadow-top' : 'text-fg-3 hover:text-fg-2'"
          @click="setMode(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <button v-if="canInterrupt" type="button" class="btn btn-quiet btn-sm" title="Interromper (Esc)" @click="interrupt">
        <CircleStop :size="16" :stroke-width="1.5" />
        Interromper
      </button>
      <button type="button" class="btn btn-danger btn-sm ml-auto" @click="endCall">
        <PhoneOff :size="16" :stroke-width="1.5" />
        Encerrar
      </button>
    </div>
  </section>
</template>
