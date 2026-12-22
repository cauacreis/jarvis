<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Download, LoaderCircle, Volume2 } from 'lucide-vue-next'
import {
  STT_LABELS,
  STT_SIZES_MB,
  VOICE_LABELS,
  VOICES,
  type CallMode,
  type SttModel,
  type VoiceInstallEvent,
  type VoiceName,
  type VoiceStatus,
} from '@shared/types'
import { api, streamNdjson } from '@/api'
import { call } from '@/call'
import { loadStatus, saveSettings, store } from '@/store'
import { decimalText, errorText, toastError } from '@/ui'

const status = ref<VoiceStatus | null>(null)
const progress = ref<{ text: string; percent: number | null } | null>(null)
const error = ref<string | null>(null)
const sampling = ref(false)
let installCtrl: AbortController | null = null
let sampleCtx: AudioContext | null = null

const voice = computed(() => store.status?.settings.voice ?? null)
const speedDraft = ref(voice.value?.speed ?? 1)

async function load() {
  try {
    status.value = await api.get<VoiceStatus>('/api/voz')
  } catch (e) {
    error.value = errorText(e)
  }
}
onMounted(load)
onBeforeUnmount(() => {
  installCtrl?.abort()
  void sampleCtx?.close().catch(() => {})
})

const installed = computed(() => !!status.value && status.value.missing.length === 0)
const downloadSize = computed(() => {
  const s = status.value
  if (!s) return ''
  const total = 340 + STT_SIZES_MB.small + (s.gpu ? STT_SIZES_MB['large-v3-turbo'] : 0) + 300
  return total >= 1000 ? `${decimalText(Math.round(total / 100) / 10)} GB` : `${total} MB`
})

async function install() {
  error.value = null
  const ctrl = new AbortController()
  installCtrl = ctrl
  progress.value = { text: 'Começando', percent: null }
  try {
    for await (const event of streamNdjson<VoiceInstallEvent>('/api/voz/instalar', {}, ctrl.signal)) {
      if (event.type === 'error') throw new Error(event.message)
      if (event.type === 'etapa') progress.value = { text: event.texto, percent: event.percent }
      if (event.type === 'done') status.value = event.status
    }
    await loadStatus()
  } catch (e) {
    if (!ctrl.signal.aborted) error.value = errorText(e)
  } finally {
    progress.value = null
    installCtrl = null
    void load()
  }
}

function cancelInstall() {
  installCtrl?.abort()
}

async function save(patch: Partial<{ voice: VoiceName; speed: number; mode: CallMode; stt: SttModel }>) {
  if (!voice.value) return
  try {
    await saveSettings({ voice: { ...voice.value, ...patch } })
  } catch (e) {
    toastError(e)
  }
}

function saveSpeed() {
  const speed = Math.round(speedDraft.value * 100) / 100
  if (speed !== voice.value?.speed) void save({ speed })
}

async function listen(name: VoiceName) {
  if (sampling.value) return
  sampling.value = true
  try {
    const res = await fetch('/api/voz/amostra', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ voz: name, velocidade: speedDraft.value }),
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      throw new Error(body.error ?? 'Não consegui tocar a amostra.')
    }
    sampleCtx ??= new AudioContext()
    const buffer = await sampleCtx.decodeAudioData(await res.arrayBuffer())
    const source = sampleCtx.createBufferSource()
    source.buffer = buffer
    source.connect(sampleCtx.destination)
    source.start()
  } catch (e) {
    toastError(e)
  } finally {
    sampling.value = false
  }
}

const MODES: { value: CallMode; label: string }[] = [
  { value: 'maos-livres', label: 'Mãos livres' },
  { value: 'aperte', label: 'Aperte para falar' },
]
</script>

<template>
  <div>
    <p v-if="!status && !error" class="text-[13px] text-fg-3">Lendo a voz</p>

    <template v-if="status && !installed">
      <p class="text-[14px] leading-[22px] text-fg-2">
        Para conversar por voz, a voz precisa ser instalada uma vez: os programas, a voz sintetizada e o
        reconhecimento de fala. São cerca de {{ downloadSize }}{{ status.gpu ? ', mais os pacotes da placa de vídeo,' : '' }} baixados agora; depois tudo roda neste computador, sem
        internet.
      </p>
      <p v-if="!status.canInstall" class="mt-3 text-[13px] leading-5 text-bad">
        Falta o uv, que instala os programas da voz. Instale com "winget install astral-sh.uv" num terminal e volte
        aqui.
      </p>
      <div v-if="progress" class="mt-4">
        <div class="flex items-center justify-between text-[13px]">
          <span class="text-fg-2">{{ progress.text }}</span>
          <span class="meta">{{ progress.percent !== null ? `${progress.percent}%` : '' }}</span>
        </div>
        <div class="mt-2 h-1 overflow-hidden rounded-full bg-fg/8">
          <div
            v-if="progress.percent !== null"
            class="h-full origin-left rounded-full bg-accent transition-transform duration-300"
            :style="{ transform: `scaleX(${progress.percent / 100})` }"
          />
        </div>
        <button type="button" class="btn btn-quiet btn-xs mt-2" @click="cancelInstall">Cancelar</button>
      </div>
      <button
        v-else
        type="button"
        class="btn btn-primary mt-4"
        :disabled="!status.canInstall || status.installing"
        @click="install"
      >
        <Download :size="16" :stroke-width="1.5" />
        Instalar a voz
      </button>
    </template>

    <template v-if="installed && voice">
      <div class="flex flex-col gap-6">
        <div>
          <p class="text-[13px] text-fg-2">Voz</p>
          <div class="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Voz">
            <div
              v-for="name in VOICES"
              :key="name"
              class="flex items-center rounded-lg border transition-colors"
              :class="voice.voice === name ? 'border-fg/20 bg-raised shadow-top' : 'border-fg/8 hover:border-fg/16'"
            >
              <button
                type="button"
                role="radio"
                :aria-checked="voice.voice === name"
                class="h-8 pl-3 pr-2 text-[13px]"
                :class="voice.voice === name ? 'text-fg' : 'text-fg-2'"
                @click="save({ voice: name })"
              >
                {{ VOICE_LABELS[name] }}
              </button>
              <button
                type="button"
                class="btn btn-quiet btn-icon-sm mr-1"
                :aria-label="`Ouvir a voz ${VOICE_LABELS[name]}`"
                :title="`Ouvir ${VOICE_LABELS[name]}`"
                :disabled="sampling || !!call.sessionId"
                @click="listen(name)"
              >
                <LoaderCircle v-if="sampling" :size="16" :stroke-width="1.5" class="animate-spin" />
                <Volume2 v-else :size="16" :stroke-width="1.5" />
              </button>
            </div>
          </div>
          <p class="mt-1.5 text-[12px] leading-4 text-fg-3">A primeira amostra demora alguns segundos: a voz carrega.</p>
        </div>

        <div>
          <label for="velocidade-voz" class="text-[13px] text-fg-2">Velocidade da fala</label>
          <div class="mt-2 flex max-w-[320px] items-center gap-3">
            <input
              id="velocidade-voz"
              v-model.number="speedDraft"
              type="range"
              min="0.8"
              max="1.3"
              step="0.05"
              class="min-w-0 flex-1 accent-[var(--c-accent)]"
              @change="saveSpeed"
            />
            <span class="meta w-10 shrink-0 text-right tabular-nums">{{ decimalText(speedDraft) }}×</span>
          </div>
        </div>

        <div>
          <p class="text-[13px] text-fg-2">Na ligação</p>
          <div class="mt-2 flex h-8 w-fit items-center rounded-lg border hairline bg-raised p-0.5" role="radiogroup" aria-label="Como falar na ligação">
            <button
              v-for="option in MODES"
              :key="option.value"
              type="button"
              role="radio"
              :aria-checked="voice.mode === option.value"
              class="h-6 rounded-md px-2.5 text-[12px] font-medium transition-colors"
              :class="voice.mode === option.value ? 'bg-card text-fg shadow-top' : 'text-fg-3 hover:text-fg-2'"
              @click="save({ mode: option.value })"
            >
              {{ option.label }}
            </button>
          </div>
          <p class="mt-1.5 text-[12px] leading-4 text-fg-3">
            Mãos livres percebe sozinho quando você terminou de falar. Aperte para falar fala só enquanto você segura o
            espaço: melhor com barulho em volta ou sem fone de ouvido.
          </p>
        </div>

        <div>
          <p class="text-[13px] text-fg-2">Reconhecimento de fala</p>
          <div v-if="status && status.installedStt.length > 1" class="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Reconhecimento de fala">
            <button
              v-for="model in status.installedStt"
              :key="model"
              type="button"
              role="radio"
              :aria-checked="voice.stt === model"
              class="h-8 rounded-lg border px-3 text-[13px] transition-colors"
              :class="voice.stt === model ? 'border-fg/20 bg-raised text-fg shadow-top' : 'border-fg/8 text-fg-2 hover:border-fg/16'"
              @click="save({ stt: model })"
            >
              {{ STT_LABELS[model] }}
            </button>
          </div>
          <p class="mt-1.5 text-[13px] leading-5 text-fg-3">
            {{ STT_LABELS[voice.stt] }}, escolhido pelo teste da instalação: o mais preciso que entende você rápido neste
            computador.
          </p>
        </div>
      </div>
    </template>

    <p v-if="error" class="mt-4 text-[13px] leading-5 text-bad" role="alert">{{ error }}</p>
  </div>
</template>
