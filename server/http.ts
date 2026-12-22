// Utilitários HTTP: erros, JSON, validação de entrada, roteador e streams NDJSON.

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export async function readJson(req: Request, limit = 512 * 1024): Promise<Record<string, unknown>> {
  const declared = Number(req.headers.get('content-length') ?? '0')
  if (declared > limit) throw new HttpError(413, 'Conteúdo grande demais')
  const body = await req.text()
  if (body.length > limit) throw new HttpError(413, 'Conteúdo grande demais')
  if (!body) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new HttpError(400, 'JSON inválido')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError(400, 'JSON inválido')
  return parsed as Record<string, unknown>
}

export function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new HttpError(400, `Campo inválido: ${field}`)
  const trimmed = value.trim()
  if (!trimmed) throw new HttpError(400, `Campo vazio: ${field}`)
  if (trimmed.length > max) throw new HttpError(413, `Texto longo demais: ${field}`)
  return trimmed
}

export function optionalText(value: unknown, field: string, max: number): string {
  if (value === null || value === undefined) return ''
  if (typeof value !== 'string') throw new HttpError(400, `Campo inválido: ${field}`)
  const trimmed = value.trim()
  if (trimmed.length > max) throw new HttpError(413, `Texto longo demais: ${field}`)
  return trimmed
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T
  throw new HttpError(400, `Campo inválido: ${field}`)
}

export function integer(value: unknown, field: string): number {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  throw new HttpError(400, `Campo inválido: ${field}`)
}

export function boolean(value: unknown, field: string): boolean {
  if (typeof value === 'boolean') return value
  throw new HttpError(400, `Campo inválido: ${field}`)
}

export function errorMessage(error: unknown): string {
  if (error instanceof HttpError) return error.message
  if (error && typeof error === 'object' && 'userMessage' in error && typeof error.userMessage === 'string') {
    return error.userMessage
  }
  return 'Algo deu errado. Tente de novo.'
}

type Params = Record<string, string>
export type Handler = (req: Request, params: Params, url: URL) => Response | Promise<Response>

interface Route {
  method: string
  pattern: RegExp
  keys: string[]
  handler: Handler
}

const ID = /^[0-9a-f-]{36}$/i

export class Router {
  private routes: Route[] = []

  add(method: string, path: string, handler: Handler): this {
    const keys: string[] = []
    const source = path.replace(/:(\w+)/g, (_, key: string) => {
      keys.push(key)
      return '([^/]+)'
    })
    this.routes.push({ method, pattern: new RegExp(`^${source}$`), keys, handler })
    return this
  }

  get(path: string, handler: Handler) {
    return this.add('GET', path, handler)
  }
  post(path: string, handler: Handler) {
    return this.add('POST', path, handler)
  }
  patch(path: string, handler: Handler) {
    return this.add('PATCH', path, handler)
  }
  delete(path: string, handler: Handler) {
    return this.add('DELETE', path, handler)
  }

  match(method: string, pathname: string): { handler: Handler; params: Params } | 'method' | null {
    let pathMatched = false
    for (const route of this.routes) {
      const found = route.pattern.exec(pathname)
      if (!found) continue
      pathMatched = true
      if (route.method !== method) continue
      const params: Params = {}
      route.keys.forEach((key, i) => {
        params[key] = decodeURIComponent(found[i + 1] ?? '')
      })
      // Todo :id é um UUID; qualquer outra coisa nem chega ao banco.
      if (params.id !== undefined && !ID.test(params.id)) return null
      return { handler: route.handler, params }
    }
    return pathMatched ? 'method' : null
  }
}

/**
 * Transforma um gerador de eventos numa resposta NDJSON. Manda um "ping" a cada
 * 5 s para a conexão não fechar enquanto o modelo ainda lê o contexto.
 */
export function ndjson<T>(events: AsyncIterable<T>, onCancel?: () => void): Response {
  const encoder = new TextEncoder()
  let closed = false
  let timer: ReturnType<typeof setInterval> | undefined
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
        } catch {
          closed = true
        }
      }
      timer = setInterval(() => send({ type: 'ping' }), 5000)
      try {
        for await (const event of events) send(event)
      } catch (error) {
        send({ type: 'error', message: errorMessage(error) })
      } finally {
        clearInterval(timer)
        if (!closed) {
          closed = true
          try {
            controller.close()
          } catch {
            // a conexão já foi fechada pelo navegador
          }
        }
      }
    },
    cancel() {
      closed = true
      clearInterval(timer)
      onCancel?.()
    },
  })
  return new Response(stream, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' },
  })
}
