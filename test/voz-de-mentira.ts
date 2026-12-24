import type { VoiceEvent } from '../server/voz/servico'

// O serviço de voz dos testes: não ouve nem fala, só anota o que foi pedido. Quem escreve o
// teste diz o que a pessoa falou, com emit().

export class StubVoice {
  sent: Record<string, unknown>[] = []
  /** Quantos pedaços do microfone chegaram. */
  heard = 0
  /** Cada vez que o serviço foi ligado, e se foi com a voz que fala. */
  started: boolean[] = []
  installed = true
  /** Para o teste segurar a carga da voz que fala. */
  speech: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<(event: VoiceEvent) => void>()
  acquire() {}
  release() {}
  missing(): string[] {
    return this.installed ? [] : ['voz']
  }
  info() {
    return { state: 'pronto' as const, ready: null, error: null }
  }
  async start({ speak = true }: { speak?: boolean } = {}) {
    this.started.push(speak)
    if (speak) await this.speech
    return { ev: 'pronto', vozes: [], segundosCarga: 0 } as const
  }
  stop() {}
  keepListening(on: boolean) {
    this.kept = on
  }
  kept = false
  subscribe(listener: (event: VoiceEvent) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  send(command: Record<string, unknown>) {
    this.sent.push(command)
    // Sintetiza na hora, em dois pedaços, como a voz de verdade.
    if (command.cmd !== 'falar') return
    const id = command.id as number
    queueMicrotask(() => {
      this.emit({ ev: 'audio', id, pcm: new Uint8Array(2400) })
      this.emit({ ev: 'audio', id, pcm: new Uint8Array(2400) })
      this.emit({ ev: 'voz_fim', id, segundos: 0.1, gasto: 0 })
    })
  }
  sendAudio() {
    this.heard++
  }
  emit(event: VoiceEvent) {
    for (const listener of this.listeners) listener(event)
  }
  /** A pessoa disse isto. */
  say(texto: string) {
    this.emit({ ev: 'final', texto, segundosFala: 1, segundosTranscricao: 0.2 })
  }
  spoken() {
    return this.sent.filter((c) => c.cmd === 'falar')
  }
}

export async function waitFor(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('tempo esgotado esperando a condição')
    await Bun.sleep(10)
  }
}
