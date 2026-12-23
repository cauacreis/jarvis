export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

const OFFLINE = 'O app não está respondendo. Ele foi fechado?'

async function failure(res: Response): Promise<ApiError> {
  const data = (await res.json().catch(() => null)) as { error?: unknown } | null
  const message = typeof data?.error === 'string' ? data.error : `Algo deu errado (erro ${res.status}).`
  return new ApiError(message, res.status)
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    // Toda rota que muda dados exige JSON, mesmo sem corpo.
    const sendsBody = method !== 'GET' && method !== 'DELETE'
    res = await fetch(path, {
      method,
      headers: sendsBody ? { 'content-type': 'application/json' } : undefined,
      body: sendsBody ? JSON.stringify(body ?? {}) : undefined,
    })
  } catch {
    throw new ApiError(OFFLINE, 0)
  }
  if (!res.ok) throw await failure(res)
  return (await res.json()) as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
  /** Manda um texto que já é JSON, como um arquivo escolhido, sem ler e escrever de novo. */
  async postRaw<T>(path: string, rawJson: string): Promise<T> {
    let res: Response
    try {
      res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: rawJson })
    } catch {
      throw new ApiError(OFFLINE, 0)
    }
    if (!res.ok) throw await failure(res)
    return (await res.json()) as T
  },
  async upload<T>(path: string, file: Blob): Promise<T> {
    let res: Response
    try {
      res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file })
    } catch {
      throw new ApiError(OFFLINE, 0)
    }
    if (!res.ok) throw await failure(res)
    return (await res.json()) as T
  },
}

/** Lê uma resposta em NDJSON (uma linha JSON por evento) enquanto ela chega. */
export function streamNdjson<T>(path: string, body: unknown, signal?: AbortSignal): AsyncGenerator<T> {
  return streamPost<T>(path, 'application/json', JSON.stringify(body ?? {}), signal)
}

/** O mesmo, mandando um arquivo em vez de JSON. */
export function streamUpload<T>(path: string, file: Blob, signal?: AbortSignal): AsyncGenerator<T> {
  return streamPost<T>(path, 'application/octet-stream', file, signal)
}

async function* streamPost<T>(path: string, type: string, body: BodyInit, signal?: AbortSignal): AsyncGenerator<T> {
  let res: Response
  try {
    res = await fetch(path, { method: 'POST', headers: { 'content-type': type }, body, signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(OFFLINE, 0)
  }
  if (!res.ok) throw await failure(res)
  if (!res.body) throw new ApiError('Resposta vazia.', res.status)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line) yield JSON.parse(line) as T
        newline = buffer.indexOf('\n')
      }
    }
    const rest = (buffer + decoder.decode()).trim()
    if (rest) yield JSON.parse(rest) as T
  } finally {
    reader.releaseLock()
  }
}
