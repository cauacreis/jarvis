<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Download, Gauge, LoaderCircle } from 'lucide-vue-next'
import type { HardwareInfo, InstalledModel, SpeedEvent, SpeedReport, SpeedResult, TuneResult } from '@shared/types'
import { api, streamNdjson } from '@/api'
import { useDownload } from '@/download'
import { assistantName, loadStatus, store } from '@/store'
import { decimalText, errorText, fullDate, gigabytes } from '@/ui'
import DownloadBar from './DownloadBar.vue'

withDefaults(defineProps<{ actionLabel?: string }>(), { actionLabel: 'Usar este modelo' })
const emit = defineEmits<{ ready: [result: TuneResult] }>()

interface Option {
  name: string
  note: string | null
  model: InstalledModel | null
  speed: SpeedResult | null
}

const hardware = ref<HardwareInfo | null>(null)
const installed = ref<InstalledModel[]>([])
const selected = ref<string | null>(null)
const { progress: pulling, percent, transferred, start, cancel } = useDownload()
const tuning = ref(false)
const testing = ref<{ model: string; index: number; total: number } | null>(null)
const rereading = ref(false)
const error = ref<string | null>(null)
let testCtrl: AbortController | null = null

const report = computed<SpeedReport | null>(() => store.status?.settings.speed ?? null)

async function load(fresh = false) {
  error.value = null
  try {
    const [hw, models] = await Promise.all([
      api.get<HardwareInfo>(fresh ? '/api/hardware?atualizar=1' : '/api/hardware'),
      api.get<InstalledModel[]>('/api/models'),
    ])
    hardware.value = hw
    installed.value = models
    if (!selected.value) {
      const isInstalled = (name: string | null | undefined): name is string => !!name && models.some((m) => m.name === name)
      const current = store.status?.settings.model
      const tested = report.value?.recommended
      selected.value = isInstalled(current) ? current : isInstalled(tested) ? tested : hw.tier.model
    }
  } catch (e) {
    error.value = errorText(e)
  }
}
onMounted(() => load())
onBeforeUnmount(() => testCtrl?.abort())

async function reread() {
  rereading.value = true
  await load(true)
  rereading.value = false
}

const options = computed<Option[]>(() => {
  const list: Option[] = []
  const seen = new Set<string>()
  const speedOf = (name: string) => report.value?.results.find((r) => r.model === name) ?? null
  const push = (name: string, note: string | null) => {
    if (seen.has(name)) return
    seen.add(name)
    list.push({ name, note, model: installed.value.find((m) => m.name === name) ?? null, speed: speedOf(name) })
  }
  const tier = hardware.value?.tier
  const tested = report.value?.recommended ?? null
  if (tested && installed.value.some((m) => m.name === tested)) {
    push(tested, tier?.model === tested ? 'Indicado para as peças e aprovado no teste' : 'Escolhido pelo teste de velocidade')
  }
  if (tier) {
    push(tier.model, 'Indicado para as peças deste computador')
    for (const alternative of tier.alternatives) push(alternative, 'Alternativa')
  }
  for (const model of installed.value) push(model.name, null)
  return list
})
const chosen = computed(() => options.value.find((o) => o.name === selected.value) ?? null)
const busy = computed(() => !!pulling.value || tuning.value || !!testing.value)

// Peças, em palavras de gente

const parts = computed(() => {
  const hw = hardware.value
  if (!hw) return []
  const cores = hw.cpu.cores ? `, ${hw.cpu.cores} núcleos` : ''
  const rows = [
    { label: 'Processador', value: `${hw.cpu.name}${cores}` },
    { label: 'Memória', value: `${gigabytes(hw.ramGb)}, ${gigabytes(hw.freeRamGb)} livres agora` },
  ]
  if (!hw.gpus.length) rows.push({ label: 'Placa de vídeo', value: 'Nenhuma encontrada' })
  for (const gpu of hw.gpus) {
    const memory = gpu.vramGb ? ` com ${gigabytes(gpu.vramGb)}` : ''
    const note = gpu.integrated
      ? ', integrada: divide a memória e quase não acelera o modelo'
      : gpu.vendor === 'nvidia'
        ? ''
        : ', o teste mostra se ela acelera o modelo'
    rows.push({ label: 'Placa de vídeo', value: `${gpu.name}${memory}${note}` })
  }
  if (hw.diskFreeGb !== null) rows.push({ label: 'Espaço para modelos', value: `${gigabytes(hw.diskFreeGb)} livres` })
  return rows
})

function where(result: SpeedResult) {
  if (result.gpuShare >= 0.99) return 'na placa de vídeo'
  if (result.gpuShare > 0) return `${Math.round(result.gpuShare * 100)}% na placa`
  return 'no processador'
}

function speedLine(result: SpeedResult) {
  if (!result.ok) return result.error ?? 'Não rodou no teste'
  const parts: string[] = []
  if (result.firstWordSeconds !== null) parts.push(`começa em ${decimalText(result.firstWordSeconds)} s`)
  if (result.wordsPerSecond !== null) parts.push(`${decimalText(result.wordsPerSecond)} palavras por segundo`)
  parts.push(where(result))
  return parts.join(', ')
}

function verdict(result: SpeedResult): { text: string; tone: string } | null {
  if (!result.ok) return null
  if (result.goodForVoice) return { text: 'Bom para conversar e para a ligação', tone: 'text-good' }
  if (result.goodForText) return { text: 'Bom para conversar por texto', tone: 'text-fg-2' }
  return { text: 'Lento neste computador', tone: 'text-bad' }
}

// Teste de velocidade

async function runTest() {
  error.value = null
  const ctrl = new AbortController()
  testCtrl = ctrl
  testing.value = { model: '', index: 0, total: 0 }
  try {
    for await (const event of streamNdjson<SpeedEvent>('/api/setup/speed', {}, ctrl.signal)) {
      if (event.type === 'error') throw new Error(event.message)
      if (event.type === 'start') testing.value = { model: event.model, index: event.index, total: event.total }
      if (event.type === 'done') {
        await loadStatus()
        if (event.report.recommended) selected.value = event.report.recommended
      }
    }
  } catch (e) {
    if (!ctrl.signal.aborted) error.value = errorText(e)
  } finally {
    testing.value = null
    testCtrl = null
  }
}

function cancelTest() {
  testCtrl?.abort()
}

// Download e uso

async function download() {
  const name = selected.value
  if (!name) return
  error.value = null
  try {
    if (await start(name)) installed.value = await api.get<InstalledModel[]>('/api/models')
  } catch (e) {
    error.value = errorText(e)
  }
}

async function use() {
  const name = selected.value
  if (!name) return
  error.value = null
  tuning.value = true
  try {
    const result = await api.post<TuneResult>('/api/setup/tune', { model: name })
    await loadStatus()
    emit('ready', result)
  } catch (e) {
    error.value = errorText(e)
  } finally {
    tuning.value = false
  }
}
</script>

<template>
  <div>
    <div class="rounded-xl border hairline px-4 py-3">
      <div class="flex items-center justify-between gap-3">
        <p class="text-[13px] font-medium">Este computador</p>
        <button type="button" class="btn btn-quiet btn-xs" :disabled="rereading || busy" @click="reread">
          <LoaderCircle v-if="rereading" :size="16" :stroke-width="1.5" class="animate-spin" />
          Ler de novo
        </button>
      </div>
      <p v-if="!hardware && !error" class="mt-2 text-[13px] text-fg-3">Lendo as peças</p>
      <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px] leading-5">
        <template v-for="(row, i) in parts" :key="i">
          <dt class="text-fg-3">{{ row.label }}</dt>
          <dd class="min-w-0 text-fg-2">{{ row.value }}</dd>
        </template>
      </dl>
    </div>

    <div class="mt-5">
      <p class="text-[13px] leading-5 text-fg-2">
        <template v-if="testing">
          Testando
          <template v-if="testing.total">
            <span class="font-mono">{{ testing.model }}</span>, {{ testing.index + 1 }} de {{ testing.total }}. Cada modelo é
            carregado sozinho, então o computador pode ficar mais lento por um momento.
          </template>
          <template v-else>, preparando.</template>
        </template>
        <template v-else-if="!installed.length">Baixe um modelo para poder testar a velocidade.</template>
        <template v-else-if="report">{{ report.reason }} Teste de {{ fullDate(report.measuredAt) }}.</template>
        <template v-else>
          O teste roda cada modelo instalado com a mesma pergunta e mede quanto ele demora aqui. {{ assistantName }}
          recomenda o melhor que responde num ritmo bom.
        </template>
      </p>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          :disabled="busy || !installed.length"
          @click="runTest"
        >
          <LoaderCircle v-if="testing" :size="16" :stroke-width="1.5" class="animate-spin" />
          <Gauge v-else :size="16" :stroke-width="1.5" />
          {{ testing ? 'Testando' : report ? 'Testar de novo' : 'Testar a velocidade' }}
        </button>
        <button v-if="testing" type="button" class="btn btn-quiet btn-sm" @click="cancelTest">Cancelar</button>
      </div>
    </div>

    <div class="mt-4 flex flex-col gap-1.5" role="radiogroup" aria-label="Modelo">
      <label
        v-for="option in options"
        :key="option.name"
        class="flex items-center gap-3 rounded-xl border px-4 py-3 transition-colors"
        :class="selected === option.name ? 'border-fg/20 bg-raised shadow-top' : 'border-fg/8 hover:border-fg/16'"
      >
        <input v-model="selected" type="radio" name="modelo" :value="option.name" class="sr-only" :disabled="busy" />
        <span
          class="flex size-4 shrink-0 items-center justify-center rounded-full border"
          :class="selected === option.name ? 'border-accent' : 'border-fg/25'"
        >
          <span v-if="selected === option.name" class="size-2 rounded-full bg-accent" />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate font-mono text-[13px]">{{ option.name }}</span>
          <span v-if="option.note" class="block text-[12px] leading-4 text-fg-3">{{ option.note }}</span>
          <span v-if="option.speed" class="mt-1 block text-[12px] leading-4 text-fg-2">{{ speedLine(option.speed) }}</span>
          <span v-if="option.speed && verdict(option.speed)" class="block text-[12px] leading-4" :class="verdict(option.speed)?.tone">
            {{ verdict(option.speed)?.text }}
          </span>
        </span>
        <span class="meta shrink-0">{{ option.model ? `instalado, ${gigabytes(option.model.sizeGb)}` : 'não instalado' }}</span>
      </label>
    </div>

    <DownloadBar v-if="pulling" class="mt-5" :status="pulling.status" :percent="percent" :transferred="transferred" @cancel="cancel" />

    <p v-if="error" class="mt-4 text-[13px] leading-5 text-bad" role="alert">{{ error }}</p>

    <div class="mt-5 flex flex-wrap items-center gap-3">
      <button v-if="chosen && !chosen.model" type="button" class="btn btn-primary" :disabled="busy" @click="download">
        <Download :size="16" :stroke-width="1.5" />
        Baixar
      </button>
      <button v-else type="button" class="btn btn-primary" :disabled="!chosen || busy" @click="use">
        <LoaderCircle v-if="tuning" :size="16" :stroke-width="1.5" class="animate-spin" />
        {{ tuning ? 'Medindo' : actionLabel }}
      </button>
      <p v-if="tuning" class="text-[13px] text-fg-3">Carregando o modelo e medindo quanto cabe na placa de vídeo</p>
    </div>
  </div>
</template>
