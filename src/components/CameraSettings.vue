<script setup lang="ts">
import { computed } from 'vue'
import { Download } from 'lucide-vue-next'
import { useDownload } from '@/download'
import { assistantName, loadStatus, saveSettings, store } from '@/store'
import { toast, toastError } from '@/ui'
import DownloadBar from './DownloadBar.vue'
import ToggleSwitch from './ToggleSwitch.vue'

const eyes = computed(() => store.status?.eyes ?? null)
const outside = computed(() => (eyes.value?.startsWith('@') ? store.status?.outside : null))
const lent = computed(() => eyes.value !== null && eyes.value !== store.status?.settings.model)

const offered = computed(() => store.status?.eyesToGet ?? null)
const { progress, percent, transferred, start, cancel } = useDownload()

async function download() {
  if (!offered.value) return
  try {
    if (!(await start(offered.value))) return
    await loadStatus()
    toast('Pronto: já dá para mostrar as coisas na câmera')
  } catch (error) {
    toastError(error)
  }
}

async function useCamera(camera: boolean) {
  try {
    await saveSettings({ camera })
  } catch (error) {
    toastError(error)
  }
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <div>
      <p class="text-[14px]">Quem vê as fotos</p>
      <template v-if="eyes">
        <p class="mt-1 break-all font-mono text-[13px] text-fg-2">{{ eyes.replace(/^@[^/]+\//, '') }}</p>
        <p v-if="outside" class="mt-1 text-[13px] leading-5 text-accent-ink">As fotos que você mostrar vão para a {{ outside }}.</p>
        <p v-else class="mt-1 text-[13px] leading-5 text-fg-3">
          {{ lent ? 'O modelo da conversa só lê texto, então este responde quando há uma foto. ' : '' }}As fotos ficam neste computador.
        </p>
      </template>
      <template v-else>
        <p class="mt-0.5 text-[13px] leading-5 text-fg-2">Nenhum modelo instalado aqui enxerga. Baixe um uma vez, e depois tudo roda neste computador, sem internet.</p>
        <DownloadBar v-if="progress" class="mt-4" :status="progress.status" :percent="percent" :transferred="transferred" @cancel="cancel" />
        <button v-else-if="offered" type="button" class="btn btn-secondary btn-sm mt-3" @click="download">
          <Download :size="16" :stroke-width="1.5" />
          Baixar o {{ offered }}
        </button>
      </template>
    </div>

    <div class="flex items-start gap-4">
      <div class="min-w-0 flex-1">
        <p class="text-[14px]">Abrir a câmera quando eu pedir</p>
        <p class="mt-0.5 text-[13px] leading-5 text-fg-3">
          Diga "olha isso aqui" pelo atalho, pelo nome ou na conversa. {{ assistantName }} abre a câmera, tira uma foto e fecha. Se a ideia de olhar
          for dele, pergunta antes.
        </p>
      </div>
      <ToggleSwitch :on="store.status?.settings.camera ?? false" label="Abrir a câmera quando eu pedir" :disabled="!eyes" @change="useCamera" />
    </div>
  </div>
</template>
