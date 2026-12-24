import { isAbortError, ModelError, type ChatChunk, type ChatMessage, type ChatModel, type ChatRequest, type ModelDetails, type ToolCall } from './modelo'
import { readNdjson } from './ndjson'

/** "1.7B" vira 1.7, e "270M", 0.27. */
function parseBillions(size: string | undefined): number | null {
  const parts = /^([\d.]+)\s*([MB])$/i.exec(size?.trim() ?? '')
  const value = Number(parts?.[1])
  if (!parts || !value) return null
  return parts[2]?.toUpperCase() === 'M' ? value / 1000 : value
}

export interface TagModel {
  name: string
  size: number
  family: string | null
  parameterSize: string | null
  quantization: string | null
}

export interface RunningModel {
  name: string
  size: number
  sizeVram: number
  contextLength: number | null
}

export interface PullProgress {
  status: string
  total: number | null
  completed: number | null
}

interface ChatLine {
  message?: { content?: string; thinking?: string; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] }
  done?: boolean
  done_reason?: string
  prompt_eval_count?: number
  eval_count?: number
  prompt_eval_duration?: number
  eval_duration?: number
  load_duration?: number
  error?: string
}

function errorText(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown }
    return typeof parsed.error === 'string' ? parsed.error : ''
  } catch {
    return body.slice(0, 300)
  }
}

function friendly(status: number, raw: string): string {
  if (status === 404 && /not found/i.test(raw)) return 'O modelo escolhido não está instalado. Escolha outro em Ajustes.'
  if (/does not support thinking/i.test(raw)) return 'Esse modelo não tem o modo Profundo. Use o modo Rápido.'
  if (/out of memory|cudaMalloc|insufficient memory/i.test(raw)) {
    return 'Faltou memória para o modelo. Diminua o tamanho da memória de conversa em Ajustes.'
  }
  return raw ? `O Ollama recusou o pedido: ${raw}` : `O Ollama respondeu com erro ${status}.`
}

/** As mensagens como o Ollama as quer: as ações pedidas e o resultado de cada uma. */
function toOllama(m: ChatMessage) {
  return {
    role: m.role,
    content: m.content,
    ...(m.images?.length ? { images: m.images } : {}),
    ...(m.toolCalls ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.args } })) } : {}),
    ...(m.role === 'tool' ? { tool_name: m.toolName } : {}),
  }
}

let calls = 0

export class Ollama implements ChatModel {
  private detailsCache = new Map<string, ModelDetails>()

  constructor(readonly baseUrl: string) {}

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    let res: Response
    try {
      res = await fetch(this.baseUrl + path, init)
    } catch (error) {
      if (isAbortError(error)) throw error
      throw new ModelError('Não consegui falar com o Ollama. Confira se ele está aberto.', null, true)
    }
    if (!res.ok) {
      const raw = errorText(await res.text().catch(() => ''))
      throw new ModelError(friendly(res.status, raw), res.status)
    }
    return res
  }

  private post(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    return this.call(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
  }

  async version(): Promise<string | null> {
    try {
      const res = await this.call('/api/version', { signal: AbortSignal.timeout(3000) })
      const body = (await res.json()) as { version?: string }
      return body.version ?? null
    } catch {
      return null
    }
  }

  async tags(): Promise<TagModel[]> {
    const res = await this.call('/api/tags', { signal: AbortSignal.timeout(10_000) })
    const body = (await res.json()) as {
      models?: {
        name: string
        size: number
        details?: { family?: string; parameter_size?: string; quantization_level?: string }
      }[]
    }
    return (body.models ?? []).map((m) => ({
      name: m.name,
      size: m.size,
      family: m.details?.family ?? null,
      parameterSize: m.details?.parameter_size ?? null,
      quantization: m.details?.quantization_level ?? null,
    }))
  }

  async show(model: string): Promise<ModelDetails> {
    const cached = this.detailsCache.get(model)
    if (cached) return cached
    const res = await this.post('/api/show', { model })
    const body = (await res.json()) as {
      capabilities?: string[]
      thinking?: { values?: (boolean | string)[] }
      model_info?: Record<string, unknown>
      details?: { family?: string; parameter_size?: string }
    }
    const info = body.model_info ?? {}
    const arch = typeof info['general.architecture'] === 'string' ? (info['general.architecture'] as string) : null
    const context = arch ? info[`${arch}.context_length`] : null
    const experts = arch ? info[`${arch}.expert_count`] : null
    const details: ModelDetails = {
      capabilities: body.capabilities ?? [],
      thinkingValues: Array.isArray(body.thinking?.values) ? body.thinking.values : null,
      contextLength: typeof context === 'number' ? context : null,
      family: body.details?.family ?? arch,
      experts: typeof experts === 'number' && experts > 1 ? experts : null,
      billions: parseBillions(body.details?.parameter_size),
    }
    this.detailsCache.set(model, details)
    return details
  }

  async ps(): Promise<RunningModel[]> {
    const res = await this.call('/api/ps', { signal: AbortSignal.timeout(10_000) })
    const body = (await res.json()) as {
      models?: { name: string; size: number; size_vram: number; context_length?: number }[]
    }
    return (body.models ?? []).map((m) => ({
      name: m.name,
      size: m.size,
      sizeVram: m.size_vram,
      contextLength: m.context_length ?? null,
    }))
  }

  async *pull(model: string, signal?: AbortSignal): AsyncGenerator<PullProgress> {
    const res = await this.post('/api/pull', { model, stream: true }, signal)
    if (!res.body) throw new ModelError('O Ollama não mandou o progresso do download.')
    for await (const line of readNdjson<{ status?: string; total?: number; completed?: number; error?: string }>(
      res.body,
    )) {
      if (line.error) throw new ModelError(`O download falhou: ${line.error}`)
      yield { status: line.status ?? '', total: line.total ?? null, completed: line.completed ?? null }
    }
    this.detailsCache.delete(model)
  }

  async *chat(request: ChatRequest): AsyncGenerator<ChatChunk> {
    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages.map(toOllama),
      stream: true,
      options: request.options,
      keep_alive: request.keepAlive,
    }
    if (request.think !== undefined) body.think = request.think
    if (request.format !== undefined) body.format = request.format
    if (request.tools?.length) body.tools = request.tools.map((t) => ({ type: 'function', function: t }))
    const res = await this.post('/api/chat', body, request.signal)
    if (!res.body) throw new ModelError('O Ollama não mandou resposta.')
    for await (const line of readNdjson<ChatLine>(res.body)) {
      if (line.error) throw new ModelError(friendly(500, line.error))
      const toolCalls = (line.message?.tool_calls ?? []).map((c): ToolCall => ({
        id: c.id ?? `acao-${++calls}`,
        name: c.function?.name ?? '',
        args: (c.function?.arguments && typeof c.function.arguments === 'object' ? c.function.arguments : {}) as Record<string, unknown>,
      }))
      yield {
        ...(toolCalls.length ? { toolCalls } : {}),
        thinking: line.message?.thinking ?? '',
        content: line.message?.content ?? '',
        done: line.done === true,
        doneReason: line.done_reason ?? null,
        promptEvalCount: line.prompt_eval_count ?? null,
        evalCount: line.eval_count ?? null,
        promptEvalDuration: line.prompt_eval_duration ?? null,
        evalDuration: line.eval_duration ?? null,
        loadDuration: line.load_duration ?? null,
      }
    }
  }

  /** Carrega o modelo com um tamanho de contexto, sem gerar nada. */
  async load(model: string, numCtx: number, keepAlive: string): Promise<void> {
    const res = await this.post('/api/generate', { model, keep_alive: keepAlive, options: { num_ctx: numCtx } })
    await res.text()
  }

  async unload(model: string): Promise<void> {
    try {
      const res = await this.post('/api/generate', { model, keep_alive: 0 })
      await res.text()
    } catch {
      // nada carregado
    }
  }
}
