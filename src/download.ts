import { computed, onBeforeUnmount, ref } from 'vue'
import type { PullEvent } from '@shared/types'
import { streamNdjson } from './api'
import { gigabytes } from './ui'

const GB = 1024 ** 3

function describe(status: string) {
  if (status.startsWith('pulling manifest')) return 'Lendo a lista de arquivos'
  if (status.startsWith('pulling')) return 'Baixando'
  if (status.startsWith('verifying')) return 'Conferindo o download'
  if (status.startsWith('writing')) return 'Finalizando'
  if (status === 'success') return 'Pronto'
  return status
}

/** Baixa um modelo e conta o andamento. Sair da tela para o download; o Ollama continua dali na próxima vez. */
export function useDownload() {
  const progress = ref<{ status: string; completed: number; total: number } | null>(null)
  let ctrl: AbortController | null = null

  const percent = computed(() => {
    const p = progress.value
    return p?.total ? Math.min(100, Math.round((p.completed / p.total) * 100)) : null
  })
  const transferred = computed(() => {
    const p = progress.value
    return p?.total ? `${gigabytes(p.completed / GB)} de ${gigabytes(p.total / GB)}` : ''
  })

  /** Devolve false se a pessoa cancelou. */
  async function start(model: string): Promise<boolean> {
    const current = new AbortController()
    ctrl = current
    progress.value = { status: 'Começando', completed: 0, total: 0 }
    try {
      for await (const event of streamNdjson<PullEvent>('/api/setup/pull', { model }, current.signal)) {
        if (event.type === 'error') throw new Error(event.message)
        if (event.type !== 'progress' || !progress.value) continue
        progress.value.status = describe(event.status)
        // As camadas pequenas passam rápido; o progresso mostra a grande.
        if (event.total && event.total > 50_000_000) Object.assign(progress.value, { total: event.total, completed: event.completed ?? 0 })
      }
      return true
    } catch (error) {
      if (current.signal.aborted) return false
      throw error
    } finally {
      progress.value = null
      ctrl = null
    }
  }

  const cancel = () => ctrl?.abort()
  onBeforeUnmount(cancel)
  return { progress, percent, transferred, start, cancel }
}
