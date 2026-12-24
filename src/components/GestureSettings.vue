<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { GESTURE_NAMES } from '@shared/gestos'
import { FREE_GESTURES, GESTURE_TIMES, LIMITS, type FreeGesture, type GestureName, type GestureSettings, type GestureTime } from '@shared/types'
import { api } from '@/api'
import { assistantName, saveSettings, store } from '@/store'
import { toastError, ui } from '@/ui'
import HandDrawing from './HandDrawing.vue'
import ToggleSwitch from './ToggleSwitch.vue'

const companion = computed(() => store.status?.companion ?? null)
const settings = computed(() => store.status?.settings.gestures ?? null)
const always = computed(() => settings.value?.when === 'sempre')

const TIMES: Record<GestureTime, string> = { sempre: 'O tempo todo', comigo: 'Só quando for preciso' }

const fixed = computed<{ gesture: GestureName; does: string }[]>(() => {
  const rest = (text: string) => (always.value ? ` ${text}` : '')
  return [
    ...(always.value ? ([{ gesture: 'acenar', does: `Chama ${assistantName.value}. Depois da resposta, encerra.` }] as const) : []),
    { gesture: 'joinha', does: `Sim. Num lembrete, marca como feito.${rest('Com música tocando, aumenta o volume.')}` },
    { gesture: 'negativo', does: `Não. Num lembrete, adia.${rest('Com música tocando, abaixa o volume.')}` },
    { gesture: 'mao', does: `Para a fala ou o alarme, e recusa uma pergunta.${rest('Com música tocando, pausa e continua.')}` },
    { gesture: 'silencio', does: 'Para a fala ou o alarme.' },
    ...(always.value ? ([{ gesture: 'ligar', does: `Chama ${assistantName.value}.` }] as const) : []),
  ]
})

const state = computed(() => {
  const camera = companion.value?.camera
  if (!camera) return null
  if (camera.state === 'falhou') return { text: camera.message, live: false, bad: true }
  if (camera.state === 'ocupada') return { text: 'Outro programa está usando a câmera. Os gestos voltam quando ele terminar.', live: false, bad: false }
  if (camera.state === 'aberta') return { text: camera.message || 'Câmera aberta, vendo os seus gestos', live: !camera.message, bad: false }
  return { text: always.value ? 'Abrindo a câmera' : 'Câmera fechada', live: false, bad: false }
})

async function save(patch: Partial<GestureSettings>) {
  try {
    await saveSettings({ gestures: patch })
  } catch (error) {
    toastError(error)
  }
}

// O pedido de cada gesto livre, guardado ao sair do campo.

const drafts = ref<Partial<Record<FreeGesture, string>>>({})
watch(
  () => settings.value?.orders,
  (now, before) => {
    // Só o que mudou: a pessoa pode estar no meio de outro campo.
    for (const gesture of FREE_GESTURES) if (now?.[gesture] !== before?.[gesture]) drafts.value[gesture] = now?.[gesture] ?? ''
  },
  { immediate: true },
)

function keep(gesture: FreeGesture) {
  const text = (drafts.value[gesture] ?? '').trim()
  if (text !== (settings.value?.orders[gesture] ?? '')) void save({ orders: { [gesture]: text } })
}

// Experimentar: o gesto visto acende na lista, e nenhum faz nada.

const trying = ref(false)
const seen = ref<GestureName | null>(null)
let fading: ReturnType<typeof setTimeout> | null = null

async function experiment(on: boolean) {
  try {
    await api.post('/api/gestos/experimentar', { on })
    trying.value = on
  } catch (error) {
    trying.value = false
    toastError(error)
  }
}
watch(
  () => ui.gesture,
  (gesture) => {
    if (!gesture || !trying.value) return
    seen.value = gesture.name
    if (fading) clearTimeout(fading)
    fading = setTimeout(() => (seen.value = null), 1600)
  },
)
onBeforeUnmount(() => {
  if (fading) clearTimeout(fading)
  if (trying.value) void experiment(false)
})
</script>

<template>
  <p v-if="!companion || !settings" class="text-[13px] leading-5 text-fg-2">
    O ícone de {{ assistantName }} perto do relógio não está ligado. Feche esta janela e abra {{ assistantName }} pelo atalho para usar esta parte.
  </p>
  <div v-else class="flex flex-col gap-6">
    <div>
      <div class="flex items-start gap-4">
        <div class="min-w-0 flex-1">
          <p class="text-[14px]">Entender meus gestos</p>
          <p class="mt-0.5 text-[13px] leading-5 text-fg-3">
            A luz da câmera fica acesa enquanto ela estiver aberta. A imagem é analisada neste computador e descartada na hora, sem gravar nem
            enviar. Com a tela bloqueada, a câmera fecha.
          </p>
        </div>
        <ToggleSwitch :on="settings.on" label="Entender meus gestos" @change="(on) => save({ on })" />
      </div>
      <p v-if="settings.on && state" class="mt-2 flex items-start gap-2 text-[13px] leading-5" :class="state.bad ? 'text-bad' : 'text-fg-2'" role="status">
        <span v-if="!state.bad" class="mt-[7px] size-1.5 shrink-0 rounded-full" :class="state.live ? 'bg-accent' : 'bg-fg/25'" aria-hidden="true" />
        {{ state.text }}
      </p>
    </div>

    <template v-if="settings.on">
      <div>
        <p id="quando-ver" class="text-[13px] text-fg-2">Câmera aberta</p>
        <div class="mt-2 flex h-8 w-fit items-center rounded-lg border hairline bg-raised p-0.5" role="radiogroup" aria-labelledby="quando-ver">
          <button
            v-for="time in GESTURE_TIMES"
            :key="time"
            type="button"
            role="radio"
            :aria-checked="settings.when === time"
            class="h-6 rounded-md px-2.5 text-[12px] font-medium transition-colors"
            :class="settings.when === time ? 'bg-card text-fg shadow-top' : 'text-fg-3 hover:text-fg-2'"
            @click="save({ when: time })"
          >
            {{ TIMES[time] }}
          </button>
        </div>
        <p class="mt-1.5 text-[12px] leading-4 text-fg-3">
          {{ always ? 'Dá para chamar acenando e mexer na música de longe. Gasta mais bateria.' : 'Numa conversa por voz, numa pergunta ou num lembrete. Para chamar, use o atalho ou o nome.' }}
        </p>
      </div>

      <div>
        <div class="flex min-h-8 items-center gap-4">
          <p class="min-w-0 flex-1 text-[13px] leading-5 text-fg-2" :role="trying ? 'status' : undefined">
            {{ trying ? 'Faça um gesto e segure a mão parada. Enquanto você experimenta, nenhum deles faz nada.' : 'O que cada gesto faz' }}
          </p>
          <button type="button" class="btn btn-secondary btn-xs" @click="experiment(!trying)">{{ trying ? 'Terminar' : 'Experimentar' }}</button>
        </div>
        <ul class="mt-2">
          <li v-for="{ gesture, does } in fixed" :key="gesture" class="flex min-h-16 items-center gap-4 border-t hairline py-3">
            <HandDrawing :gesture="gesture" class="shrink-0 transition-colors" :class="seen === gesture ? 'text-accent' : 'text-fg-2'" />
            <div class="min-w-0 flex-1">
              <p class="text-[14px]">{{ GESTURE_NAMES[gesture] }}</p>
              <p class="text-[13px] leading-5 text-fg-3">{{ does }}</p>
            </div>
          </li>
        </ul>
      </div>

      <div v-if="always">
        <p class="text-[13px] text-fg-2">Gestos à sua escolha</p>
        <p class="mt-0.5 text-[13px] leading-5 text-fg-3">
          Escreva o pedido como você falaria, por exemplo "abre o Spotify", ou combine falando: "quando eu fizer paz e amor, abre o Spotify". O que não
          tem volta continua esperando o seu sim.
        </p>
        <ul class="mt-2">
          <li v-for="gesture in FREE_GESTURES" :key="gesture" class="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 border-t hairline py-3">
            <HandDrawing :gesture="gesture" class="shrink-0 transition-colors" :class="seen === gesture ? 'text-accent' : 'text-fg-2'" />
            <label :for="`gesto-${gesture}`" class="w-32 text-[14px]">{{ GESTURE_NAMES[gesture] }}</label>
            <input
              :id="`gesto-${gesture}`"
              v-model="drafts[gesture]"
              class="field min-w-[200px] flex-1"
              :maxlength="LIMITS.gestureOrder"
              placeholder="Não faz nada"
              autocomplete="off"
              @blur="keep(gesture)"
              @keydown.enter="keep(gesture)"
            />
          </li>
        </ul>
      </div>
    </template>
  </div>
</template>
