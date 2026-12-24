<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { CircleAlert } from 'lucide-vue-next'
import { assistantName, loadStatus, store } from '@/store'

const checking = ref(false)

const problem = computed(() => {
  const status = store.status
  if (!status) return { text: 'Não consegui ler o estado do app.', settings: false }
  if (status.outside) {
    if (status.modelInstalled) return null
    return { text: `A ${status.outside} não está mais conectada. Conecte de novo ou volte para o modelo deste computador.`, settings: true }
  }
  if (!status.ollama.up) return { text: `O Ollama está fechado. Abra o Ollama para ${assistantName.value} responder.`, settings: false }
  if (status.settings.setupDone && status.settings.model && !status.modelInstalled) {
    return { text: `O modelo ${status.settings.model} não está instalado neste computador.`, settings: true }
  }
  return null
})

async function check() {
  if (checking.value) return
  checking.value = true
  try {
    await loadStatus()
  } catch {
    // continua mostrando o aviso
  } finally {
    checking.value = false
  }
}

let timer: ReturnType<typeof setInterval> | null = null
function onFocus() {
  void check()
}
onMounted(() => {
  timer = setInterval(() => {
    if (problem.value) void check()
  }, 10_000)
  window.addEventListener('focus', onFocus)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
  window.removeEventListener('focus', onFocus)
})
</script>

<template>
  <div
    v-if="problem"
    class="flex shrink-0 items-center gap-3 border-b hairline bg-card px-4 py-2.5 text-[13px] lg:px-6"
    role="status"
  >
    <CircleAlert :size="16" :stroke-width="1.5" class="shrink-0 text-accent-ink" />
    <p class="min-w-0 flex-1 text-fg-2">{{ problem.text }}</p>
    <RouterLink v-if="problem.settings" to="/ajustes" class="btn btn-secondary btn-xs">Abrir Ajustes</RouterLink>
    <button v-else type="button" class="btn btn-secondary btn-xs" :disabled="checking" @click="check">
      Verificar de novo
    </button>
  </div>
</template>
