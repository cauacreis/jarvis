// O sim da pessoa. O que não tem volta fica parado aqui até ela responder, em qualquer
// janela aberta, no cartão da bandeja, por voz ou com um gesto. Sem resposta, vale não.

import type { ConfirmRequest } from '../../shared/types'
import type { EventBus } from '../events'

const WAIT_MS = 2 * 60_000

export type AskFor = Omit<ConfirmRequest, 'id'>

export class Confirmations {
  private readonly pending = new Map<string, { request: ConfirmRequest; settle: (yes: boolean) => void }>()
  private readonly listeners = new Set<(request: ConfirmRequest, open: boolean) => void>()

  constructor(
    private readonly events: EventBus,
    private readonly waitMs = WAIT_MS,
  ) {}

  /** Alguma pergunta está na tela agora? */
  get waiting() {
    return this.pending.size > 0
  }

  list(): ConfirmRequest[] {
    return [...this.pending.values()].map((p) => p.request)
  }

  /** Avisa quem não está numa página: o cartão da bandeja e a ligação. */
  onChange(listener: (request: ConfirmRequest, open: boolean) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  ask(about: AskFor, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    const request: ConfirmRequest = { ...about, id: crypto.randomUUID() }
    return new Promise((resolve) => {
      const settle = (yes: boolean) => {
        if (!this.pending.delete(request.id)) return
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        this.events.emit({ type: 'confirm-done', id: request.id })
        for (const listener of this.listeners) listener(request, false)
        resolve(yes)
      }
      const cancel = () => settle(false)
      const timer = setTimeout(cancel, this.waitMs)
      signal.addEventListener('abort', cancel)
      this.pending.set(request.id, { request, settle })
      this.events.emit({ type: 'confirm', request })
      for (const listener of this.listeners) listener(request, true)
    })
  }

  /** Devolve se a resposta valeu: a pergunta pode ter vencido, ou exigir um clique. */
  answer(id: string, yes: boolean, by: 'clique' | 'voz' | 'gesto'): boolean {
    const entry = this.pending.get(id)
    if (!entry || (yes && by !== 'clique' && entry.request.click)) return false
    entry.settle(yes)
    return true
  }

  close() {
    for (const { settle } of this.pending.values()) settle(false)
  }
}
