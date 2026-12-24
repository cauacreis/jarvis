// As IAs de fora que a pessoa conecta com a própria chave. Quase todas falam o formato da
// OpenAI, cada uma com suas manias; a Anthropic tem o formato dela. Nenhum modelo está
// escrito aqui: a lista vem da conta da pessoa. Se uma IA recusa um parâmetro, o JARVIS
// anota e tenta sem ele, em vez de guardar regras por modelo que envelhecem.

import { isOutside, type OutsideModel, type OutsideProvider, type ProviderId } from '../../shared/types'
import { HttpError } from '../http'
import type { KeyStore } from './chaves'
import {
  isAbortError,
  ModelError,
  type ChatChunk,
  type ChatMessage,
  type ChatModel,
  type ChatRequest,
  type ModelDetails,
  type ToolCall,
} from './modelo'

interface Provider {
  id: ProviderId
  name: string
  style: 'openai' | 'anthropic'
  baseUrl: string
  /** Onde a pessoa cria a chave. */
  keyUrl: string
  /** Onde conferir a chave quando a lista de modelos é pública. */
  checkPath?: string
  /** O nome do limite de resposta, quando não é o da OpenAI. */
  limitField?: 'max_tokens'
}

const PROVIDERS: Provider[] = [
  { id: 'openai', name: 'OpenAI (ChatGPT)', style: 'openai', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'anthropic', name: 'Anthropic (Claude)', style: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', keyUrl: 'https://platform.claude.com/settings/keys' },
  { id: 'google', name: 'Google (Gemini)', style: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'xai', name: 'xAI (Grok)', style: 'openai', baseUrl: 'https://api.x.ai/v1', keyUrl: 'https://console.x.ai' },
  { id: 'deepseek', name: 'DeepSeek', style: 'openai', baseUrl: 'https://api.deepseek.com', keyUrl: 'https://platform.deepseek.com/api_keys', limitField: 'max_tokens' },
  { id: 'mistral', name: 'Mistral', style: 'openai', baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys', limitField: 'max_tokens' },
  { id: 'groq', name: 'Groq', style: 'openai', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys' },
  { id: 'openrouter', name: 'OpenRouter', style: 'openai', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/settings/keys', checkPath: '/key' },
  { id: 'outra', name: 'Outra, pelo endereço', style: 'openai', baseUrl: '', keyUrl: '' },
]

const ANTHROPIC_VERSION = '2026-10-21'
const LIST_CACHE_MS = 10 * 60_000
/** Quem pensa muito fica calado por minutos antes da primeira palavra; depois, o silêncio é queda. */
const FIRST_BYTE_MS = 5 * 60_000
const IDLE_MS = 2 * 60_000
const ANSWER_LIMIT = { low: 8192, medium: 16_000, high: 24_000 } as const
type Effort = keyof typeof ANSWER_LIMIT

/** Nas listas vêm também modelos de imagem, voz e busca, que não conversam. */
const NOT_CHAT = /embed|whisper|tts|speech|audio|realtime|transcri|dall-?e|image|imagen|video|veo|sora|moderation|guard|rerank|ocr|aqa|lyria|music|babbage|davinci|robotics|-live\b/i

interface Listed extends OutsideModel {
  /** Enxerga fotos. Nulo: a lista desta IA não diz, e só tentando se descobre. */
  sees: boolean | null
  /** O que a Anthropic diz que o modelo aceita. */
  accepts?: { adaptive: boolean; budget: boolean; disabled: boolean; effort: boolean; maxTokens: number | null }
}

/** "@openrouter/empresa/modelo" vira a IA e o nome que ela conhece. */
function parseId(id: string): { provider: Provider; model: string } {
  const slash = id.indexOf('/')
  const provider = PROVIDERS.find((p) => p.id === id.slice(1, slash))
  if (!isOutside(id) || slash < 0 || !provider) throw new ModelError('Escolha outro modelo em Ajustes.')
  return { provider, model: id.slice(slash + 1) }
}

const short = (p: Provider) => p.name.replace(/ \(.*/, '').replace('Outra, pelo endereço', 'IA conectada')

/** O texto do erro, qualquer que seja o jeito de cada uma. */
function errorText(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as unknown
    const first = (Array.isArray(parsed) ? parsed[0] : parsed) as Record<string, unknown>
    const error = first?.error
    if (typeof error === 'string') return error
    const message = (error as { message?: unknown } | undefined)?.message ?? first?.message ?? first?.detail
    return typeof message === 'string' ? message : JSON.stringify(message ?? '')
  } catch {
    return raw.slice(0, 300)
  }
}

/** A IA não gostou de algo no pedido. O texto dela diz de quê. */
class Refused extends ModelError {
  constructor(
    message: string,
    status: number,
    readonly raw: string,
  ) {
    super(message, status)
  }
}

function friendly(p: Provider, status: number, raw: string): ModelError {
  const who = short(p)
  const fail = (text: string) => new ModelError(text, status)
  if (status === 401 || (status === 400 && /api key/i.test(raw))) return fail(`A chave da ${who} não foi aceita. Confira em Ajustes.`)
  if (status === 402 || /insufficient.?(quota|balance|funds)|credit balance|billing|exceeded your current quota/i.test(raw)) {
    return fail(`Sua conta na ${who} está sem crédito. Ponha crédito lá ou volte para o modelo deste computador.`)
  }
  if (/context.?length|too long|maximum context|too many tokens/i.test(raw)) return fail('A conversa ficou grande demais para esse modelo. Comece outra ou troque de modelo.')
  if (status === 403) return fail(`Sua conta na ${who} não tem acesso a esse modelo.`)
  if (status === 404) return new Refused(`A ${who} não tem mais esse modelo, ou sua conta não pode usar. Escolha outro em Ajustes.`, status, raw)
  if (status === 429) return fail(`A ${who} pediu uma pausa: foram muitos pedidos em pouco tempo para a sua conta. Tente de novo em instantes.`)
  if (status >= 500) return fail(`A ${who} está com problemas agora. Tente de novo em instantes ou use o modelo deste computador.`)
  return new Refused(`A ${who} recusou o pedido: ${raw.slice(0, 200) || `erro ${status}`}`, status, raw)
}

/** Linhas "data:" de um fluxo SSE. Sair do laço antes do fim fecha a conexão, e a IA para de gerar. */
async function* readSse(body: ReadableStream<Uint8Array>, alive: () => void): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finished = false
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      alive()
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') return
        if (data) yield JSON.parse(data) as Record<string, unknown>
      }
    }
    finished = true
  } finally {
    if (!finished) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

/** Todos os objetos fechados: é o que o formato rígido das IAs de fora exige. */
function closed(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(closed)
  if (!schema || typeof schema !== 'object') return schema
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) out[key] = closed(value)
  if (out.type === 'object') out.additionalProperties = false
  return out
}

const asksFor = (schema: unknown) => `\n\nResponda só com um JSON, sem nada antes nem depois, neste formato (JSON Schema):\n${JSON.stringify(schema)}`

/** Acrescenta o formato à última mensagem, para quem não aceita recebê-lo à parte. */
function withFormat(messages: ChatMessage[], schema: unknown): ChatMessage[] {
  const last = messages.at(-1)
  return last ? [...messages.slice(0, -1), { ...last, content: last.content + asksFor(schema) }] : messages
}

/** Quem não aceita o formato às vezes embrulha o JSON em ``` ou em conversa. */
function onlyJson(text: string): string {
  const from = text.indexOf('{')
  const to = text.lastIndexOf('}')
  return from >= 0 && to > from ? text.slice(from, to + 1) : text
}

/** Alguns modelos abertos mandam o raciocínio no meio do texto, entre marcas. */
class ThinkSplitter {
  private thinking = false
  private held = ''

  push(text: string, last = false): { content: string; thinking: string } {
    const out = { content: '', thinking: '' }
    this.held += text
    for (;;) {
      const mark = this.thinking ? '</think>' : '<think>'
      const at = this.held.indexOf(mark)
      if (at >= 0) {
        out[this.thinking ? 'thinking' : 'content'] += this.held.slice(0, at)
        this.held = this.held.slice(at + mark.length)
        this.thinking = !this.thinking
        continue
      }
      // O fim pode ser o começo de uma marca que ainda não chegou inteira.
      let keep = 0
      if (!last) for (let n = Math.min(mark.length - 1, this.held.length); n > 0 && !keep; n--) if (mark.startsWith(this.held.slice(-n))) keep = n
      out[this.thinking ? 'thinking' : 'content'] += this.held.slice(0, this.held.length - keep)
      this.held = this.held.slice(this.held.length - keep)
      return out
    }
  }
}

const chunk = (part: Partial<ChatChunk>): ChatChunk => ({
  thinking: '',
  content: '',
  done: false,
  doneReason: null,
  promptEvalCount: null,
  evalCount: null,
  promptEvalDuration: null,
  evalDuration: null,
  loadDuration: null,
  ...part,
})

const effortOf = (think: ChatRequest['think']): Effort => (think === 'high' || think === true ? 'high' : think === 'medium' ? 'medium' : 'low')

function parseArgs(text: string): Record<string, unknown> {
  try {
    const args = JSON.parse(text || '{}') as unknown
    return args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Endereço da IA "outra": com cadeado na internet; sem ele, só neste computador ou na rede de casa. */
export function checkAddress(address: string): string {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new HttpError(400, 'Esse endereço não é válido. Ele começa com https:// e costuma terminar em /v1.')
  }
  const nearby = /^(localhost|\[::1\]|(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d+)+)$/.test(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && nearby)) throw new HttpError(400, 'Use um endereço com https://, para ninguém no caminho ler a conversa.')
  if (url.username || url.password || url.search || url.hash) throw new HttpError(400, 'Cole só o endereço, sem a chave.')
  return url.href.replace(/\/+$/, '')
}

export interface OutsideDeps {
  keys: KeyStore
  /** Endereço da IA "outra", guardado nos ajustes. */
  address: () => string
  /** Troca os endereços. Só para os testes. */
  baseUrls?: Partial<Record<ProviderId, string>>
}

export class Outside implements ChatModel {
  private keyCache = new Map<ProviderId, string | null>()
  private lists = new Map<ProviderId, { at: number; models: Listed[] }>()
  /** Parâmetros que cada modelo já recusou. */
  private refused = new Map<string, Set<string>>()

  constructor(private readonly d: OutsideDeps) {}

  private baseUrl(p: Provider): string {
    return (this.d.baseUrls?.[p.id] ?? (p.id === 'outra' ? this.d.address() : p.baseUrl)).replace(/\/+$/, '')
  }

  private async key(p: Provider): Promise<string | null> {
    if (!this.keyCache.has(p.id)) this.keyCache.set(p.id, await this.d.keys.get(`ia-${p.id}`).catch(() => null))
    return this.keyCache.get(p.id) ?? null
  }

  async providers(): Promise<OutsideProvider[]> {
    return Promise.all(
      PROVIDERS.map(async (p) => {
        const key = await this.key(p)
        return {
          id: p.id,
          name: p.name,
          keyUrl: p.keyUrl,
          connected: p.id === 'outra' ? this.d.address() !== '' : key !== null,
          keyEnd: key && key.length > 12 ? key.slice(-4) : '',
          address: p.id === 'outra' ? this.d.address() : '',
        }
      }),
    )
  }

  async isConnected(model: string): Promise<boolean> {
    const { provider } = parseId(model)
    return provider.id === 'outra' ? this.d.address() !== '' : (await this.key(provider)) !== null
  }

  /** O modelo está na lista da conta da pessoa? */
  async has(model: string): Promise<boolean> {
    const { provider } = parseId(model)
    return (await this.isConnected(model)) && (await this.models(provider.id)).some((m) => m.id === model)
  }

  static find(id: string): Provider | undefined {
    return PROVIDERS.find((p) => p.id === id)
  }

  static nameOf(model: string): string {
    return short(parseId(model).provider)
  }

  /** Confere a chave perguntando os modelos dela, e só então guarda. */
  async connect(id: ProviderId, key: string, address = ''): Promise<OutsideModel[]> {
    const p = Outside.find(id) as Provider
    const base = p.id === 'outra' ? address.replace(/\/+$/, '') : this.baseUrl(p)
    if (p.checkPath) await (await this.send(p, key, base, p.checkPath)).text()
    const models = await this.fetchList(p, key, base)
    if (!models.length) throw new ModelError(`A ${short(p)} respondeu, mas não mostrou nenhum modelo de conversa para essa chave.`)
    if (key) await this.d.keys.set(`ia-${id}`, key)
    this.keyCache.set(id, key || null)
    this.lists.set(id, { at: Date.now(), models })
    this.refused.clear()
    return models
  }

  async disconnect(id: ProviderId) {
    await this.d.keys.remove(`ia-${id}`)
    this.keyCache.set(id, null)
    this.lists.delete(id)
  }

  async models(id: ProviderId, fresh = false): Promise<Listed[]> {
    const p = Outside.find(id) as Provider
    const cached = this.lists.get(id)
    if (cached && !fresh && Date.now() - cached.at < LIST_CACHE_MS) return cached.models
    const models = await this.fetchList(p, (await this.key(p)) ?? '', this.baseUrl(p))
    this.lists.set(id, { at: Date.now(), models })
    return models
  }

  private async fetchList(p: Provider, key: string, base: string): Promise<Listed[]> {
    const res = await this.send(p, key, base, p.style === 'anthropic' ? '/models?limit=1000' : '/models')
    const body = (await res.json().catch(() => null)) as { data?: Record<string, unknown>[] } | Record<string, unknown>[] | null
    const items = Array.isArray(body) ? body : (body?.data ?? [])
    const models = items.flatMap((item): (Listed & { created: number })[] => {
      const raw = typeof item.id === 'string' ? item.id.replace(/^models\//, '') : ''
      const output = (item.architecture as { output_modalities?: string[] } | undefined)?.output_modalities
      const caps = item.capabilities as Record<string, unknown> | undefined
      if (!raw || (output && !output.includes('text')) || NOT_CHAT.test(raw) || caps?.completion_chat === false) return []
      const supported = item.supported_parameters as string[] | undefined
      const context = [item.max_input_tokens, item.context_length, item.context_window, item.max_context_length].find((n) => typeof n === 'number' && n > 0)
      const input = (item.architecture as { input_modalities?: string[] } | undefined)?.input_modalities
      const vision = input ? input.includes('image') : caps?.vision
      const name = [item.display_name, item.name].find((n) => typeof n === 'string' && n) as string | undefined
      const created = typeof item.created === 'number' ? item.created * 1000 : Date.parse(String(item.created_at ?? '')) || 0
      return [
        {
          id: `@${p.id}/${raw}`,
          name: (name ?? raw).replace(/^models\//, ''),
          context: (context as number | undefined) ?? null,
          tools: supported ? supported.includes('tools') : caps?.function_calling !== false,
          sees: p.style === 'anthropic' ? supports(item, 'image_input') : typeof vision === 'boolean' ? vision : p.id === 'deepseek' ? false : null,
          created,
          ...(p.style === 'anthropic' ? { accepts: anthropicAccepts(item) } : {}),
        },
      ]
    })
    // Os mais novos primeiro; sem data, pela ordem em que a IA mandou.
    return models.sort((a, b) => b.created - a.created).map(({ created: _created, ...model }) => model)
  }

  async show(id: string): Promise<ModelDetails> {
    const { provider, model } = parseId(id)
    // Sem a lista (sem internet, por exemplo), o pedido em si dirá o que houve.
    const listed = (await this.models(provider.id).catch(() => [])).find((m) => m.id === id)
    const refused = this.refused.get(`${provider.id}/${model}`)
    const tools = listed?.tools !== false && !refused?.has('tools')
    const vision = listed?.sees !== false && !refused?.has('images')
    return {
      capabilities: ['completion', 'thinking', ...(tools ? ['tools'] : []), ...(vision ? ['vision'] : [])],
      thinkingValues: ['low', 'high'],
      contextLength: listed?.context ?? null,
      family: null,
      experts: null,
      billions: null,
    }
  }

  async *chat(request: ChatRequest): AsyncGenerator<ChatChunk> {
    const { provider, model } = parseId(request.model)
    const key = await this.key(provider)
    if (!key && provider.id !== 'outra') throw new ModelError(`Conecte a ${short(provider)} de novo em Ajustes: a chave não está mais aqui.`)
    // Um silêncio longo no meio da resposta é conexão caída, e não vira espera eterna.
    const idle = new AbortController()
    let timer = setTimeout(() => idle.abort(), FIRST_BYTE_MS)
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => idle.abort(), IDLE_MS)
    }
    const signal = request.signal ? AbortSignal.any([request.signal, idle.signal]) : idle.signal
    try {
      const reply = provider.style === 'anthropic' ? this.anthropic : this.openai
      yield* reply.call(this, provider, key ?? '', model, { ...request, signal }, alive)
    } catch (error) {
      if (idle.signal.aborted && !request.signal?.aborted) throw new ModelError(`A ${short(provider)} parou de responder no meio. Tente de novo.`, null, true)
      if (error instanceof ModelError || isAbortError(error)) throw error
      throw new ModelError(`A conexão com a ${short(provider)} caiu no meio da resposta. Tente de novo.`, null, true)
    } finally {
      clearTimeout(timer)
    }
  }

  private async send(p: Provider, key: string, base: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = body ? { 'content-type': 'application/json' } : {}
    if (p.style === 'anthropic') Object.assign(headers, { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION })
    else if (key) headers.authorization = `Bearer ${key}`
    for (let attempt = 0; ; attempt++) {
      let res: Response
      try {
        res = await fetch(base + path, {
          method: body ? 'POST' : 'GET',
          headers,
          body: body ? JSON.stringify(body) : undefined,
          signal: signal ?? AbortSignal.timeout(20_000),
          // Um redirecionamento levaria a chave para outro endereço.
          redirect: 'error',
        })
      } catch (error) {
        if (signal?.aborted) throw error
        throw new ModelError(`Não consegui falar com a ${short(p)}. Confira a internet ou volte para o modelo deste computador.`, null, true)
      }
      if (res.ok) return res
      const raw = errorText(await res.text().catch(() => ''))
      // Um tropeço passageiro da IA não precisa chegar à pessoa.
      if (attempt === 0 && (res.status >= 500 || res.status === 429) && !/quota|billing|credit/i.test(raw)) {
        await Bun.sleep(Math.min(5000, Number(res.headers.get('retry-after')) * 1000 || 1200))
        if (!signal?.aborted) continue
      }
      throw friendly(p, res.status, raw)
    }
  }

  /** Manda o pedido; se a IA recusar um parâmetro, anota e manda sem ele. */
  private async open(p: Provider, key: string, model: string, path: string, build: (no: Set<string>) => Record<string, unknown>, signal?: AbortSignal) {
    const id = `${p.id}/${model}`
    const no = new Set(this.refused.get(id))
    let first: unknown
    for (;;) {
      const body = build(no)
      try {
        const res = await this.send(p, key, this.baseUrl(p), path, body, signal)
        if (!res.body) throw new ModelError(`A ${short(p)} não mandou resposta.`)
        this.refused.set(id, no)
        return res.body
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        // Sem a foto não há o que responder: anota que este modelo não enxerga e diz isso.
        if (hasImages(body) && /image|vision|visual|multimodal|modalit|content.{0,40}(string|text)/is.test(error.raw)) {
          this.refused.set(id, new Set([...no, 'images']))
          throw new ModelError(`Esse modelo da ${short(p)} não enxerga fotos. Escolha outro em Ajustes.`, error.status)
        }
        first ??= error
        const field = OPTIONAL.find((o) => !no.has(o.name) && o.used(body) && o.says.test(error.raw))
        if (field) {
          no.add(field.name)
          continue
        }
        // Recusou sem dizer o quê: uma última vez, só com o indispensável.
        const extras = OPTIONAL.filter((o) => o.name !== 'tools')
        if (error.status === 404 || !extras.some((o) => !no.has(o.name) && o.used(body))) throw first
        for (const o of extras) no.add(o.name)
      }
    }
  }

  private async *openai(p: Provider, key: string, model: string, request: ChatRequest, alive: () => void): AsyncGenerator<ChatChunk> {
    const effort = effortOf(request.think)
    let loose = false
    const stream = await this.open(
      p,
      key,
      model,
      '/chat/completions',
      (no) => {
        const limit = no.has('max_completion_tokens') || p.limitField ? 'max_tokens' : 'max_completion_tokens'
        const schema = request.format ? closed(request.format) : null
        const strict = schema && !no.has('json_schema') && p.id !== 'deepseek'
        loose = !!schema && !strict
        return {
          model,
          messages: toOpenAI(p, loose ? withFormat(request.messages, schema) : request.messages, effort),
          stream: true,
          ...(no.has('stream_options') || p.id === 'mistral' ? {} : { stream_options: { include_usage: true } }),
          ...(no.has('max_tokens') ? {} : { [limit]: ANSWER_LIMIT[effort] }),
          ...(p.id === 'deepseek' ? { thinking: { type: effort === 'low' ? 'disabled' : 'enabled' } } : {}),
          ...(no.has('reasoning_effort') || (p.id === 'deepseek' && effort === 'low')
            ? {}
            : { reasoning_effort: request.tools?.length && no.has('effort_with_tools') ? 'none' : effort }),
          ...(p.id === 'groq' && !no.has('reasoning_format') ? { reasoning_format: 'parsed' } : {}),
          ...(strict ? { response_format: { type: 'json_schema', json_schema: { name: 'resposta', strict: true, schema } } } : {}),
          ...(loose && !no.has('json_object') ? { response_format: { type: 'json_object' } } : {}),
          ...(request.tools?.length && !no.has('tools') ? { tools: request.tools.map((t) => ({ type: 'function', function: t })) } : {}),
        }
      },
      request.signal,
    )

    const split = new ThinkSplitter()
    const calls: Record<string, unknown>[] = []
    let content = ''
    let reasoning = ''
    let doneReason: string | null = null
    let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined
    for await (const event of readSse(stream, alive)) {
      if (event.error) throw friendly(p, 500, errorText(JSON.stringify(event)))
      usage = (event.usage as typeof usage) ?? usage
      const choice = (event.choices as Record<string, unknown>[] | undefined)?.[0]
      if (!choice) continue
      doneReason = (choice.finish_reason as string | null) ?? doneReason
      const delta = (choice.delta ?? {}) as Record<string, unknown>
      const thought = [delta.reasoning_content, delta.reasoning].find((t) => typeof t === 'string' && t) as string | undefined
      const said = split.push(plainText(delta.content, 'text'))
      const thinking = (thought ?? '') + plainText(delta.content, 'thinking') + said.thinking
      reasoning += thinking
      content += said.content
      if (thinking || said.content) yield chunk({ thinking, content: loose ? '' : said.content })
      for (const part of (delta.tool_calls as Record<string, unknown>[] | undefined) ?? []) mergeCall(calls, part)
    }
    const rest = split.push('', true)
    content += rest.content
    const toolCalls = calls.map((c): ToolCall => {
      const f = c.function as { name?: string; arguments?: string }
      return { id: String(c.id ?? ''), name: f.name ?? '', args: parseArgs(f.arguments ?? '') }
    })
    if (doneReason === 'content_filter' && !content) throw new ModelError(`A ${short(p)} não deixou o modelo responder a isso. Reformule ou troque de modelo.`)
    yield chunk({
      content: loose ? onlyJson(content) : rest.content,
      thinking: rest.thinking,
      ...(toolCalls.length ? { toolCalls } : {}),
      done: true,
      doneReason: doneReason === 'length' ? 'length' : 'stop',
      promptEvalCount: usage?.prompt_tokens ?? null,
      evalCount: usage?.completion_tokens ?? null,
      raw: { role: 'assistant', content, ...(p.id === 'deepseek' ? { reasoning_content: reasoning } : {}), ...(calls.length ? { tool_calls: calls } : {}) },
    })
  }

  private async *anthropic(p: Provider, key: string, model: string, request: ChatRequest, alive: () => void): AsyncGenerator<ChatChunk> {
    const effort = effortOf(request.think)
    const accepts = (await this.models(p.id).catch(() => [])).find((m) => m.id === `@${p.id}/${model}`)?.accepts
    const limit = Math.min(ANSWER_LIMIT[effort], accepts?.maxTokens ?? ANSWER_LIMIT[effort])
    let loose = false
    const stream = await this.open(
      p,
      key,
      model,
      '/messages',
      (no) => {
        const schema = request.format ? closed(request.format) : null
        const strict = schema && !no.has('json_schema')
        loose = !!schema && !strict
        const { system, messages } = toAnthropic(loose ? withFormat(request.messages, schema) : request.messages)
        const output = {
          ...(accepts?.effort && !no.has('effort') ? { effort } : {}),
          ...(strict ? { format: { type: 'json_schema', schema } } : {}),
        }
        const thinking = thinkingFor(accepts, effort, limit)
        return {
          model,
          max_tokens: limit,
          stream: true,
          // O começo da conversa se repete a cada fala: guardado lá, sai mais rápido e mais barato.
          ...(no.has('cache_control') ? {} : { cache_control: { type: 'ephemeral' } }),
          ...(system ? { system } : {}),
          messages,
          ...(thinking && !no.has('thinking') ? { thinking } : {}),
          ...(Object.keys(output).length ? { output_config: output } : {}),
          ...(request.tools?.length && !no.has('tools')
            ? { tools: request.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) }
            : {}),
        }
      },
      request.signal,
    )

    const blocks: Record<string, unknown>[] = []
    const partial = new Map<number, string>()
    let content = ''
    let stop: string | null = null
    let input: number | null = null
    let output: number | null = null
    for await (const event of readSse(stream, alive)) {
      const index = event.index as number
      const delta = (event.delta ?? {}) as Record<string, unknown>
      switch (event.type) {
        case 'error':
          throw friendly(p, 529, errorText(JSON.stringify(event)))
        case 'message_start': {
          const usage = (event.message as { usage?: Record<string, number> } | undefined)?.usage
          if (usage) input = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
          break
        }
        case 'content_block_start':
          blocks[index] = { ...(event.content_block as Record<string, unknown>) }
          break
        case 'content_block_delta': {
          const block = blocks[index]
          if (!block) break
          if (delta.type === 'text_delta') {
            block.text = `${block.text ?? ''}${delta.text}`
            content += delta.text
            if (!loose) yield chunk({ content: String(delta.text) })
          } else if (delta.type === 'thinking_delta') {
            block.thinking = `${block.thinking ?? ''}${delta.thinking}`
            if (delta.thinking) yield chunk({ thinking: String(delta.thinking) })
          } else if (delta.type === 'signature_delta') {
            block.signature = delta.signature
          } else if (delta.type === 'input_json_delta') {
            partial.set(index, (partial.get(index) ?? '') + String(delta.partial_json))
          }
          break
        }
        case 'message_delta':
          stop = (delta.stop_reason as string | null) ?? stop
          output = (event.usage as { output_tokens?: number } | undefined)?.output_tokens ?? output
          break
      }
    }
    for (const [index, text] of partial) if (blocks[index]) blocks[index].input = parseArgs(text)
    if (stop === 'refusal' && !content) throw new ModelError(`A ${short(p)} não deixou o modelo responder a isso. Reformule ou troque de modelo.`)
    // Só o motivo "tool_use" garante que o pedido de ação chegou inteiro.
    const toolCalls = stop === 'tool_use' ? blocks.filter((b) => b.type === 'tool_use').map((b): ToolCall => ({ id: String(b.id), name: String(b.name), args: (b.input ?? {}) as Record<string, unknown> })) : []
    yield chunk({
      content: loose ? onlyJson(content) : '',
      ...(toolCalls.length ? { toolCalls } : {}),
      done: true,
      doneReason: stop === 'max_tokens' || stop === 'model_context_window_exceeded' ? 'length' : 'stop',
      promptEvalCount: input,
      evalCount: output,
      raw: blocks.filter((b) => b && !(b.type === 'text' && !b.text)),
    })
  }
}

const hasImages = (body: Record<string, unknown>) =>
  (body.messages as { content?: unknown }[]).some(
    (m) => Array.isArray(m.content) && (m.content as { type?: string }[]).some((c) => c?.type === 'image' || c?.type === 'image_url'),
  )

/** Parâmetros que nem todo modelo aceita: se estão no pedido, e como reconhecer cada um no texto da recusa. */
const OPTIONAL: { name: string; says: RegExp; used: (body: Record<string, unknown>) => boolean }[] = [
  ...(['cache_control', 'stream_options', 'reasoning_format'] as const).map((name) => ({ name, says: new RegExp(name, 'i'), used: (b: Record<string, unknown>) => name in b })),
  // A OpenAI não deixa alguns modelos pensarem e pedirem ações no mesmo pedido.
  { name: 'effort_with_tools', says: /tools?\b.*reasoning|reasoning.*tools?\b/is, used: (b) => 'tools' in b && 'reasoning_effort' in b && b.reasoning_effort !== 'none' },
  { name: 'reasoning_effort', says: /reasoning|thinking|effort/i, used: (b) => 'reasoning_effort' in b },
  { name: 'effort', says: /effort/i, used: (b) => 'effort' in ((b.output_config ?? {}) as object) },
  { name: 'thinking', says: /thinking|budget/i, used: (b) => 'thinking' in b },
  { name: 'json_schema', says: /schema|format|json|structured/i, used: (b) => formatOf(b) === 'json_schema' },
  { name: 'json_object', says: /format|json/i, used: (b) => formatOf(b) === 'json_object' },
  { name: 'max_completion_tokens', says: /max_(completion_)?tokens/i, used: (b) => 'max_completion_tokens' in b },
  { name: 'max_tokens', says: /max_tokens/i, used: (b) => 'max_tokens' in b },
  { name: 'tools', says: /tool|function/i, used: (b) => 'tools' in b },
]

const formatOf = (b: Record<string, unknown>) =>
  ((b.response_format ?? (b.output_config as { format?: object } | undefined)?.format) as { type?: string } | undefined)?.type

/** O texto de um pedaço, que na Mistral pode vir como lista de blocos. */
function plainText(content: unknown, kind: 'text' | 'thinking'): string {
  if (typeof content === 'string') return kind === 'text' ? content : ''
  if (!Array.isArray(content)) return ''
  return content
    .filter((c) => c?.type === kind)
    .map((c) => (typeof c[kind] === 'string' ? c[kind] : plainText(c[kind], 'text')))
    .join('')
}

/** Junta os pedaços de um pedido de ação, guardando também os campos próprios de cada IA. */
function mergeCall(calls: Record<string, unknown>[], part: Record<string, unknown>) {
  const at = typeof part.index === 'number' ? part.index : Math.max(0, calls.length - 1)
  let call = calls[at]
  // Há quem mande todos com o mesmo número: um id novo é outro pedido.
  if (!call || (part.id && call.id && call.id !== part.id)) {
    call = { type: 'function', function: { name: '', arguments: '' } }
    if (calls[at]) calls.push(call)
    else calls[at] = call
  }
  const f = call.function as { name: string; arguments: string }
  const more = (part.function ?? {}) as { name?: string; arguments?: unknown }
  if (more.name) f.name = more.name
  if (more.arguments) f.arguments += typeof more.arguments === 'string' ? more.arguments : JSON.stringify(more.arguments)
  for (const [field, value] of Object.entries(part)) if (field !== 'function' && field !== 'index' && value) call[field] = value
}

function toOpenAI(p: Provider, messages: ChatMessage[], effort: Effort): unknown[] {
  return messages
    .filter((m) => m.raw || m.role === 'tool' || m.content.trim() || m.images?.length)
    .map((m) => {
      if (m.raw) return m.raw
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content }
      // Pensando, a DeepSeek exige de volta o raciocínio das respostas anteriores.
      if (p.id === 'deepseek' && effort !== 'low' && m.role === 'assistant') return { role: m.role, content: m.content, reasoning_content: m.thinking ?? '' }
      if (!m.images?.length) return { role: m.role, content: m.content }
      const photos = m.images.map((data) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data}` } }))
      return { role: m.role, content: [...photos, { type: 'text', text: m.content }] }
    })
}

function toAnthropic(messages: ChatMessage[]): { system: string; messages: { role: 'user' | 'assistant'; content: unknown[] }[] } {
  const out: { role: 'user' | 'assistant'; content: unknown[] }[] = []
  for (const m of messages) {
    if (m.role === 'system') continue
    const role = m.role === 'assistant' ? 'assistant' : 'user'
    const blocks = Array.isArray(m.raw)
      ? (m.raw as unknown[])
      : m.role === 'tool'
        ? [{ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content || '(vazio)' }]
        : [
            // A foto antes da pergunta: é como a Anthropic recomenda.
            ...(m.images ?? []).map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
            ...(m.content.trim() ? [{ type: 'text', text: m.content }] : []),
          ]
    if (!blocks.length) continue
    const last = out.at(-1)
    if (last?.role === role) last.content.push(...blocks)
    else out.push({ role, content: [...blocks] })
  }
  if (out[0]?.role === 'assistant') out.unshift({ role: 'user', content: [{ type: 'text', text: '(Começo da conversa.)' }] })
  return { system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'), messages: out }
}

/** O que a lista da Anthropic diz sobre uma capacidade do modelo. */
function supports(item: Record<string, unknown>, ...path: string[]): boolean {
  let at: unknown = item.capabilities
  for (const step of path) at = (at as Record<string, unknown> | undefined)?.[step]
  return (at as { supported?: boolean } | undefined)?.supported === true
}

function anthropicAccepts(item: Record<string, unknown>): Listed['accepts'] {
  const yes = (...path: string[]) => supports(item, ...path)
  return {
    adaptive: yes('thinking', 'types', 'adaptive'),
    budget: yes('thinking', 'types', 'enabled'),
    disabled: yes('thinking', 'types', 'disabled'),
    effort: yes('effort'),
    maxTokens: typeof item.max_tokens === 'number' && item.max_tokens > 0 ? item.max_tokens : null,
  }
}

function thinkingFor(accepts: Listed['accepts'], effort: Effort, limit: number): Record<string, unknown> | null {
  if (!accepts) return null
  if (effort === 'low') return accepts.disabled ? { type: 'disabled' } : null
  if (accepts.adaptive) return { type: 'adaptive', display: 'summarized' }
  return accepts.budget ? { type: 'enabled', budget_tokens: Math.floor(limit / 2) } : null
}

/** Cada modelo no seu lugar: os que começam com "@" vão para a IA de fora, os outros para o Ollama. */
export function routeModels(local: ChatModel, outside: ChatModel): ChatModel {
  const home = (model: string) => (isOutside(model) ? outside : local)
  return { show: (model) => home(model).show(model), chat: (request) => home(request.model).chat(request) }
}
