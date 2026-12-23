<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { clock, recording, recordingMeter } from '@/audio'

// O volume de verdade do microfone, enquanto grava: se as barras não se mexem, ele não está ouvindo.
const canvas = ref<HTMLCanvasElement | null>(null)
const elapsed = ref(0)
const BARS = 72
const history = Array.from({ length: BARS }, () => 0)
const samples = new Float32Array(512)
let frame = 0
let count = 0
let color = '#a1a1a6'

function level(): number {
  const node = recordingMeter.node
  if (!node) return 0
  node.getFloatTimeDomainData(samples)
  let sum = 0
  for (const v of samples) sum += v * v
  return Math.min(1, Math.max(0, (10 * Math.log10(sum / samples.length + 1e-9) + 60) / 48))
}

function draw() {
  frame = requestAnimationFrame(draw)
  if (recording.phase === 'gravando') elapsed.value = Date.now() - recording.startedAt
  const el = canvas.value
  const ctx = el?.getContext('2d')
  if (!el || !ctx) return
  if (count++ % 4 === 0) {
    history.push(level())
    history.shift()
  }
  const ratio = window.devicePixelRatio || 1
  const { clientWidth: width, clientHeight: height } = el
  if (el.width !== Math.round(width * ratio)) el.width = Math.round(width * ratio)
  if (el.height !== Math.round(height * ratio)) el.height = Math.round(height * ratio)
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = color
  const step = width / BARS
  history.forEach((value, i) => {
    const h = Math.max(2, value * (height - 4))
    ctx.fillRect(i * step + (step - 2) / 2, (height - h) / 2, 2, h)
  })
}

onMounted(() => {
  color = getComputedStyle(document.documentElement).getPropertyValue('--c-fg-2').trim() || color
  frame = requestAnimationFrame(draw)
})
onBeforeUnmount(() => cancelAnimationFrame(frame))
</script>

<template>
  <div class="flex h-[52px] items-center gap-3 px-4">
    <span class="size-2 shrink-0 rounded-full" :class="recording.phase === 'gravando' ? 'ponto-vivo bg-bad' : 'bg-fg/25'" />
    <p class="sr-only" role="status">{{ recording.phase === 'gravando' ? 'Gravando' : 'Abrindo o microfone' }}</p>
    <canvas v-if="recording.phase !== 'pedindo'" ref="canvas" class="block h-8 min-w-0 flex-1" aria-hidden="true" />
    <p v-else class="min-w-0 flex-1 truncate text-[14px] text-fg-3" aria-hidden="true">Abrindo o microfone</p>
    <span class="meta w-10 shrink-0 text-right">{{ clock(elapsed) }}</span>
  </div>
</template>
