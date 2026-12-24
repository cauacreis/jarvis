<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Check, LoaderCircle } from 'lucide-vue-next'
import type { TuneResult } from '@shared/types'
import ModelSetup from '@/components/ModelSetup.vue'
import { assistantName, createSession, loadStatus, saveSettings, store } from '@/store'
import { contextWords, toastError } from '@/ui'

const router = useRouter()
const checking = ref(false)
const changing = ref(false)
const saving = ref(false)
const finished = ref(false)
const name = ref(store.status?.settings.userName ?? '')
const assistant = ref(store.status?.settings.assistantName ?? 'JARVIS')

const ollamaUp = computed(() => store.status?.ollama.up ?? false)
const tuned = computed<TuneResult | null>(() => {
  const settings = store.status?.settings
  return settings?.model && store.status?.modelInstalled ? (settings.tuned ?? null) : null
})
const current = computed(() => (!ollamaUp.value ? 1 : !tuned.value || changing.value ? 2 : 3))

function placement(result: TuneResult) {
  if (result.onGpu === 'total') return 'cabe todo na placa de vídeo'
  if (result.onGpu === 'parcial') return 'parte na placa, parte na memória'
  return 'roda no processador'
}

async function check() {
  checking.value = true
  try {
    await loadStatus()
  } catch (error) {
    toastError(error)
  } finally {
    checking.value = false
  }
}

function onReady() {
  changing.value = false
}

async function finish() {
  saving.value = true
  try {
    await saveSettings({ userName: name.value.trim(), assistantName: assistant.value.trim(), setupDone: true })
    finished.value = true
  } catch (error) {
    toastError(error)
  } finally {
    saving.value = false
  }
}

async function startIntro() {
  try {
    const detail = await createSession('apresentacao')
    void router.push(`/s/${detail.session.id}`)
  } catch (error) {
    toastError(error)
  }
}

function stepClass(step: number) {
  if (step < current.value || (step === 3 && finished.value)) return 'text-good'
  return step === current.value ? 'text-fg' : 'text-fg-3'
}
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="entra mx-auto max-w-[40rem] px-6 py-16">
      <p class="text-[15px] font-medium">{{ assistantName }}</p>
      <h1 class="mt-10 text-[28px] leading-9">Preparar {{ assistantName }} neste computador</h1>
      <p class="mt-3 text-[15px] leading-6 text-fg-2">
        Três passos. O modelo roda aqui, as conversas ficam aqui, e nada do que você escreve vai para a internet.
      </p>

      <ol class="mt-10">
        <li class="border-t hairline py-6">
          <div class="flex items-center gap-4">
            <span class="flex size-6 shrink-0 items-center justify-center rounded-md border hairline font-mono text-[12px]" :class="stepClass(1)">
              <Check v-if="ollamaUp" :size="16" :stroke-width="1.5" />
              <template v-else>1</template>
            </span>
            <h2 class="text-[15px] font-medium">Ollama</h2>
            <span v-if="ollamaUp" class="truncate text-[13px] text-fg-3">
              Rodando{{ store.status?.ollama.version ? `, versão ${store.status.ollama.version}` : '' }}
            </span>
          </div>
          <div v-if="!ollamaUp" class="mt-4 pl-10">
            <p class="text-[14px] leading-[22px] text-fg-2">
              O Ollama é o programa que roda o modelo no seu computador. Abra o Ollama; se ainda não tem, instale pelo
              site ollama.com e volte aqui.
            </p>
            <button type="button" class="btn btn-secondary btn-sm mt-4" :disabled="checking" @click="check">
              <LoaderCircle v-if="checking" :size="16" :stroke-width="1.5" class="animate-spin" />
              Verificar de novo
            </button>
          </div>
        </li>

        <li class="border-t hairline py-6">
          <div class="flex items-center gap-4">
            <span class="flex size-6 shrink-0 items-center justify-center rounded-md border hairline font-mono text-[12px]" :class="stepClass(2)">
              <Check v-if="current > 2" :size="16" :stroke-width="1.5" />
              <template v-else>2</template>
            </span>
            <h2 class="text-[15px] font-medium" :class="current < 2 ? 'text-fg-3' : ''">Modelo</h2>
            <span v-if="current > 2 && tuned" class="min-w-0 truncate text-[13px] text-fg-3">
              {{ tuned.model }}, {{ placement(tuned) }}
            </span>
            <button v-if="current > 2 && !finished" type="button" class="btn btn-quiet btn-xs ml-auto" @click="changing = true">Trocar</button>
          </div>
          <div v-if="current === 2" class="mt-4 pl-10">
            <p class="mb-4 text-[14px] leading-[22px] text-fg-2">
              {{ assistantName }} escolhe o modelo pelas peças deste computador. O teste de velocidade mostra quanto cada
              modelo instalado demora para responder aqui, e o melhor que responde num ritmo bom fica recomendado.
            </p>
            <ModelSetup @ready="onReady" />
          </div>
          <p v-else-if="current > 2 && tuned" class="mt-2 pl-10 text-[13px] text-fg-3">
            Memória da conversa: cerca de {{ contextWords(tuned.numCtx) }} palavras.
          </p>
        </li>

        <li class="border-t hairline py-6">
          <div class="flex items-center gap-4">
            <span class="flex size-6 shrink-0 items-center justify-center rounded-md border hairline font-mono text-[12px]" :class="stepClass(3)">
              <Check v-if="finished" :size="16" :stroke-width="1.5" />
              <template v-else>3</template>
            </span>
            <h2 class="text-[15px] font-medium" :class="current < 3 ? 'text-fg-3' : ''">Nomes</h2>
          </div>
          <form v-if="current === 3 && !finished" class="mt-4 flex flex-col gap-4 pl-10" @submit.prevent="finish">
            <div>
              <label for="nome-inicio" class="block text-[13px] text-fg-2">Seu nome</label>
              <input
                id="nome-inicio"
                v-model="name"
                class="field mt-1.5 max-w-[280px]"
                placeholder="Como o assistente deve te chamar"
                maxlength="60"
                autocomplete="off"
              />
            </div>
            <div>
              <label for="assistente-inicio" class="block text-[13px] text-fg-2">Nome do assistente</label>
              <input
                id="assistente-inicio"
                v-model="assistant"
                class="field mt-1.5 max-w-[280px]"
                placeholder="JARVIS"
                maxlength="40"
                autocomplete="off"
              />
              <p class="mt-1.5 text-[12px] leading-4 text-fg-3">Dá para trocar depois em Ajustes.</p>
            </div>
            <div>
              <button type="submit" class="btn btn-primary" :disabled="saving">Concluir</button>
            </div>
          </form>
        </li>
      </ol>

      <section v-if="finished" class="entra mt-2 rounded-2xl border hairline bg-card p-6">
        <p class="text-[16px] font-medium">Pronto</p>
        <p class="mt-2 text-[14px] leading-[22px] text-fg-2">
          Antes da primeira ideia, vale uma conversa curta de apresentação: {{ assistantName }} pergunta como você decide, como
          lida com risco e como prefere ser contrariado, e usa isso em todas as conversas.
        </p>
        <div class="mt-5 flex flex-wrap gap-2">
          <button type="button" class="btn btn-primary" @click="startIntro">Fazer a apresentação</button>
          <button type="button" class="btn btn-quiet" @click="router.push('/')">Ir direto para uma ideia</button>
        </div>
      </section>
    </div>
  </div>
</template>
