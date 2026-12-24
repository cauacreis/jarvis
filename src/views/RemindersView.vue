<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ChevronRight, Menu } from 'lucide-vue-next'
import { daysBetween, ringsAt, sayDay } from '@shared/calendario'
import type { Reminder } from '@shared/types'
import ReminderAlert from '@/components/ReminderAlert.vue'
import ReminderRow from '@/components/ReminderRow.vue'
import TimerStrip from '@/components/TimerStrip.vue'
import ToggleSwitch from '@/components/ToggleSwitch.vue'
import { capital, explain, KIND_ICON, KIND_NAME, markReminder, PHRASE_LIMIT, subject, useReading } from '@/lembretes'
import { assistantName, saveSettings, store, waitingReminders } from '@/store'
import { errorText, toastError, ui, when } from '@/ui'

// Os dias mudam de nome com a tela aberta: "amanhã" vira "hoje".
const now = ref(new Date())
let clock: ReturnType<typeof setInterval> | undefined
onMounted(() => (clock = setInterval(() => (now.value = new Date()), 15_000)))
onBeforeUnmount(() => clearInterval(clock))

// Marcar

const EXAMPLES = ['Pagar a luz amanhã às 9h', 'Me acorda às 7', 'Timer de 10 minutos', 'Tomar o remédio todo dia às 8h']
const phrase = ref('')
const drafts = useReading(phrase)
const field = ref<HTMLInputElement | null>(null)
const problem = ref('')
const marking = ref(false)

async function mark() {
  const text = phrase.value.trim()
  if (!text || marking.value) return
  marking.value = true
  problem.value = ''
  try {
    await markReminder(text)
    now.value = new Date()
    phrase.value = ''
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    marking.value = false
    field.value?.focus()
  }
}
function tryExample(example: string) {
  phrase.value = example
  problem.value = ''
  field.value?.focus()
}
onMounted(() => {
  if (window.matchMedia('(pointer: fine)').matches) field.value?.focus()
})

// A lista

const upcoming = computed(() => store.reminders.open.filter((r) => !r.rangAt))
const timers = computed(() => upcoming.value.filter((r) => r.kind === 'timer'))
const days = computed(() => {
  const groups: { key: string; label: string; items: Reminder[] }[] = []
  for (const r of upcoming.value) {
    if (r.kind === 'timer') continue
    const at = ringsAt(r)
    const key = String(daysBetween(now.value, at))
    if (groups.at(-1)?.key !== key) groups.push({ key, label: capital(sayDay(at, now.value)), items: [] })
    groups.at(-1)?.items.push(r)
  }
  return groups
})
const empty = computed(() => store.remindersLoaded && !store.reminders.open.length)
const showDone = ref(false)

// Como ele avisa

const voiceInstalled = computed(() => store.status?.voiceInstalled ?? false)
async function speak(on: boolean) {
  try {
    await saveSettings({ speakReminders: on })
  } catch (error) {
    toastError(error)
  }
}
</script>

<template>
  <div class="flex h-full flex-col">
    <header class="flex h-14 shrink-0 items-center px-4 lg:px-6">
      <button type="button" class="btn btn-quiet btn-icon md:invisible" aria-label="Abrir a lista de sessões" @click="ui.sidebarOpen = true">
        <Menu :size="16" :stroke-width="1.5" />
      </button>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="entra mx-auto w-full max-w-[46rem] px-6 pb-16 pt-6 md:pt-10">
        <h1 class="text-[28px] font-normal leading-9">Lembretes</h1>

        <form class="mt-6" @submit.prevent="mark">
          <div class="flex gap-2">
            <input
              ref="field"
              v-model="phrase"
              class="field h-11 flex-1 text-[15px]"
              :maxlength="PHRASE_LIMIT"
              placeholder="O que lembrar, e quando"
              aria-label="O que lembrar, e quando"
              aria-describedby="leitura"
              autocomplete="off"
              @input="problem = ''"
            />
            <button type="submit" class="btn btn-primary h-11" :disabled="!phrase.trim() || marking">Marcar</button>
          </div>
          <div id="leitura" class="mt-2 min-h-5 pl-px text-[13px] leading-5" aria-live="polite">
            <p v-if="problem" class="text-bad">{{ problem }}</p>
            <template v-else-if="phrase.trim() && drafts.length">
              <p v-for="(draft, i) in drafts" :key="i" class="flex items-start gap-2 text-fg-2">
                <component :is="KIND_ICON[draft.kind]" :size="16" :stroke-width="1.5" class="mt-0.5 shrink-0 text-fg-3" :aria-label="KIND_NAME[draft.kind]" />
                <span class="min-w-0 break-words">
                  <span class="text-fg">{{ draft.text ? subject(draft) : KIND_NAME[draft.kind] }}</span>
                  <span class="px-1.5 text-fg-3" aria-hidden="true">·</span>{{ explain(draft, now) }}<template v-if="draft.guessed && !draft.missing"> (escolhi a hora)</template>
                </span>
              </p>
            </template>
            <p v-else-if="!phrase.trim() && !empty" class="text-fg-3">Escreva como você fala. Serve para lembrete, alarme e timer.</p>
          </div>
        </form>

        <p v-if="store.status && !store.status.companion" class="mt-4 rounded-xl border hairline bg-card px-4 py-3 text-[13px] leading-5 text-fg-2">
          O ícone de {{ assistantName }} perto do relógio não está ligado. Sem ele, o aviso só aparece nesta janela, e sem som.
        </p>

        <section v-if="empty" class="mt-6">
          <p class="max-w-[34rem] text-[15px] leading-6 text-fg-2">
            Nada marcado. Escreva acima, ou peça por voz: "{{ assistantName }}, me lembra de pagar a luz amanhã às 9".
          </p>
          <div class="mt-4 flex flex-wrap gap-2">
            <button v-for="example in EXAMPLES" :key="example" type="button" class="btn btn-secondary btn-xs font-normal" @click="tryExample(example)">{{ example }}</button>
          </div>
        </section>

        <section v-if="waitingReminders.length" class="mt-8" aria-labelledby="esperando">
          <h2 id="esperando" class="text-[13px] font-medium text-fg-2">Esperando você</h2>
          <div class="mt-3 flex flex-col gap-2">
            <ReminderAlert v-for="reminder in waitingReminders" :key="`${reminder.id} ${reminder.rangAt}`" :reminder="reminder" :now="now" />
          </div>
        </section>

        <section v-if="timers.length" class="mt-8" aria-labelledby="timers">
          <h2 id="timers" class="text-[13px] font-medium text-fg-2">{{ timers.length === 1 ? 'Timer' : 'Timers' }}</h2>
          <div class="mt-3 flex flex-col gap-2">
            <TimerStrip v-for="reminder in timers" :key="reminder.id" :reminder="reminder" />
          </div>
        </section>

        <section v-for="day in days" :key="day.key" class="mt-8" :aria-labelledby="`dia-${day.key}`">
          <h2 :id="`dia-${day.key}`" class="text-[13px] font-medium text-fg-2">{{ day.label }}</h2>
          <ul class="mt-2 divide-y divide-fg/6 border-y hairline">
            <ReminderRow v-for="reminder in day.items" :key="reminder.id" :reminder="reminder" :now="now" />
          </ul>
        </section>

        <section v-if="store.reminders.done.length" class="mt-8">
          <button
            type="button"
            class="-ml-2 flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-fg-3 transition-colors hover:text-fg-2"
            :aria-expanded="showDone"
            @click="showDone = !showDone"
          >
            <ChevronRight :size="16" :stroke-width="1.5" class="transition-transform" :class="showDone ? 'rotate-90' : ''" />
            Feitos
            <span class="meta pl-1">{{ store.reminders.done.length }}</span>
          </button>
          <template v-if="showDone">
            <ul class="mt-2 divide-y divide-fg/6 border-y hairline">
              <li v-for="reminder in store.reminders.done" :key="reminder.id" class="flex min-h-10 items-center gap-4 py-2 text-[14px] leading-5 text-fg-2">
                <span class="min-w-0 flex-1 break-words">{{ subject(reminder) }}</span>
                <span class="meta shrink-0">{{ when(reminder.doneAt ?? reminder.dueAt) }}</span>
              </li>
            </ul>
            <p class="mt-2 text-[13px] leading-5 text-fg-3">Saem da lista depois de 30 dias.</p>
          </template>
        </section>

        <section class="mt-12 border-t hairline pt-6" aria-label="Como ele avisa">
          <div class="flex items-start gap-4">
            <div class="min-w-0 flex-1">
              <p class="text-[14px]">Falar em voz alta</p>
              <p class="mt-0.5 text-[13px] leading-5 text-fg-3">
                {{ voiceInstalled ? `Depois do toque, ${assistantName} diz o que é.` : 'Precisa da voz, que se instala em Ajustes.' }}
              </p>
            </div>
            <ToggleSwitch :on="voiceInstalled && (store.status?.settings.speakReminders ?? true)" label="Falar os lembretes em voz alta" :disabled="!voiceInstalled" @change="speak" />
          </div>
          <p class="mt-5 max-w-[36rem] text-[13px] leading-5 text-fg-3">
            O computador precisa estar ligado. Se na hora ele estiver desligado ou suspenso, o aviso aparece quando voltar. Só o alarme aumenta o volume, quando está baixo ou mudo.
          </p>
        </section>
      </div>
    </div>
  </div>
</template>
