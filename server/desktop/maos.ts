// As mãos: um filho do servidor (JARVIS.exe --maos) que faz no Windows o que o servidor
// manda, uma linha de JSON por ação. Nasce no primeiro pedido e vai embora depois de um
// tempo parado. O que pode ou não ser feito se decide antes de chegar aqui.

import type { Subprocess } from 'bun'
import { existsSync } from 'node:fs'
import { readNdjson } from '../llm/ndjson'

/** Não deu para fazer, e a mensagem já diz à pessoa por quê. */
export class Refusal extends Error {}

export interface Hands {
  /** Neste computador dá para agir? */
  readonly ready: boolean
  ask<T = unknown>(action: string, data?: Record<string, unknown>): Promise<T>
  stop(): void
}

interface Waiting {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}
interface Answer {
  id: number
  ok: boolean
  dados?: unknown
  erro?: string
}

const ANSWER_MS = 45_000
const IDLE_MS = 5 * 60_000

export class WindowsHands implements Hands {
  private child: Subprocess<'pipe', 'pipe', 'ignore'> | null = null
  private readonly waiting = new Map<number, Waiting>()
  private nextId = 1
  private idle: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly exe: string,
    private readonly log: (message: string, error?: unknown) => void,
  ) {}

  get ready() {
    return process.platform === 'win32' && existsSync(this.exe)
  }

  async ask<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
    if (!this.ready) throw new Refusal('Ainda não consigo agir neste computador. Abra o JARVIS.cmd de novo para completar a instalação.')
    clearTimeout(this.idle)
    const child = (this.child ??= this.start())
    const id = this.nextId++
    try {
      return await new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          // Uma ação presa seguraria todas as seguintes: melhor recomeçar.
          this.drop(child, 'O Windows demorou demais para responder.')
        }, ANSWER_MS)
        this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
        child.stdin.write(`${JSON.stringify({ ...data, id, acao: action })}\n`)
        void child.stdin.flush()
      })
    } finally {
      clearTimeout(this.waiting.get(id)?.timer)
      this.waiting.delete(id)
      if (!this.waiting.size) this.idle = setTimeout(() => this.stop(), IDLE_MS)
    }
  }

  stop() {
    clearTimeout(this.idle)
    if (this.child) this.drop(this.child, 'O JARVIS está fechando.')
  }

  private start(): Subprocess<'pipe', 'pipe', 'ignore'> {
    const child = Bun.spawn([this.exe, '--maos'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', windowsHide: true })
    void this.listen(child)
    return child
  }

  private async listen(child: Subprocess<'pipe', 'pipe', 'ignore'>) {
    try {
      for await (const answer of readNdjson<Answer>(child.stdout)) {
        const waiting = this.waiting.get(answer.id)
        if (!waiting) continue
        if (answer.ok) waiting.resolve(answer.dados)
        else waiting.reject(new Refusal(answer.erro || 'O Windows não deixou.'))
      }
    } catch (error) {
      this.log('falha ao ler as mãos', error)
    }
    this.drop(child, 'Perdi o contato com o Windows no meio da ação. Tente de novo.')
  }

  private drop(child: Subprocess<'pipe', 'pipe', 'ignore'>, reason: string) {
    if (this.child !== child) return
    this.child = null
    child.kill()
    for (const { reject, timer } of this.waiting.values()) {
      clearTimeout(timer)
      reject(new Refusal(reason))
    }
    this.waiting.clear()
  }
}
