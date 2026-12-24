<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { minutesOf, ringsAt, sayAt } from '@shared/calendario'
import type { Reminder } from '@shared/types'
import { capital, deleteReminder, SNOOZE_LABEL, snoozeReminder } from '@/lembretes'

// Um timer correndo: quanto falta, em letras grandes, e a linha que vai se apagando.
const props = defineProps<{ reminder: Reminder }>()

const ends = computed(() => ringsAt(props.reminder).getTime())
const total = computed(() => Math.max(1, ends.value - Date.parse(props.reminder.createdAt)))
const left = ref(0)
const tick = () => (left.value = Math.max(0, Math.ceil((ends.value - Date.now()) / 1000)))
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  tick()
  timer = setInterval(tick, 250)
})
onBeforeUnmount(() => clearInterval(timer))
tick()

const two = (n: number) => String(n).padStart(2, '0')
const clock = computed(() => {
  const hours = Math.floor(left.value / 3600)
  const rest = `${two(Math.floor(left.value / 60) % 60)}:${two(left.value % 60)}`
  return hours ? `${hours}:${rest}` : rest
})
const share = computed(() => Math.min(1, (left.value * 1000) / total.value))
</script>

<template>
  <section class="relative flex flex-wrap items-center gap-x-5 gap-y-3 overflow-hidden rounded-2xl border hairline bg-card py-4 pl-5 pr-4" :aria-label="`Timer: ${reminder.text || 'sem assunto'}`">
    <p class="font-mono text-[28px] leading-9 tabular-nums" role="timer">{{ clock }}</p>
    <div class="min-w-[120px] flex-1">
      <p class="break-words text-[14px] leading-5">{{ reminder.text ? capital(reminder.text) : 'Timer' }}</p>
      <p class="text-[13px] leading-5 text-fg-3">Toca {{ sayAt(minutesOf(ringsAt(reminder))) }}</p>
    </div>
    <div class="ml-auto flex items-center gap-2">
      <button type="button" class="btn btn-quiet btn-sm" @click="deleteReminder(reminder)">Cancelar</button>
      <button type="button" class="btn btn-secondary btn-sm" @click="snoozeReminder(reminder)">{{ SNOOZE_LABEL.timer }}</button>
    </div>
    <div class="absolute inset-x-0 bottom-0 h-0.5 bg-fg/8" aria-hidden="true">
      <div class="h-full origin-left bg-accent transition-transform duration-1000 ease-linear" :style="{ transform: `scaleX(${share})` }" />
    </div>
  </section>
</template>
