<script setup lang="ts">
import { computed } from 'vue'
import type { Reminder } from '@shared/types'
import { finishReminder, isSecondClick, KIND_NAME, moment, SNOOZE_LABEL, snoozeReminder, subject } from '@/lembretes'

// O que já chegou na hora e espera uma resposta.
const props = defineProps<{ reminder: Reminder; now: Date }>()
const detail = computed(() => [props.reminder.text ? KIND_NAME[props.reminder.kind] : '', moment(props.reminder, props.now)].filter(Boolean).join(' · '))
const postpone = () => void (isSecondClick() || snoozeReminder(props.reminder))
</script>

<template>
  <section class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-accent/45 bg-card py-4 pl-5 pr-4" role="alert">
    <div class="min-w-[180px] flex-1">
      <p class="break-words text-[16px] leading-6">{{ subject(reminder) }}</p>
      <p class="mt-0.5 text-[13px] leading-5 text-fg-2">{{ detail }}</p>
    </div>
    <div class="ml-auto flex flex-wrap items-center justify-end gap-2">
      <RouterLink v-if="reminder.sessionId" :to="`/s/${reminder.sessionId}`" class="btn btn-quiet btn-sm">Abrir a conversa</RouterLink>
      <button type="button" class="btn btn-secondary btn-sm" @click="postpone">{{ SNOOZE_LABEL[reminder.kind] }}</button>
      <button type="button" class="btn btn-primary btn-sm" @click="finishReminder(reminder)">{{ reminder.kind === 'lembrete' ? 'Feito' : 'Parar' }}</button>
    </div>
  </section>
</template>
