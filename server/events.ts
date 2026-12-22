import type { ServerEvent } from '../shared/types'

/** Canal de eventos do servidor para a interface (Server-Sent Events). */
export class EventBus {
  private clients = new Set<ReadableStreamDefaultController<Uint8Array>>()
  private encoder = new TextEncoder()
  private timer: ReturnType<typeof setInterval>

  constructor() {
    this.timer = setInterval(() => this.broadcast(': ping\n\n'), 20_000)
  }

  emit(event: ServerEvent) {
    this.broadcast(`data: ${JSON.stringify(event)}\n\n`)
  }

  response(): Response {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined
    const stream = new ReadableStream<Uint8Array>({
      start: (c) => {
        controller = c
        this.clients.add(c)
        c.enqueue(this.encoder.encode(': ok\n\n'))
      },
      cancel: () => {
        if (controller) this.clients.delete(controller)
      },
    })
    return new Response(stream, {
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' },
    })
  }

  close() {
    clearInterval(this.timer)
    for (const client of this.clients) {
      try {
        client.close()
      } catch {
        // já fechado
      }
    }
    this.clients.clear()
  }

  private broadcast(chunk: string) {
    const data = this.encoder.encode(chunk)
    for (const client of this.clients) {
      try {
        client.enqueue(data)
      } catch {
        this.clients.delete(client)
      }
    }
  }
}
