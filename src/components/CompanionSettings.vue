<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { SENSITIVITIES, type Sensitivity, type Settings } from '@shared/types'
import { api } from '@/api'
import { assistantName, saveSettings, store } from '@/store'
import { toastError } from '@/ui'
import ToggleSwitch from './ToggleSwitch.vue'

const companion = computed(() => store.status?.companion ?? null)
const settings = computed(() => store.status?.settings.companion ?? null)
const voiceInstalled = computed(() => store.status?.voiceInstalled ?? false)

const LEVELS: Record<Sensitivity, string> = { baixa: 'Baixa', normal: 'Normal', alta: 'Alta' }

async function save(patch: Partial<Settings['companion']>) {
  try {
    await saveSettings({ companion: patch })
  } catch (error) {
    toastError(error)
  }
}

async function startWithWindows(on: boolean) {
  try {
    await api.post('/api/inicio', { on })
  } catch (error) {
    toastError(error)
  }
}

// O atalho é aprendido apertando.

const capturing = ref(false)
const KEYS: Record<string, string> = {
  Space: 'Espaco',
  Enter: 'Enter',
  Tab: 'Tab',
  Insert: 'Insert',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Cima',
  ArrowDown: 'Baixo',
  ArrowLeft: 'Esquerda',
  ArrowRight: 'Direita',
}
function keyName(event: KeyboardEvent): string | null {
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1] ?? /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1]
  return letter ?? KEYS[event.code] ?? (/^F\d+$/.test(event.code) ? event.code : null)
}
function onKeydown(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Escape') {
    stopCapturing()
    return
  }
  const key = keyName(event)
  if (!key) return
  const held = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Win'].filter(Boolean)
  stopCapturing()
  void save({ hotkey: [...held, key].join('+') })
}
function startCapturing() {
  capturing.value = true
  window.addEventListener('keydown', onKeydown, true)
}
function stopCapturing() {
  capturing.value = false
  window.removeEventListener('keydown', onKeydown, true)
}
onBeforeUnmount(stopCapturing)
</script>

<template>
  <p v-if="!companion || !settings" class="text-[13px] leading-5 text-fg-2">
    O ícone de {{ assistantName }} perto do relógio não está ligado. Feche esta janela e abra {{ assistantName }} pelo atalho para usar esta parte.
  </p>
  <div v-else class="flex flex-col gap-6">
    <div class="flex items-start gap-4">
      <div class="min-w-0 flex-1">
        <p class="text-[14px]">Ligar junto com o Windows</p>
        <p class="mt-0.5 text-[13px] leading-5 text-fg-3">Fica perto do relógio, sem abrir janela.</p>
      </div>
      <ToggleSwitch :on="companion.startsWithWindows" label="Ligar junto com o Windows" @change="startWithWindows" />
    </div>

    <div class="flex flex-wrap items-start gap-4">
      <div class="min-w-[220px] flex-1">
        <p class="text-[14px]">Atalho de teclado</p>
        <p class="mt-0.5 text-[13px] leading-5 text-fg-3">Chama de qualquer programa. Fale ou escreva o pedido.</p>
        <p v-if="settings.hotkey && !companion.hotkeyOk" class="mt-1 text-[13px] leading-5 text-bad" role="alert">Outro programa já usa esse atalho. Escolha outro.</p>
      </div>
      <div class="flex items-center gap-2">
        <span v-if="capturing" class="text-[13px] text-fg-2" role="status">Aperte as teclas</span>
        <span v-else-if="settings.hotkey" class="flex items-center gap-1">
          <kbd v-for="k in settings.hotkey.split('+')" :key="k" class="keycap">{{ k }}</kbd>
        </span>
        <span v-else class="text-[13px] text-fg-3">Nenhum</span>
        <button type="button" class="btn btn-secondary btn-xs" @click="capturing ? stopCapturing() : startCapturing()">{{ capturing ? 'Cancelar' : 'Mudar' }}</button>
        <button v-if="settings.hotkey && !capturing" type="button" class="btn btn-quiet btn-xs" @click="save({ hotkey: '' })">Tirar</button>
      </div>
    </div>

    <div>
      <div class="flex items-start gap-4">
        <div class="min-w-0 flex-1">
          <p class="text-[14px]">Atender pelo nome</p>
          <p class="mt-0.5 text-[13px] leading-5 text-fg-3">
            Diga "{{ assistantName }}" e o pedido na mesma frase. Para isso, o microfone fica aberto o tempo todo: o som é analisado neste
            computador e descartado na hora, sem gravar. Usa cerca de 1,3 GB de memória.
          </p>
        </div>
        <ToggleSwitch :on="settings.answerByName" label="Atender pelo nome" :disabled="!voiceInstalled" @change="(on) => save({ answerByName: on })" />
      </div>
      <p v-if="!voiceInstalled" class="mt-2 text-[13px] leading-5 text-fg-2">Precisa da voz, que se instala na parte acima.</p>
      <template v-else-if="settings.answerByName">
        <p v-if="companion.microphone" class="mt-2 text-[13px] leading-5 text-bad" role="alert">{{ companion.microphone }}</p>
        <p v-else class="mt-2 flex items-center gap-2 text-[13px] text-fg-2" role="status">
          <span class="size-1.5 rounded-full" :class="companion.listening ? 'bg-accent' : 'bg-fg/25'" aria-hidden="true" />
          {{ companion.listening ? 'Esperando o nome' : 'Preparando' }}
        </p>
        <div class="mt-4">
          <p id="sensibilidade" class="text-[13px] text-fg-2">Sensibilidade ao nome</p>
          <div class="mt-2 flex h-8 w-fit items-center rounded-lg border hairline bg-raised p-0.5" role="radiogroup" aria-labelledby="sensibilidade">
            <button
              v-for="level in SENSITIVITIES"
              :key="level"
              type="button"
              role="radio"
              :aria-checked="settings.sensitivity === level"
              class="h-6 rounded-md px-2.5 text-[12px] font-medium transition-colors"
              :class="settings.sensitivity === level ? 'bg-card text-fg shadow-top' : 'text-fg-3 hover:text-fg-2'"
              @click="save({ sensitivity: level })"
            >
              {{ LEVELS[level] }}
            </button>
          </div>
          <p class="mt-1.5 text-[12px] leading-4 text-fg-3">Se ele não ouvir quando você chama, suba. Se responder sem ser chamado, baixe.</p>
        </div>
      </template>
    </div>
  </div>
</template>
