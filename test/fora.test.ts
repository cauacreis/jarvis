import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IMAGE_SIDE, IMAGE_SMALL_SIDE, type OutsideModel, type OutsideProvider, type Settings, type StatusInfo } from '../shared/types'
import { memoryKeys, type KeyStore } from '../server/llm/chaves'
import { checkAddress, Outside } from '../server/llm/fora'
import type { ChatChunk, ChatRequest } from '../server/llm/modelo'
import { startTestApp } from './app-de-teste'
import { DOSSIER_REPLY, FAKE_MODEL } from './fake-ollama'
import { FakeHands, fakeJpeg, imageUpload } from './maos-de-mentira'
import { waitFor } from './voz-de-mentira'

// As IAs de fora, com servidores de mentira que copiam o formato e as recusas das de verdade.

const KEY = 'sk-teste-1234567890-WXYZ'
type Body = Record<string, unknown> & { messages: Record<string, unknown>[] }
interface Seen {
  path: string
  headers: Headers
  body: Body | null
}

const seen: Seen[] = []
/** Respostas preparadas para as próximas conversas: um fluxo de eventos ou um erro. */
const script: ((body: Body) => Response)[] = []
let cancelled = 0
/** Segura a resposta sobre "isso aqui", para o teste ver o que aparece enquanto ela não vem. */
let hold: Promise<void> | null = null

const sse = (...events: unknown[]) => new Response(events.map((e) => (typeof e === 'string' ? `data: ${e}\n\n` : `data: ${JSON.stringify(e)}\n\n`)).join(''), { headers: { 'content-type': 'text/event-stream' } })
const said = (...parts: string[]) => sse(...parts.map((content) => ({ choices: [{ delta: { content } }] })), { choices: [{ delta: {}, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 90, completion_tokens: 12 } }, '[DONE]')
const fails = (status: number, body: unknown) => () => Response.json(body, { status })

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname
    const body = req.method === 'POST' ? ((await req.json()) as Body) : null
    seen.push({ path, headers: req.headers, body })
    const key = req.headers.get('x-api-key') ?? req.headers.get('authorization')?.replace('Bearer ', '')
    if (key !== KEY) {
      return path.startsWith('/google')
        ? Response.json([{ error: { code: 400, message: 'Please pass a valid API key' } }], { status: 400 })
        : Response.json({ error: { message: 'Incorrect API key provided' } }, { status: 401 })
    }
    if (path === '/openai/models') {
      return Response.json({
        data: [
          { id: 'conversa-antiga', created: 1_700_000_000 },
          { id: 'conversa-nova', created: 1_790_000_000 },
          { id: 'text-embedding-9', created: 1_795_000_000 },
          { id: 'conversa-nova-realtime', created: 1_795_000_000 },
        ],
      })
    }
    if (path === '/google/models') return Response.json({ data: [{ id: 'models/gema-pro' }] })
    if (path === '/anthropic/models') {
      return Response.json({
        data: [
          {
            id: 'claude-de-teste',
            display_name: 'Claude de Teste',
            max_input_tokens: 200_000,
            max_tokens: 64_000,
            capabilities: { effort: { supported: true }, thinking: { types: { adaptive: { supported: true }, disabled: { supported: true } } } },
          },
        ],
      })
    }
    if (hold && !body?.response_format && JSON.stringify(body?.messages.at(-1)).includes('isso aqui')) {
      await hold
      return said('É um grampeador.')
    }
    const next = script.shift()
    if (next) return next(body as Body)
    if (body?.response_format || (body?.output_config as { format?: unknown } | undefined)?.format) return said(JSON.stringify(DOSSIER_REPLY))
    if (body?.messages.some((m) => String(m.content).includes('sem parar'))) {
      return new Response(
        new ReadableStream({
          async pull(c) {
            await Bun.sleep(15)
            c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'mais ' } }] })}\n\n`))
          },
          cancel() {
            cancelled++
          },
        }),
      )
    }
    return said('O furo ', 'é o preço.')
  },
})
const base = `http://127.0.0.1:${server.port}`
const baseUrls = { openai: `${base}/openai`, anthropic: `${base}/anthropic`, google: `${base}/google`, deepseek: `${base}/openai`, groq: `${base}/openai`, mistral: `${base}/openai` }

let keys: KeyStore
beforeEach(() => {
  seen.length = 0
  script.length = 0
  keys = memoryKeys()
})
afterAll(() => void server.stop(true))

const lastBody = () => seen.findLast((s) => s.body)?.body as Body

async function collect(outside: Outside, request: Partial<ChatRequest> & { model: string }): Promise<ChatChunk & { text: string; thought: string }> {
  let text = ''
  let thought = ''
  let last: ChatChunk | undefined
  for await (const c of outside.chat({ messages: [{ role: 'system', content: 'Seja direto.' }, { role: 'user', content: 'Oi' }], ...request })) {
    text += c.content
    thought += c.thinking
    last = c
  }
  return { ...(last as ChatChunk), text, thought }
}

async function connected(...ids: ('openai' | 'anthropic' | 'google' | 'deepseek' | 'groq' | 'mistral')[]): Promise<Outside> {
  for (const id of ids) await keys.set(`ia-${id}`, KEY)
  return new Outside({ keys, address: () => '', baseUrls })
}

describe('conversa com uma IA de fora', () => {
  test('manda a chave no cabeçalho e lê a resposta aos poucos', async () => {
    const r = await collect(await connected('openai'), { model: '@openai/conversa-nova', think: 'low' })
    expect(r.text).toBe('O furo é o preço.')
    expect(r).toMatchObject({ done: true, doneReason: 'stop', promptEvalCount: 90, evalCount: 12 })
    const call = seen.at(-1) as Seen
    expect(call.path).toBe('/openai/chat/completions')
    expect(call.headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(call.body).toMatchObject({ model: 'conversa-nova', stream: true, reasoning_effort: 'low' })
    // Parâmetros do Ollama não vazam para fora.
    expect(call.body).not.toHaveProperty('options')
  })

  test('parâmetro recusado: tenta sem ele e não insiste na próxima', async () => {
    const outside = await connected('openai')
    script.push(fails(400, { error: { message: "Unsupported parameter: 'reasoning_effort' is not supported with this model." } }))
    expect((await collect(outside, { model: '@openai/conversa-nova', think: 'low' })).text).toBe('O furo é o preço.')
    expect(seen.filter((s) => s.body)).toHaveLength(2)
    await collect(outside, { model: '@openai/conversa-nova', think: 'low' })
    expect(seen.filter((s) => s.body)).toHaveLength(3)
    expect(lastBody()).not.toHaveProperty('reasoning_effort')
  })

  test('limite de resposta com outro nome: troca o nome antes de desistir dele', async () => {
    script.push(fails(400, { error: { message: "Unsupported parameter: 'max_completion_tokens'. Use 'max_tokens' instead." } }))
    await collect(await connected('openai'), { model: '@openai/conversa-antiga' })
    expect(lastBody()).toHaveProperty('max_tokens')
    expect(lastBody()).not.toHaveProperty('max_completion_tokens')
  })

  test('recusa sem explicação: uma última vez só com o indispensável; depois, o erro aparece', async () => {
    const outside = await connected('openai')
    const tools = [{ name: 'abrir', description: 'Abre', parameters: { type: 'object', properties: {} } }]
    script.push(fails(400, { error: { message: 'Bad request' } }))
    await collect(outside, { model: '@openai/conversa-nova', tools })
    expect(Object.keys(lastBody()).sort()).toEqual(['messages', 'model', 'stream', 'tools'])
    script.push(...[1, 2, 3].map(() => fails(400, { error: { message: 'Bad request' } })))
    await expect(collect(outside, { model: '@openai/conversa-antiga' })).rejects.toThrow('recusou o pedido: Bad request')
  })

  test('ações e raciocínio que não combinam: a ação fica, o raciocínio sai', async () => {
    script.push(fails(400, { error: { message: "Function tools with reasoning_effort are not supported for this model." } }))
    await collect(await connected('openai'), { model: '@openai/conversa-nova', think: 'high', tools: [{ name: 'abrir', description: 'Abre', parameters: {} }] })
    expect(lastBody()).toMatchObject({ reasoning_effort: 'none', tools: [{ type: 'function' }] })
  })

  test('erros viram frases que dizem o que fazer', async () => {
    const outside = await connected('openai')
    const cases: [number, unknown, RegExp][] = [
      [401, { error: { message: 'Incorrect API key provided' } }, /chave da OpenAI não foi aceita/],
      [429, { error: { message: 'You exceeded your current quota, please check your plan and billing details.' } }, /sem crédito/],
      [403, { error: { message: 'forbidden' } }, /não tem acesso/],
      [404, { error: { message: 'The model does not exist' } }, /não tem mais esse modelo/],
      [400, { error: { message: "This model's maximum context length is 8192 tokens" } }, /grande demais/],
    ]
    for (const [status, body, message] of cases) {
      script.push(fails(status, body))
      await expect(collect(outside, { model: '@openai/conversa-nova' })).rejects.toMatchObject({ userMessage: expect.stringMatching(message) })
    }
  })

  test('sem internet, diz para voltar ao modelo daqui', async () => {
    await keys.set('ia-openai', KEY)
    const outside = new Outside({ keys, address: () => '', baseUrls: { openai: 'http://127.0.0.1:9' } })
    await expect(collect(outside, { model: '@openai/x' })).rejects.toMatchObject({ unavailable: true, userMessage: expect.stringMatching(/modelo deste computador/) })
  })

  test('parar de ler fecha a conexão, e a IA para de cobrar', async () => {
    const outside = await connected('openai')
    const before = cancelled
    const ctrl = new AbortController()
    const run = collect(outside, { model: '@openai/conversa-nova', messages: [{ role: 'user', content: 'fale sem parar' }], signal: ctrl.signal })
    setTimeout(() => ctrl.abort(), 80)
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    for (let i = 0; i < 40 && cancelled === before; i++) await Bun.sleep(25)
    expect(cancelled).toBe(before + 1)
  })

  test('raciocínio entre marcas, cortado no meio, não aparece na resposta', async () => {
    script.push(() => said('<thi', 'nk>conta: 2 < 3</th', 'ink>O valor < 10 ', 'serve.'))
    const r = await collect(await connected('openai'), { model: '@openai/conversa-nova' })
    expect(r).toMatchObject({ text: 'O valor < 10 serve.', thought: 'conta: 2 < 3' })
  })
})

describe('ações pedidas por uma IA de fora', () => {
  const tools = [{ name: 'abrir_programa', description: 'Abre um programa', parameters: { type: 'object', properties: { nome: { type: 'string' } }, required: ['nome'] } }]

  test('junta os pedaços de cada pedido e devolve tudo o que veio, até o que não conhece', async () => {
    script.push(() =>
      sse(
        { choices: [{ delta: { content: 'Já abro.' } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a1', type: 'function', function: { name: 'abrir_programa', arguments: '{"no' }, extra_content: { google: { thought_signature: 'assinatura' } } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'me":"Spotify"}' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 1, id: 'a2', type: 'function', function: { name: 'abrir_programa', arguments: '{"nome":"Bloco de Notas"}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        '[DONE]',
      ),
    )
    const outside = await connected('google')
    const r = await collect(outside, { model: '@google/gema-pro', tools })
    expect(r.toolCalls).toEqual([
      { id: 'a1', name: 'abrir_programa', args: { nome: 'Spotify' } },
      { id: 'a2', name: 'abrir_programa', args: { nome: 'Bloco de Notas' } },
    ])
    await collect(outside, {
      model: '@google/gema-pro',
      tools,
      messages: [
        { role: 'user', content: 'Abre os dois' },
        { role: 'assistant', content: r.text, toolCalls: r.toolCalls, raw: r.raw },
        { role: 'tool', content: 'Abriu.', toolCallId: 'a1', toolName: 'abrir_programa' },
        { role: 'tool', content: 'Abriu.', toolCallId: 'a2', toolName: 'abrir_programa' },
      ],
    })
    const [, assistant, first] = lastBody().messages
    expect(assistant).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'a1', extra_content: { google: { thought_signature: 'assinatura' } } }, { id: 'a2' }] })
    expect(first).toEqual({ role: 'tool', tool_call_id: 'a1', content: 'Abriu.' })
  })

  test('na Anthropic: instrução à parte, cache ligado e o raciocínio assinado de volta', async () => {
    const outside = await connected('anthropic')
    script.push(() =>
      sse(
        { type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Ele quer música.' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SELO' } },
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Já abro.' } },
        { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'tu1', name: 'abrir_programa', input: {} } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"nome":' } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"Spotify"}' } },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 33 } },
        { type: 'message_stop' },
      ),
    )
    const r = await collect(outside, { model: '@anthropic/claude-de-teste', think: 'high', tools })
    expect(r).toMatchObject({ text: 'Já abro.', thought: 'Ele quer música.', promptEvalCount: 100, evalCount: 33 })
    expect(r.toolCalls).toEqual([{ id: 'tu1', name: 'abrir_programa', args: { nome: 'Spotify' } }])
    expect(lastBody()).toMatchObject({ system: 'Seja direto.', cache_control: { type: 'ephemeral' }, thinking: { type: 'adaptive' }, output_config: { effort: 'high' } })
    expect(seen.at(-1)?.headers.get('x-api-key')).toBe(KEY)

    script.push(() => sse({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Pronto.' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }))
    await collect(outside, {
      model: '@anthropic/claude-de-teste',
      think: 'low',
      tools,
      messages: [
        { role: 'user', content: 'Põe música' },
        { role: 'assistant', content: r.text, toolCalls: r.toolCalls, raw: r.raw },
        { role: 'tool', content: 'Abriu.', toolCallId: 'tu1', toolName: 'abrir_programa' },
      ],
    })
    expect(lastBody().messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Põe música' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Ele quer música.', signature: 'SELO' },
          { type: 'text', text: 'Já abro.' },
          { type: 'tool_use', id: 'tu1', name: 'abrir_programa', input: { nome: 'Spotify' } },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'Abriu.' }] },
    ])
    expect(lastBody().thinking).toEqual({ type: 'disabled' })
  })

  test('pedido de ação cortado pelo limite não é executado', async () => {
    script.push(() =>
      sse(
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu1', name: 'abrir_programa', input: {} } },
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"nome":"Spo' } },
        { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
      ),
    )
    const r = await collect(await connected('anthropic'), { model: '@anthropic/claude-de-teste', tools })
    expect(r.toolCalls).toBeUndefined()
    expect(r.doneReason).toBe('length')
  })
})

describe('fotos numa IA de fora', () => {
  const messages: ChatRequest['messages'] = [{ role: 'user', content: 'O que é isso?', images: ['Zm90bw=='] }]

  test('vão antes da pergunta, no formato de cada uma', async () => {
    const outside = await connected('openai', 'anthropic')
    await collect(outside, { model: '@openai/conversa-nova', messages })
    expect(lastBody().messages).toEqual([
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,Zm90bw==' } }, { type: 'text', text: 'O que é isso?' }] },
    ])
    script.push(() => sse({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'Um vaso.' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }))
    await collect(outside, { model: '@anthropic/claude-de-teste', messages })
    expect(lastBody().messages).toEqual([
      { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'Zm90bw==' } }, { type: 'text', text: 'O que é isso?' }] },
    ])
  })

  test('o modelo que recusa foto fica anotado, e continua conversando', async () => {
    const outside = await connected('openai')
    const model = '@openai/conversa-nova'
    expect((await outside.show(model)).capabilities).toContain('vision')
    script.push(fails(400, { error: { message: 'Invalid content type. image_url is only supported by certain models.' } }))
    expect(collect(outside, { model, messages })).rejects.toThrow('Esse modelo da OpenAI não enxerga fotos.')
    await waitFor(() => script.length === 0)
    await Bun.sleep(20)
    expect((await outside.show(model)).capabilities).not.toContain('vision')
    expect((await collect(outside, { model })).text).toBe('O furo é o preço.')
  })
})

describe('formato do dossiê', () => {
  const format = { type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'string' } }, required: ['b'] } }, required: ['a'] }

  test('vai rígido, com todos os objetos fechados', async () => {
    await collect(await connected('openai'), { model: '@openai/conversa-nova', format })
    expect(lastBody().response_format).toMatchObject({
      type: 'json_schema',
      json_schema: { strict: true, schema: { additionalProperties: false, properties: { a: { additionalProperties: false } } } },
    })
  })

  test('quem não aceita o formato recebe por escrito, e só o JSON volta', async () => {
    script.push(fails(400, { error: { message: "Invalid parameter: 'response_format' of type 'json_schema' is not supported with this model." } }), () => said('Claro:\n```json\n', '{"a":{"b":"x"}}', '\n```'))
    const r = await collect(await connected('openai'), { model: '@openai/conversa-antiga', format })
    expect(r.text).toBe('{"a":{"b":"x"}}')
    expect(lastBody().response_format).toEqual({ type: 'json_object' })
    expect(String(lastBody().messages.at(-1)?.content)).toContain('JSON Schema')
  })
})

test('endereço de uma IA própria: na internet só com cadeado, e sem chave no meio', () => {
  expect(checkAddress('https://ia.exemplo.com/v1/')).toBe('https://ia.exemplo.com/v1')
  expect(checkAddress('http://localhost:1234/v1')).toBe('http://localhost:1234/v1')
  expect(checkAddress('http://192.168.0.10:8000/v1')).toBe('http://192.168.0.10:8000/v1')
  for (const bad of ['http://ia.exemplo.com/v1', 'ia.exemplo.com', 'ftp://127.0.0.1/v1', 'https://eu:senha@ia.exemplo.com/v1', 'https://ia.exemplo.com/v1?key=1', 'http://127.exemplo.com/v1']) {
    expect(() => checkAddress(bad)).toThrow()
  }
})

describe('no JARVIS inteiro', () => {
  let t: ReturnType<typeof startTestApp>
  let page: ReturnType<typeof Bun.serve>
  const home = mkdtempSync(join(tmpdir(), 'jarvis-fora-'))
  const hands = new FakeHands(home)
  beforeAll(async () => {
    t = startTestApp(7746, undefined, { outsideUrls: baseUrls, hands })
    page = Bun.serve({ hostname: '127.0.0.1', port: 7746, fetch: (req, srv) => t.app.fetch(req, srv as never), websocket: t.app.websocket as never })
    await t.useModel()
  })
  afterAll(() => {
    page.stop(true)
    t.close()
    rmSync(home, { recursive: true, force: true })
  })

  test('chave errada não é guardada', async () => {
    for (const ia of ['openai', 'google']) {
      const res = await t.request('POST', `/api/ias/${ia}`, { key: 'chave-errada-123456' })
      expect(res.status).toBe(502)
      expect(((await res.json()) as { error: string }).error).toMatch(/não foi aceita/)
    }
    expect((await t.json<OutsideProvider[]>('GET', '/api/ias')).every((p) => !p.connected)).toBe(true)
    expect((await t.request('POST', '/api/ias/openai', { key: 'com espaço no meio' })).status).toBe(400)
    expect((await t.request('POST', '/api/ias/inventada', { key: KEY })).status).toBe(400)
  })

  test('conecta, lista só o que conversa, do mais novo para o mais antigo, e mostra só o fim da chave', async () => {
    const { providers, models } = await t.json<{ providers: OutsideProvider[]; models: OutsideModel[] }>('POST', '/api/ias/openai', { key: KEY })
    expect(models.map((m) => m.id)).toEqual(['@openai/conversa-nova', '@openai/conversa-antiga'])
    expect(providers.find((p) => p.id === 'openai')).toMatchObject({ connected: true, keyEnd: 'WXYZ' })
  })

  test('conversa e dossiê vão para a IA escolhida, e a tela sabe disso', async () => {
    expect((await t.request('PATCH', '/api/settings', { model: '@openai/nao-existe' })).status).toBe(400)
    const settings = await t.json<Settings>('PATCH', '/api/settings', { model: '@openai/conversa-nova' })
    expect(settings).toMatchObject({ model: '@openai/conversa-nova', localModel: FAKE_MODEL })
    expect(await t.json<StatusInfo>('GET', '/api/status')).toMatchObject({ outside: 'OpenAI', modelInstalled: true, thinking: true })

    const { session } = await t.json<{ session: { id: string } }>('POST', '/api/sessions', {})
    const local = t.fake.calls.length
    await t.json('POST', '/api/aquecer', { sessao: session.id })
    await Bun.sleep(50)
    // Adiantar a leitura numa IA de fora seria pagar à toa.
    expect(seen.filter((s) => s.body)).toHaveLength(0)
    const events = await t.events(await t.request('POST', `/api/sessions/${session.id}/messages`, { content: 'Quero abrir um café' }))
    expect(events.at(-1)).toMatchObject({ type: 'done', message: { content: 'O furo é o preço.', model: '@openai/conversa-nova' } })
    for (let i = 0; i < 100 && !seen.some((s) => s.body?.response_format); i++) await Bun.sleep(20)
    expect(seen.some((s) => s.body?.response_format)).toBe(true)
    expect(t.fake.calls.slice(local).filter((c) => c.path === '/api/chat')).toHaveLength(0)
    expect(String(seen.find((s) => s.body)?.body?.messages[0]?.content)).not.toContain('roda no computador')
  })

  test('a foto vai para ela, e a pergunta e o cartão dizem isso antes e durante', async () => {
    expect(await t.json<StatusInfo>('GET', '/api/status')).toMatchObject({ eyes: '@openai/conversa-nova' })
    const { session } = await t.json<{ session: { id: string } }>('POST', '/api/sessions', {})
    const local = t.fake.calls.length
    const big = fakeJpeg(IMAGE_SIDE, 720)
    const { id } = (await (await t.send('POST', '/api/imagens', imageUpload(fakeJpeg(IMAGE_SMALL_SIDE, 288), big), { 'content-type': 'application/octet-stream' })).json()) as { id: string }
    await t.events(await t.request('POST', `/api/sessions/${session.id}/messages`, { content: 'O que é isso?', image: id }))
    const sent = JSON.stringify(seen.filter((s) => s.path.endsWith('/chat/completions')).map((s) => s.body))
    // Quem enxerga melhor recebe a maior, e nada passa pelo modelo daqui.
    expect(sent).toContain(`data:image/jpeg;base64,${Buffer.from(big).toString('base64')}`)
    expect(t.fake.calls.slice(local).filter((c) => c.path === '/api/chat')).toHaveLength(0)

    // Quando a ideia de olhar é dela, a pergunta diz para onde a foto vai.
    script.push(() =>
      sse(
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'olhar_camera', arguments: '{}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        '[DONE]',
      ),
    )
    const asking = t.request('POST', `/api/sessions/${session.id}/messages`, { content: 'Será que combina com a festa?' }).then((res) => t.events(res))
    let details: string[] | undefined
    for (let i = 0; i < 200 && !details; i++) {
      const [request] = (await t.json<StatusInfo>('GET', '/api/status')).confirmations
      if (request) {
        details = request.details
        await t.json('POST', `/api/confirmacoes/${request.id}`, { sim: false })
      } else await Bun.sleep(10)
    }
    expect(details).toEqual(['A foto vai para a OpenAI.'])
    await asking
    expect(hands.asked.filter((a) => a.action === 'foto')).toHaveLength(0)

    // No chamado, o cartão diz enquanto a foto está com ela.
    let answer = () => {}
    hold = new Promise((done) => (answer = done))
    const socket = new WebSocket('ws://127.0.0.1:7746/api/companheiro', { headers: { origin: 'http://127.0.0.1:7746' } } as never)
    const cards: { titulo?: string; texto?: string }[] = []
    socket.onmessage = (e) => {
      const m = typeof e.data === 'string' ? JSON.parse(e.data) : null
      if (m?.type === 'cartao') cards.push(m)
    }
    await new Promise((open) => (socket.onopen = open))
    for (const m of [{ type: 'ola' }, { type: 'texto', texto: 'o que é isso aqui?' }]) socket.send(JSON.stringify(m))
    await waitFor(() => cards.at(-1)?.titulo === 'Mostrando a foto para a OpenAI')
    answer()
    await waitFor(() => cards.some((c) => c.texto === 'É um grampeador.'))
    socket.close()
  })

  test('a chave não está no banco, na cópia de segurança nem em rota nenhuma', async () => {
    await t.send('GET', '/api/backup')
    const files = readdirSync(t.dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    expect(files.length).toBeGreaterThan(0)
    for (const f of files) expect(readFileSync(join(f.parentPath, f.name)).includes(KEY)).toBe(false)
    for (const path of ['/api/ias', '/api/settings', '/api/status', '/api/export', '/api/dataset']) expect(await (await t.send('GET', path)).text()).not.toContain(KEY)
    expect(t.logs.join('\n')).not.toContain(KEY)
  })

  test('desconectar apaga a chave e volta para o modelo deste computador', async () => {
    const providers = await t.json<OutsideProvider[]>('DELETE', '/api/ias/openai')
    expect(providers.find((p) => p.id === 'openai')).toMatchObject({ connected: false, keyEnd: '' })
    expect(await t.json<Settings>('GET', '/api/settings')).toMatchObject({ model: FAKE_MODEL })
    expect(await t.json<StatusInfo>('GET', '/api/status')).toMatchObject({ outside: null, modelInstalled: true })
  })
})
