<script setup lang="ts">
import { computed, ref } from 'vue'
import { AlarmClock, Circle, CircleCheck, MessageSquare, Pencil, Trash2 } from 'lucide-vue-next'
import { useRouter } from 'vue-router'
import { ringsAt, sayRepeat } from '@shared/calendario'
import type { Reminder } from '@shared/types'
import { capital, deleteReminder, finishReminder, subject } from '@/lembretes'
import { time, type MenuItem } from '@/ui'
import DropdownMenu from './DropdownMenu.vue'
import ReminderEdit from './ReminderEdit.vue'

const props = defineProps<{ reminder: Reminder; now: Date }>()
const router = useRouter()
const editing = ref(false)

const note = computed(() => {
  const { snoozedTo, repeat } = props.reminder
  return [snoozedTo ? 'Adiado' : '', repeat ? capital(sayRepeat(repeat)) : ''].filter(Boolean).join(' · ')
})
const menu = computed<MenuItem[]>(() => {
  const { sessionId } = props.reminder
  return [
    { label: 'Mudar', icon: Pencil, run: () => (editing.value = true) },
    ...(sessionId ? [{ label: 'Abrir a conversa', icon: MessageSquare, run: () => void router.push(`/s/${sessionId}`) }] : []),
    { label: 'Apagar', icon: Trash2, danger: true, run: () => void deleteReminder(props.reminder) },
  ]
})
</script>

<template>
  <li>
    <ReminderEdit v-if="editing" :reminder="reminder" :now="now" @close="editing = false" />
    <div v-else class="-mx-3 flex min-h-12 items-center rounded-lg pl-1 pr-1 transition-colors hover:bg-fg/4">
      <span v-if="reminder.kind === 'alarme'" class="flex size-8 shrink-0 items-center justify-center text-fg-3" title="Alarme">
        <AlarmClock :size="16" :stroke-width="1.5" />
      </span>
      <button v-else type="button" class="group btn btn-quiet btn-icon" :aria-label="`Dar por feito: ${subject(reminder)}`" title="Dar por feito" @click="finishReminder(reminder)">
        <Circle :size="16" :stroke-width="1.5" class="group-hover:hidden group-focus-visible:hidden" />
        <CircleCheck :size="16" :stroke-width="1.5" class="hidden group-hover:block group-focus-visible:block" />
      </button>
      <button type="button" class="flex min-h-12 min-w-0 flex-1 items-center gap-4 rounded-lg px-2 py-2 text-left" :aria-label="`Mudar ${subject(reminder)}`" @click="editing = true">
        <span class="w-11 shrink-0 font-mono text-[14px] leading-5 tabular-nums">{{ time(ringsAt(reminder).toISOString()) }}</span>
        <span class="min-w-0 flex-1">
          <span class="block break-words text-[14px] leading-5" :class="reminder.text ? '' : 'text-fg-2'">{{ subject(reminder) }}</span>
          <span v-if="note" class="block text-[13px] leading-5 text-fg-3 sm:hidden">{{ note }}</span>
        </span>
        <span v-if="note" class="hidden max-w-[45%] shrink-0 text-right text-[13px] leading-5 text-fg-3 sm:block">{{ note }}</span>
      </button>
      <DropdownMenu :items="menu" :label="`Mais ações de ${subject(reminder)}`" />
    </div>
  </li>
</template>
