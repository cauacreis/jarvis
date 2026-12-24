<script setup lang="ts">
import { computed, ref } from 'vue'
import { Download, LoaderCircle, Menu, Upload } from 'lucide-vue-next'
import { CONTEXT_SIZES, type HandsMode, type ImportResult, type TuneResult } from '@shared/types'
import { api } from '@/api'
import CameraSettings from '@/components/CameraSettings.vue'
import CompanionSettings from '@/components/CompanionSettings.vue'
import GestureSettings from '@/components/GestureSettings.vue'
import ModelSetup from '@/components/ModelSetup.vue'
import OutsideAis from '@/components/OutsideAis.vue'
import VoiceSettings from '@/components/VoiceSettings.vue'
import { assistantName, loadSessions, loadStatus, saveSettings, store } from '@/store'
import { confirmDialog, contextWords, decimalText, fullDate, gigabytes, toast, toastError, ui } from '@/ui'

const THEMES = [
  { value: 'escuro', label: 'Escuro' },
  { value: 'claro', label: 'Claro' },
  { value: 'sistema', label: 'Sistema' },
] as const

const HANDS: { value: HandsMode; label: string; text: string }[] = [
  { value: 'livre', label: 'Livre', text: 'Abre, procura, lê, escreve e organiza arquivos sem perguntar. Antes de apagar, substituir, enviar ou rodar um comando, mostra o que vai fazer e espera o seu sim.' },
  { value: 'cuidado', label: 'Com cuidado', text: 'Pergunta também antes de criar, mover ou renomear um arquivo e de escrever numa janela.' },
  { value: 'desligado', label: 'Desligado', text: 'Só conversa.' },
]

const settings = computed(() => store.status?.settings)
const outside = computed(() => store.status?.outside ?? null)
const modelName = computed(() => settings.value?.model?.replace(/^@[^/]+\//, '') ?? '')
const currentSpeed = computed(() => {
  const s = settings.value
  const result = s?.speed?.results.find((r) => r.model === s.model)
  return result?.ok && result.firstWordSeconds !== null && result.wordsPerSecond !== null ? result : null
})
const changingModel = ref(false)
const measuring = ref(false)
const restoring = ref(false)
const importing = ref(false)
const importInput = ref<HTMLInputElement | null>(null)
/** O mesmo limite do servidor. */
const IMPORT_LIMIT_BYTES = 100 * 1024 * 1024
const nameDraft = ref(settings.value?.userName ?? '')
const assistantDraft = ref(settings.value?.assistantName ?? '')
const theme = ref(readTheme())
const fileInput = ref<HTMLInputElement | null>(null)

function readTheme(): string {
  try {
    return localStorage.getItem('jarvis-tema') ?? 'escuro'
  } catch {
    return 'escuro'
  }
}
function setTheme(value: string) {
  theme.value = value
  try {
    localStorage.setItem('jarvis-tema', value)
  } catch {
    // sem armazenamento: vale até fechar
  }
  window.jarvisAplicarTema?.()
}

function placement(result: TuneResult) {
  if (result.onGpu === 'total') return `cabe todo na placa de vídeo (${gigabytes(result.vramGb)})`
  if (result.onGpu === 'parcial') return `parte na placa (${gigabytes(result.vramGb)} de ${gigabytes(result.sizeGb)}), parte na memória`
  return 'roda no processador, sem placa de vídeo'
}

async function measure() {
  const model = settings.value?.model
  if (!model) return
  measuring.value = true
  try {
    await api.post<TuneResult>('/api/setup/tune', { model })
    await loadStatus()
    toast('Medição atualizada')
  } catch (error) {
    toastError(error)
  } finally {
    measuring.value = false
  }
}

function onModelReady() {
  changingModel.value = false
  toast('Modelo trocado')
}

async function backToLocal() {
  const model = settings.value?.localModel
  if (!model) return
  try {
    await saveSettings({ model })
    toast('As conversas ficam de novo só neste computador')
  } catch (error) {
    toastError(error)
  }
}

async function setHands(hands: HandsMode) {
  try {
    await saveSettings({ hands })
  } catch (error) {
    toastError(error)
  }
}

async function setContext(event: Event) {
  const numCtx = Number((event.target as HTMLSelectElement).value)
  try {
    await saveSettings({ numCtx })
  } catch (error) {
    toastError(error)
  }
}

async function saveName() {
  const name = nameDraft.value.trim()
  if (name === (settings.value?.userName ?? '')) return
  try {
    await saveSettings({ userName: name })
    toast('Nome guardado')
  } catch (error) {
    toastError(error)
  }
}

async function saveAssistantName() {
  const name = assistantDraft.value.trim()
  if (name === (settings.value?.assistantName ?? '')) return
  try {
    await saveSettings({ assistantName: name })
    // Vazio volta ao padrão: o campo mostra o nome que ficou valendo.
    assistantDraft.value = assistantName.value
    toast(`Agora o assistente se chama ${assistantName.value}`)
  } catch (error) {
    assistantDraft.value = assistantName.value
    toastError(error)
  }
}

function blur(event: Event) {
  ;(event.target as HTMLInputElement).blur()
}

function importSummary(result: ImportResult): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const added = result.imported + result.copies
  if (!added) return result.skipped ? 'Nada novo: as conversas do arquivo já estavam aqui' : 'O arquivo não tinha conversas'
  let text = plural(added, 'conversa importada', 'conversas importadas')
  // Cópia: já existia aqui com outro conteúdo, e a daqui ficou como estava.
  if (result.copies === added) text += ' como cópia, porque a daqui é diferente'
  else if (result.copies) text += `, ${result.copies} como cópia porque a daqui é diferente`
  if (result.skipped) text += `. ${plural(result.skipped, 'já estava aqui', 'já estavam aqui')}`
  return text
}

async function importFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > IMPORT_LIMIT_BYTES) {
    toast('Este arquivo é grande demais para importar', 'erro')
    return
  }
  importing.value = true
  try {
    const result = await api.postRaw<ImportResult>('/api/import', await file.text())
    await loadSessions()
    toast(importSummary(result))
  } catch (error) {
    toastError(error)
  } finally {
    importing.value = false
  }
}

async function restore(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const ok = await confirmDialog({
    title: 'Restaurar a cópia de segurança?',
    body: `Tudo o que está aqui agora será trocado pelo conteúdo de ${file.name}. Antes, uma cópia do estado atual fica guardada na pasta de backups.`,
    confirmLabel: 'Restaurar',
    danger: true,
  })
  if (!ok) return
  restoring.value = true
  try {
    await api.upload('/api/restore', file)
    window.location.reload()
  } catch (error) {
    toastError(error)
    restoring.value = false
  }
}
</script>

<template>
  <div class="flex h-full flex-col">
    <header class="flex h-14 shrink-0 items-center gap-2 border-b hairline px-4 lg:px-6">
      <button type="button" class="btn btn-quiet btn-icon md:hidden" aria-label="Abrir a lista de sessões" @click="ui.sidebarOpen = true">
        <Menu :size="16" :stroke-width="1.5" />
      </button>
      <h1 class="text-[15px] font-medium">Ajustes</h1>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="entra mx-auto flex max-w-[52rem] flex-col px-6 py-10">
        <section class="grid gap-4 pb-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Modelo</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">
              {{ outside ? `Quem responde agora é a ${outside}.` : 'O modelo que responde, rodando no Ollama deste computador.' }}
            </p>
          </div>
          <div v-if="outside && settings && !changingModel">
            <p class="break-all font-mono text-[14px]">{{ modelName }}</p>
            <p class="mt-1 max-w-[32rem] text-[13px] leading-5 text-fg-2">
              O que você escreve ou diz, {{ store.status?.eyes?.startsWith('@') ? 'as fotos que você mostra, ' : '' }}o dossiê, o seu perfil e o que
              {{ assistantName }} lê neste computador vão para a {{ outside }}.
            </p>
            <div class="mt-4 flex flex-wrap gap-2">
              <button v-if="settings.localModel" type="button" class="btn btn-secondary btn-sm" @click="backToLocal">Voltar para o {{ settings.localModel }}, deste computador</button>
              <button v-else type="button" class="btn btn-secondary btn-sm" @click="changingModel = true">Escolher um modelo deste computador</button>
            </div>
          </div>
          <div v-else>
            <ModelSetup v-if="changingModel || !settings?.model" action-label="Usar este modelo" @ready="onModelReady" />
            <template v-else>
              <p class="font-mono text-[14px]">{{ settings.model }}</p>
              <p v-if="settings.tuned && settings.tuned.model === settings.model" class="mt-1 text-[13px] leading-5 text-fg-2">
                Medido em {{ fullDate(settings.tuned.measuredAt) }}: {{ placement(settings.tuned) }}.
              </p>
              <p v-else class="mt-1 text-[13px] leading-5 text-fg-2">Ainda não medido neste computador.</p>
              <p v-if="currentSpeed" class="mt-1 text-[13px] leading-5 text-fg-2">
                No teste de velocidade, começou a responder em {{ decimalText(currentSpeed.firstWordSeconds ?? 0) }} s e
                escreveu {{ decimalText(currentSpeed.wordsPerSecond ?? 0) }} palavras por segundo.
              </p>
              <div class="mt-4 flex flex-wrap gap-2">
                <button type="button" class="btn btn-secondary btn-sm" @click="changingModel = true">Trocar de modelo</button>
                <button type="button" class="btn btn-quiet btn-sm" :disabled="measuring" @click="measure">
                  <LoaderCircle v-if="measuring" :size="16" :stroke-width="1.5" class="animate-spin" />
                  {{ measuring ? 'Medindo' : 'Medir de novo' }}
                </button>
              </div>
            </template>
            <button v-if="changingModel" type="button" class="btn btn-quiet btn-sm mt-3" @click="changingModel = false">Cancelar</button>
          </div>
        </section>

        <section id="ias" class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Outras IAs</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">
              Conecte com a sua chave quando quiser respostas mais fortes. Só recebe as suas conversas a que você escolher para responder.
            </p>
          </div>
          <OutsideAis />
        </section>

        <section id="voz" class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Voz</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">Para a ligação e os áudios. Ouve e fala neste computador, sem internet.</p>
          </div>
          <VoiceSettings />
        </section>

        <section id="camera" class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Câmera</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">Para mostrar algo e perguntar sobre aquilo.</p>
          </div>
          <CameraSettings />
        </section>

        <section id="gestos" class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Gestos</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">Para responder, parar e chamar com a mão.</p>
          </div>
          <GestureSettings />
        </section>

        <section id="chamar" class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Chamar sem abrir</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">{{ assistantName }} fica ligado perto do relógio e atende em qualquer programa.</p>
          </div>
          <CompanionSettings />
        </section>

        <section id="computador" class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">No computador</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">O que {{ assistantName }} pode fazer nos seus programas e arquivos.</p>
          </div>
          <div>
            <div role="radiogroup" aria-label="O que ele pode fazer no computador" class="divide-y divide-fg/8 rounded-xl border hairline">
              <button
                v-for="option in HANDS"
                :key="option.value"
                type="button"
                role="radio"
                :aria-checked="settings?.hands === option.value"
                class="flex w-full gap-3 px-4 py-3 text-left"
                @click="setHands(option.value)"
              >
                <span
                  class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors"
                  :class="settings?.hands === option.value ? 'border-accent' : 'border-fg/25'"
                  aria-hidden="true"
                >
                  <span v-if="settings?.hands === option.value" class="size-2 rounded-full bg-accent" />
                </span>
                <span class="min-w-0">
                  <span class="block text-[14px]" :class="settings?.hands === option.value ? 'text-fg' : 'text-fg-2'">{{ option.label }}</span>
                  <span class="mt-0.5 block text-[13px] leading-5 text-fg-3">{{ option.text }}</span>
                </span>
              </button>
            </div>
            <p v-if="store.status && !store.status.handsReady" class="mt-3 text-[13px] leading-5 text-bad" role="alert">
              A parte que age no Windows não está pronta. Feche {{ assistantName }} pelo ícone perto do relógio e abra de novo pelo atalho.
            </p>
          </div>
        </section>

        <section class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Memória da conversa</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">Quanto da conversa o modelo enxerga de uma vez.</p>
          </div>
          <div>
            <label for="memoria" class="sr-only">Memória da conversa</label>
            <select id="memoria" class="field max-w-[320px]" :value="settings?.numCtx" @change="setContext">
              <option v-for="size in CONTEXT_SIZES" :key="size" :value="size">Cerca de {{ contextWords(size) }} palavras</option>
            </select>
            <p class="mt-2 max-w-[32rem] text-[13px] leading-5 text-fg-3">
              {{ outside ? 'Mais memória custa mais em cada resposta.' : 'Mais memória pede mais placa de vídeo.' }} O que sai da memória continua
              resumido no dossiê, que vai junto em toda resposta.
            </p>
          </div>
        </section>

        <section class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Aparência</h2>
          </div>
          <div class="flex h-9 w-fit items-center rounded-lg border hairline bg-raised p-0.5" role="radiogroup" aria-label="Tema">
            <button
              v-for="option in THEMES"
              :key="option.value"
              type="button"
              role="radio"
              :aria-checked="theme === option.value"
              class="h-8 rounded-md px-4 text-[13px] transition-colors"
              :class="theme === option.value ? 'bg-card text-fg shadow-top' : 'text-fg-3 hover:text-fg-2'"
              @click="setTheme(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </section>

        <section class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Nomes</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">Como você se chama e como o assistente se chama.</p>
          </div>
          <div class="flex flex-col gap-4">
            <div>
              <label for="nome-ajustes" class="block text-[13px] text-fg-2">Seu nome</label>
              <input
                id="nome-ajustes"
                v-model="nameDraft"
                class="field mt-1.5 max-w-[320px]"
                maxlength="60"
                :placeholder="`Como ${assistantName} deve te chamar`"
                autocomplete="off"
                @blur="saveName"
                @keydown.enter.prevent="blur"
              />
            </div>
            <div>
              <label for="assistente-ajustes" class="block text-[13px] text-fg-2">Nome do assistente</label>
              <input
                id="assistente-ajustes"
                v-model="assistantDraft"
                class="field mt-1.5 max-w-[320px]"
                maxlength="40"
                placeholder="JARVIS"
                autocomplete="off"
                @blur="saveAssistantName"
                @keydown.enter.prevent="blur"
              />
              <p class="mt-1.5 text-[12px] leading-4 text-fg-3">Aparece na tela e é como ele se apresenta nas conversas. Vazio volta para JARVIS.</p>
            </div>
          </div>
        </section>

        <section class="grid gap-4 border-t hairline py-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Seus dados</h2>
            <p class="mt-1 text-[13px] leading-5 text-fg-3">Tudo fica na pasta data, neste computador.</p>
          </div>
          <div class="flex flex-col gap-6">
            <div class="flex flex-wrap items-center gap-4">
              <div class="min-w-[220px] flex-1">
                <p class="text-[14px]">Exportar conversas</p>
                <p class="mt-0.5 text-[13px] leading-5 text-fg-3">
                  Todas as conversas, com projetos, dossiês e documentos, num arquivo que outro JARVIS importa. Áudios vão só como texto.
                </p>
              </div>
              <a class="btn btn-secondary btn-sm" href="/api/export" download>
                <Download :size="16" :stroke-width="1.5" />
                Baixar
              </a>
            </div>
            <div class="flex flex-wrap items-center gap-4">
              <div class="min-w-[220px] flex-1">
                <p class="text-[14px]">Importar conversas</p>
                <p class="mt-0.5 text-[13px] leading-5 text-fg-3">
                  Junta as conversas de um arquivo exportado às que já estão aqui. Nada daqui é apagado.
                </p>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" :disabled="importing" @click="importInput?.click()">
                <LoaderCircle v-if="importing" :size="16" :stroke-width="1.5" class="animate-spin" />
                <Upload v-else :size="16" :stroke-width="1.5" />
                Escolher arquivo
              </button>
              <input ref="importInput" type="file" accept=".json,application/json" class="hidden" @change="importFile" />
            </div>
            <div class="flex flex-wrap items-center gap-4">
              <div class="min-w-[220px] flex-1">
                <p class="text-[14px]">Cópia de segurança</p>
                <p class="mt-0.5 text-[13px] leading-5 text-fg-3">Conversas, projetos, áudios, documentos e perfil, num arquivo só.</p>
              </div>
              <a class="btn btn-secondary btn-sm" href="/api/backup" download>
                <Download :size="16" :stroke-width="1.5" />
                Baixar
              </a>
            </div>
            <div class="flex flex-wrap items-center gap-4">
              <div class="min-w-[220px] flex-1">
                <p class="text-[14px]">Restaurar</p>
                <p class="mt-0.5 text-[13px] leading-5 text-fg-3">Troca tudo pelo conteúdo de uma cópia. Serve para levar tudo para outro computador.</p>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" :disabled="restoring" @click="fileInput?.click()">
                <LoaderCircle v-if="restoring" :size="16" :stroke-width="1.5" class="animate-spin" />
                <Upload v-else :size="16" :stroke-width="1.5" />
                Escolher arquivo
              </button>
              <input ref="fileInput" type="file" accept=".db" class="hidden" @change="restore" />
            </div>
            <div class="flex flex-wrap items-center gap-4">
              <div class="min-w-[220px] flex-1">
                <p class="text-[14px]">Dados de treino</p>
                <p class="mt-0.5 text-[13px] leading-5 text-fg-3">As respostas que você avaliou ou corrigiu, prontas para o ajuste fino.</p>
              </div>
              <a class="btn btn-secondary btn-sm" href="/api/dataset" download>
                <Download :size="16" :stroke-width="1.5" />
                Baixar
              </a>
            </div>
          </div>
        </section>

        <section class="grid gap-4 border-t hairline pt-10 md:grid-cols-[200px_1fr] md:gap-8">
          <div>
            <h2 class="text-[15px] font-medium">Sobre</h2>
          </div>
          <p class="max-w-[32rem] text-[13px] leading-5 text-fg-2">
            <template v-if="outside">
              As conversas ficam guardadas neste computador, na pasta data, e o que é preciso para responder vai para a {{ outside }}. A voz é toda daqui.
            </template>
            <template v-else>
              Tudo roda neste computador: o modelo no Ollama{{ store.status?.ollama.version ? ` ${store.status.ollama.version}` : '' }}, as conversas na
              pasta data. Nada do que você conversa é enviado para a internet.
            </template>
          </p>
        </section>
      </div>
    </div>
  </div>
</template>
