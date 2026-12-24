import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  ConversationsFile,
  Dossier,
  HardwareInfo,
  ImportResult,
  Message,
  ProfileData,
  Session,
  SessionDetail,
  Settings,
  SpeedReport,
  SpeedResult,
  StatusInfo,
} from '../shared/types'
import { createApp, type App } from '../server/app'
import { loadConfig } from '../server/config'
import { DOSSIER_REPLY, FAKE_MODEL, startFakeOllama, type FakeOllama } from './fake-ollama'

const PORT = 7798
const BASE = `http://127.0.0.1:${PORT}`

let app: App
let fake: FakeOllama
let dataDir: string

beforeAll(() => {
  fake = startFakeOllama()
  dataDir = mkdtempSync(join(tmpdir(), 'jarvis-teste-'))
  // A voz aponta para uma pasta vazia: os testes não usam a voz instalada nesta máquina.
  const config = loadConfig({
    JARVIS_PORT: String(PORT),
    JARVIS_DATA_DIR: dataDir,
    OLLAMA_URL: fake.url,
    JARVIS_VOZ_DIR: join(dataDir, 'voz-vazia'),
    JARVIS_ESPERA_DOSSIE_MS: '0',
  })
  app = createApp(config, () => {})
})

afterAll(() => {
  app.close()
  fake.stop()
  rmSync(dataDir, { recursive: true, force: true })
})

/** O app só deixa de responder quando abre uma ligação; nos testes, sempre há resposta. */
async function fetchApp(target: App, req: Request): Promise<Response> {
  const res = await target.fetch(req)
  if (!res) throw new Error('o app não respondeu')
  return res
}

function request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const hasBody = body !== undefined
  return fetchApp(app, 
    new Request(BASE + path, {
      method,
      headers: {
        host: `127.0.0.1:${PORT}`,
        origin: BASE,
        ...(hasBody ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: hasBody ? JSON.stringify(body) : undefined,
    }),
  )
}

async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await request(method, path, body)
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}

function chatMessages(call: FakeOllama['calls'][number] | undefined): { role: string; content: string }[] {
  return (call?.body?.messages as { role: string; content: string }[] | undefined) ?? []
}

async function events(res: Response): Promise<{ type: string; [key: string]: unknown }[]> {
  const text = await res.text()
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { type: string })
    .filter((e) => e.type !== 'ping')
}

async function idle(sessionId: string) {
  for (let i = 0; i < 100; i++) {
    const detail = await json<SessionDetail>('GET', `/api/sessions/${sessionId}`)
    if (!detail.backgroundBusy && !detail.generating) return detail
    await Bun.sleep(20)
  }
  throw new Error('o segundo plano não terminou')
}

describe('segurança', () => {
  test('recusa outro endereço no cabeçalho Host', async () => {
    const res = await request('GET', '/api/status', undefined, { host: 'evil.example:7798' })
    expect(res.status).toBe(421)
  })

  test('recusa mudança sem origem ou de outra origem', async () => {
    const semOrigem = await fetchApp(app, 
      new Request(`${BASE}/api/sessions`, {
        method: 'POST',
        headers: { host: `127.0.0.1:${PORT}`, 'content-type': 'application/json' },
        body: '{}',
      }),
    )
    expect(semOrigem.status).toBe(403)
    const outra = await request('POST', '/api/sessions', {}, { origin: 'https://evil.example' })
    expect(outra.status).toBe(403)
    const crossSite = await request('POST', '/api/sessions', {}, { 'sec-fetch-site': 'cross-site' })
    expect(crossSite.status).toBe(403)
  })

  test('exige JSON em quem muda dados', async () => {
    const res = await request('POST', '/api/sessions', {}, { 'content-type': 'text/plain' })
    expect(res.status).toBe(415)
  })

  test('manda a política de conteúdo em toda resposta', async () => {
    const res = await request('GET', '/api/health')
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'")
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    const negado = await request('GET', '/api/status', undefined, { host: 'evil.example' })
    expect(negado.headers.get('content-security-policy')).toBeTruthy()
  })

  test('id que não é UUID nem chega ao banco', async () => {
    const res = await request('GET', '/api/sessions/1%20OR%201=1')
    expect(res.status).toBe(404)
  })

  test('não serve arquivos fora da pasta da interface', async () => {
    const res = await request('GET', '/%2e%2e/%2e%2e/package.json')
    expect(await res.text()).not.toContain('"dependencies"')
  })
})

describe('ajustes', () => {
  test('começa sem modelo e com o Ollama no ar', async () => {
    const status = await json<StatusInfo>('GET', '/api/status')
    expect(status.ollama.up).toBe(true)
    expect(status.settings.model).toBeNull()
  })

  test('aceita só modelo instalado e tamanhos de memória válidos', async () => {
    expect((await request('PATCH', '/api/settings', { model: 'inexistente:7b' })).status).toBe(400)
    expect((await request('PATCH', '/api/settings', { numCtx: 1234 })).status).toBe(400)
    const settings = await json<Settings>('PATCH', '/api/settings', { model: FAKE_MODEL, userName: 'Cauã', setupDone: true })
    expect(settings.model).toBe(FAKE_MODEL)
    expect(settings.userName).toBe('Cauã')
  })

  test('o nome do assistente é escolhido, validado e volta ao padrão quando fica vazio', async () => {
    expect((await json<Settings>('PATCH', '/api/settings', { assistantName: '  Sexta-feira ' })).assistantName).toBe('Sexta-feira')
    expect((await request('PATCH', '/api/settings', { assistantName: '<script>' })).status).toBe(400)
    expect((await request('PATCH', '/api/settings', { assistantName: 'x'.repeat(41) })).status).toBe(413)
    expect((await json<Settings>('PATCH', '/api/settings', { assistantName: '' })).assistantName).toBe('JARVIS')
    await json('PATCH', '/api/settings', { assistantName: 'Sexta-feira' })
  })

  test('a medição sem placa NVIDIA usa a memória da tabela', async () => {
    const result = await json<{ numCtx: number; onGpu: string }>('POST', '/api/setup/tune', { model: FAKE_MODEL })
    expect(result.numCtx).toBeGreaterThan(0)
    expect(['total', 'parcial', 'nenhum']).toContain(result.onGpu)
    // Pergunta ao Windows quais são as peças: com o PC ocupado, demora.
  }, 20_000)

  test('as peças do computador vêm completas', async () => {
    const hw = await json<HardwareInfo>('GET', '/api/hardware')
    expect(hw.cpu.threads).toBeGreaterThan(0)
    expect(hw.ramGb).toBeGreaterThan(0)
    expect(hw.freeRamGb).toBeGreaterThanOrEqual(0)
    expect(Array.isArray(hw.gpus)).toBe(true)
    expect(hw.tier.model).toBeTruthy()
  }, 20_000)

  test('o teste de velocidade mede os modelos instalados e guarda a recomendação', async () => {
    const from = fake.calls.length
    const stream = await events(await request('POST', '/api/setup/speed', {}))
    // A pergunta continua a conversa já lida: o Qwen3.5 só reaproveita a leitura assim.
    const [warm = [], asked = []] = fake.calls.slice(from).flatMap((c) => (c.path === '/api/chat' ? [c.body?.messages as { role: string }[]] : []))
    expect(warm.at(-1)?.role).toBe('assistant')
    expect(asked.slice(0, warm.length)).toEqual(warm)
    expect(asked).toHaveLength(warm.length + 1)
    expect(stream[0]).toMatchObject({ type: 'start', model: FAKE_MODEL, index: 0, total: 1 })
    const result = stream.find((e) => e.type === 'result') as unknown as { result: SpeedResult }
    expect(result.result.ok).toBe(true)
    expect(result.result.wordsPerSecond).toBeGreaterThan(0)
    expect(result.result.firstWordSeconds).not.toBeNull()
    const done = stream.at(-1) as unknown as { type: string; report: SpeedReport }
    expect(done.type).toBe('done')
    expect(done.report.recommended).toBe(FAKE_MODEL)
    expect((await json<Settings>('GET', '/api/settings')).speed?.recommended).toBe(FAKE_MODEL)
    expect((await request('POST', '/api/setup/speed', { models: ['nao:existe'] })).status).toBe(400)
    // Lê as peças do computador de verdade, e com ele ocupado isso passa de 5 s.
  }, 20_000)

  test('ajustes da voz são conferidos', async () => {
    const saved = await json<Settings>('PATCH', '/api/settings', { voice: { voice: 'anna', speed: 1.15, mode: 'aperte' } })
    expect(saved.voice).toEqual({ voice: 'anna', speed: 1.15, mode: 'aperte' })
    expect((await request('PATCH', '/api/settings', { voice: { speed: 2 } })).status).toBe(400)
    expect((await request('PATCH', '/api/settings', { voice: { voice: 'outra' } })).status).toBe(400)
    expect((await request('PATCH', '/api/settings', { voice: 'x' })).status).toBe(400)
    await json('PATCH', '/api/settings', { voice: { mode: 'maos-livres' } })
  })

  test('sem a voz instalada, ela aparece como faltando e a ligação é recusada', async () => {
    const status = await json<{ missing: string[]; installing: boolean }>('GET', '/api/voz')
    expect(status.missing).toEqual(['programas', 'voz', 'reconhecimento'])
    expect(status.installing).toBe(false)
    expect((await json<StatusInfo>('GET', '/api/status')).voiceInstalled).toBe(false)
    const session = (await json<SessionDetail>('POST', '/api/sessions', { kind: 'ideia' })).session
    const open = (origin: string | null, sessao = session.id) =>
      fetchApp(
        app,
        new Request(`${BASE}/api/ligacao?sessao=${sessao}`, {
          headers: { host: `127.0.0.1:${PORT}`, upgrade: 'websocket', connection: 'Upgrade', ...(origin ? { origin } : {}) },
        }),
      )
    expect((await open(null)).status).toBe(403)
    expect((await open('http://evil.example')).status).toBe(403)
    expect((await open(BASE, 'nao-existe')).status).toBe(404)
    expect((await open(BASE)).status).toBe(409)
    expect((await request('POST', '/api/voz/amostra', {})).status).toBe(409)
    await request('DELETE', `/api/sessions/${session.id}`)
  })

  test('não baixa modelo fora da lista recomendada', async () => {
    expect((await request('POST', '/api/setup/pull', { model: 'qualquer:1b' })).status).toBe(400)
  })
})

describe('conversa', () => {
  let session: Session

  test('cria a sessão e responde em stream', async () => {
    session = (await json<SessionDetail>('POST', '/api/sessions', { kind: 'ideia' })).session
    const stream = await events(
      await request('POST', `/api/sessions/${session.id}/messages`, { content: 'Quero abrir um negócio. Tenho 6 meses de reserva.', depth: 'rapido' }),
    )
    expect(stream[0]?.type).toBe('start')
    expect(stream.filter((e) => e.type === 'content').length).toBeGreaterThan(0)
    const done = stream.at(-1) as { type: string; message: Message }
    expect(done.type).toBe('done')
    expect(done.message.content).toBe('Entendi. Qual é o seu destino?')
    expect(done.message.seq).toBe(2)
  })

  test('manda o contexto e a amostragem certos ao modelo', () => {
    const call = fake.calls.findLast((c) => c.path === '/api/chat' && !c.body?.format)
    const options = call?.body?.options as Record<string, number>
    expect(options.num_ctx).toBeGreaterThan(0)
    expect(options.num_predict).toBe(2048)
    expect(call?.body?.think).toBe(false)
    const system = chatMessages(call)[0]
    expect(system?.role).toBe('system')
    expect(system?.content).toContain('Comece pelo furo')
    expect(system?.content).toContain('Cauã')
    expect(system?.content).toContain('Você se chama Sexta-feira')
  })

  test('atualiza o dossiê sem aceitar fato dito só pelo JARVIS', async () => {
    const detail = await idle(session.id)
    expect(detail.dossier.idea?.text).toBe('Um app de teste')
    expect(detail.dossier.destination).toBeNull()
    expect(detail.dossier.facts.map((f) => f.text)).toEqual(['Tem 6 meses de reserva'])
    expect(detail.dossier.paths[0]?.status).toBe('em-analise')
    expect(detail.session.title).toBe('Ideia de teste')
    expect(detail.session.phase).toBe('destino')
  })

  test('profundo liga o pensamento e guarda o raciocínio', async () => {
    const stream = await events(await request('POST', `/api/sessions/${session.id}/messages`, { content: 'Pense mais', depth: 'profundo' }))
    expect(stream.some((e) => e.type === 'thinking')).toBe(true)
    const done = stream.at(-1) as unknown as { message: Message }
    expect(done.message.thinking).toBe('Pensando no assunto.')
    expect(done.message.depth).toBe('profundo')
    await idle(session.id)
  })

  test('ação rápida vira instrução completa para o modelo', async () => {
    await events(await request('POST', `/api/sessions/${session.id}/messages`, { action: 'atacar', depth: 'rapido' }))
    const call = fake.calls.findLast((c) => c.path === '/api/chat' && !c.body?.format)
    const last = chatMessages(call).at(-1)
    expect(last?.content).toContain('pré-mortem')
    const detail = await idle(session.id)
    expect(detail.messages.findLast((m) => m.role === 'user')?.content).toBe('Atacar a ideia')
  })

  test('uma resposta por vez e Parar interrompe o modelo', async () => {
    const pending = request('POST', `/api/sessions/${session.id}/messages`, { content: 'Responda devagar', depth: 'rapido' })
    const res = await pending
    const reader = res.body!.getReader()
    await reader.read()
    expect((await request('POST', `/api/sessions/${session.id}/messages`, { content: 'outra', depth: 'rapido' })).status).toBe(409)
    await Bun.sleep(120)
    await json('POST', `/api/sessions/${session.id}/stop`, {})
    let text = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      text += new TextDecoder().decode(value)
    }
    const last = JSON.parse(text.trim().split('\n').at(-1) as string) as { type: string; message?: Message }
    expect(last.type).toBe('done')
    expect(last.message?.interrupted).toBe(true)
    await Bun.sleep(100)
    expect(fake.aborted()).toBeGreaterThan(0)
    await idle(session.id)
  })

  test('editar a última mensagem refaz a resposta', async () => {
    await events(await request('POST', `/api/sessions/${session.id}/edit-last`, { content: 'Texto corrigido', depth: 'rapido' }))
    const detail = await idle(session.id)
    expect(detail.messages.findLast((m) => m.role === 'user')?.content).toBe('Texto corrigido')
    expect(detail.messages.at(-1)?.role).toBe('assistant')
  })

  test('refazer troca a última resposta', async () => {
    const before = await json<SessionDetail>('GET', `/api/sessions/${session.id}`)
    const stream = await events(await request('POST', `/api/sessions/${session.id}/regenerate`, { depth: 'rapido' }))
    const done = stream.at(-1) as unknown as { message: Message }
    expect(done.message.seq).toBe(before.messages.at(-1)?.seq as number)
    const after = await idle(session.id)
    expect(after.messages.length).toBe(before.messages.length)
  })

  test('avaliação e correção viram dados de treino', async () => {
    const detail = await json<SessionDetail>('GET', `/api/sessions/${session.id}`)
    const reply = detail.messages.at(-1) as Message
    await json('PATCH', `/api/messages/${reply.id}`, { rating: -1, correction: 'Assim seria melhor.' })
    const user = detail.messages.find((m) => m.role === 'user') as Message
    expect((await request('PATCH', `/api/messages/${user.id}`, { rating: 1 })).status).toBe(400)
    const dataset = await (await request('GET', '/api/dataset')).text()
    const lines = dataset.trim().split('\n').map((l) => JSON.parse(l) as { tipo: string; chosen?: string })
    expect(lines.some((l) => l.tipo === 'preferencia' && l.chosen === 'Assim seria melhor.')).toBe(true)
  })

  test('edições no dossiê sobrevivem à próxima extração', async () => {
    let dossier = await json<Dossier>('GET', `/api/sessions/${session.id}/dossier`)
    const fact = dossier.facts[0]!
    dossier = await json<Dossier>('PATCH', `/api/sessions/${session.id}/dossier`, { op: 'edit', section: 'facts', id: fact.id, text: 'Tem 8 meses de reserva' })
    const path = dossier.paths[0]!
    dossier = await json<Dossier>('PATCH', `/api/sessions/${session.id}/dossier`, { op: 'remove', section: 'paths', id: path.id })
    dossier = await json<Dossier>('PATCH', `/api/sessions/${session.id}/dossier`, { op: 'add', section: 'destination', text: 'Viver disso em 12 meses' })
    expect((await request('PATCH', `/api/sessions/${session.id}/dossier`, { op: 'add', section: 'constructor', text: 'x' })).status).toBe(400)

    await json('POST', `/api/sessions/${session.id}/dossier/refresh`, {})
    const after = (await idle(session.id)).dossier
    expect(after.facts.map((f) => f.text)).toContain('Tem 8 meses de reserva')
    expect(after.facts.map((f) => f.text)).not.toContain('Tem 6 meses de reserva')
    expect(after.paths).toHaveLength(0)
    expect(after.destination?.text).toBe('Viver disso em 12 meses')
  })

  test('o título fica e toda atualização do dossiê avisa quando termina', async () => {
    const res = await request('GET', '/api/events')
    const reader = res.body!.getReader()
    const original = DOSSIER_REPLY.titulo
    DOSSIER_REPLY.titulo = 'Título que não deve entrar'
    try {
      await json('POST', `/api/sessions/${session.id}/dossier/refresh`, {})
      const detail = await idle(session.id)
      expect(detail.session.title).toBe('Ideia de teste')
      expect(detail.dossierUpdating).toBe(false)
    } finally {
      DOSSIER_REPLY.titulo = original
    }
    const decoder = new TextDecoder()
    let buffer = ''
    let states: string[] = []
    while (states.at(-1) !== 'pronto' && states.at(-1) !== 'erro') {
      const next = await Promise.race([reader.read(), Bun.sleep(1000).then(() => null)])
      if (!next || next.done) break
      buffer += decoder.decode(next.value)
      states = buffer
        .split('\n\n')
        .filter((block) => block.startsWith('data: '))
        .map((block) => JSON.parse(block.slice(6)) as { type: string; sessionId?: string; state?: string })
        .filter((event) => event.type === 'dossier-status' && event.sessionId === session.id)
        .map((event) => event.state as string)
    }
    await reader.cancel()
    expect(states).toEqual(['atualizando', 'pronto'])
  })

  test('encerrar escreve o documento e fecha a sessão', async () => {
    const stream = await events(await request('POST', `/api/sessions/${session.id}/conclude`, {}))
    const done = stream.at(-1) as { type: string; session: Session; document: { content: string } | null }
    expect(done.type).toBe('done')
    expect(done.session.status).toBe('concluida')
    expect(done.document?.content).toBe('Entendi. Qual é o seu destino?')
    expect((await request('POST', `/api/sessions/${session.id}/messages`, { content: 'oi', depth: 'rapido' })).status).toBe(409)
    const reopened = await json<Session>('POST', `/api/sessions/${session.id}/reopen`, {})
    expect(reopened.status).toBe('ativa')
  })

  test('exporta a sessão em Markdown', async () => {
    const res = await request('GET', `/api/sessions/${session.id}/export`)
    expect(res.headers.get('content-disposition')).toContain('ideia-de-teste.md')
    const text = await res.text()
    expect(text).toContain('# Ideia de teste')
    expect(text).toContain('## Conversa')
  })

  test('busca encontra pelo conteúdo da conversa', async () => {
    const found = await json<Session[]>('GET', `/api/sessions?q=${encodeURIComponent('corrigido')}`)
    expect(found.map((s) => s.id)).toContain(session.id)
    for (const q of ['TEXTO CORRIGÍDO', 'idéia de TESTE']) {
      const folded = await json<Session[]>('GET', `/api/sessions?q=${encodeURIComponent(q)}`)
      expect(folded.map((s) => s.id)).toContain(session.id)
    }
    const none = await json<Session[]>('GET', `/api/sessions?q=${encodeURIComponent('100%_')}`)
    expect(none).toHaveLength(0)
  })
})

describe('perfil', () => {
  test('a apresentação propõe só o que a pessoa disse', async () => {
    const detail = await json<SessionDetail>('POST', '/api/sessions', { kind: 'apresentacao' })
    expect(detail.messages[0]?.role).toBe('assistant')
    expect(detail.messages[0]?.content).toContain('Cauã')
    for (const content of ['Decido com planilha.', 'Só arrisco o que posso perder.', 'Travo com opções demais.']) {
      await events(await request('POST', `/api/sessions/${detail.session.id}/messages`, { content, depth: 'rapido' }))
    }
    await idle(detail.session.id)
    const profile = await json<ProfileData>('GET', '/api/profile')
    // Só as propostas desta sessão: na apresentação, a fala 1 é do JARVIS.
    const proposed = profile.items.filter((i) => i.status === 'proposto' && i.sourceSessionId === detail.session.id).map((i) => i.text)
    expect(proposed).toContain('Você decide com números na mesa')
    expect(proposed).not.toContain('Observação que cita o JARVIS')
  })

  test('aprovar, descartar, escrever e apagar', async () => {
    const profile = await json<ProfileData>('GET', '/api/profile')
    const item = profile.items.find((i) => i.status === 'proposto')!
    await json('PATCH', `/api/profile/${item.id}`, { status: 'aprovado', text: 'Você decide com números' })
    const added = await json<{ id: string }>('POST', '/api/profile', { kind: 'valores', text: 'Você valoriza tempo livre' })
    await json('DELETE', `/api/profile/${added.id}`)
    const after = await json<ProfileData>('GET', '/api/profile')
    expect(after.items.find((i) => i.id === item.id)?.status).toBe('aprovado')
    expect(after.items.some((i) => i.id === added.id)).toBe(false)
    expect((await request('PATCH', `/api/profile/${item.id}`, { status: 'proposto' })).status).toBe(400)
  })
})

describe('dados', () => {
  test('backup e restauração devolvem tudo como estava', async () => {
    const backup = await (await request('GET', '/api/backup')).arrayBuffer()
    const before = await json<Session[]>('GET', '/api/sessions')
    const victim = before[0]!
    await json('DELETE', `/api/sessions/${victim.id}`)
    expect((await request('GET', `/api/sessions/${victim.id}`)).status).toBe(404)

    const restored = await fetchApp(app, 
      new Request(`${BASE}/api/restore`, {
        method: 'POST',
        headers: {
          host: `127.0.0.1:${PORT}`,
          origin: BASE,
          'content-type': 'application/octet-stream',
          'content-length': String(backup.byteLength),
        },
        body: backup,
      }),
    )
    expect(restored.status).toBe(200)
    const after = await json<Session[]>('GET', '/api/sessions')
    expect(after.map((s) => s.id).sort()).toEqual(before.map((s) => s.id).sort())
  })

  test('recusa arquivo que não é backup', async () => {
    const junk = new Uint8Array(4096).fill(7)
    const res = await fetchApp(app, 
      new Request(`${BASE}/api/restore`, {
        method: 'POST',
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, 'content-type': 'application/octet-stream', 'content-length': '4096' },
        body: junk,
      }),
    )
    expect(res.status).toBe(400)
    expect((await json<Session[]>('GET', '/api/sessions')).length).toBeGreaterThan(0)
  })
})

describe('exportar e importar conversas', () => {
  // Um segundo JARVIS, vazio, como o de outro computador.
  const OTHER_PORT = 7797
  const OTHER = `http://127.0.0.1:${OTHER_PORT}`
  let other: App
  let otherDir: string

  beforeAll(() => {
    otherDir = mkdtempSync(join(tmpdir(), 'jarvis-outro-'))
    const config = loadConfig({
      JARVIS_PORT: String(OTHER_PORT),
      JARVIS_DATA_DIR: otherDir,
      OLLAMA_URL: fake.url,
      JARVIS_VOZ_DIR: join(otherDir, 'voz-vazia'),
      JARVIS_ESPERA_DOSSIE_MS: '0',
    })
    other = createApp(config, () => {})
  })

  afterAll(() => {
    other.close()
    rmSync(otherDir, { recursive: true, force: true })
  })

  function inOther(method: string, path: string, body?: string, headers: Record<string, string> = {}) {
    return fetchApp(
      other,
      new Request(OTHER + path, {
        method,
        headers: {
          host: `127.0.0.1:${OTHER_PORT}`,
          origin: OTHER,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body,
      }),
    )
  }

  async function otherJson<T>(path: string): Promise<T> {
    return (await (await inOther('GET', path)).json()) as T
  }

  async function importInOther(file: unknown): Promise<ImportResult> {
    const res = await inOther('POST', '/api/import', JSON.stringify(file))
    if (!res.ok) throw new Error(`importar -> ${res.status} ${await res.text()}`)
    return (await res.json()) as ImportResult
  }

  const message = (seq: number, role = 'user', content = 'Uma ideia') => ({ seq, role, content, createdAt: '2026-12-21T10:00:00.000Z' })
  const session = (messages: unknown[]) => ({
    id: Bun.randomUUIDv7(),
    kind: 'ideia',
    status: 'ativa',
    createdAt: '2026-12-21T10:00:00.000Z',
    messages,
  })

  test('leva as conversas para outro JARVIS sem perder nada', async () => {
    const res = await request('GET', '/api/export')
    expect(res.headers.get('content-disposition')).toMatch(/conversas-jarvis-\d{4}-\d{2}-\d{2}\.json/)
    const file = (await res.json()) as ConversationsFile
    expect(file.format).toBe('jarvis-conversas')
    const here = (await json<Session[]>('GET', '/api/sessions')).filter((s) => s.messageCount > 0)
    expect(here.length).toBeGreaterThan(0)
    expect(file.sessions.map((s) => s.id).sort()).toEqual(here.map((s) => s.id).sort())
    // Avaliação, correção e documento de consenso vão junto.
    expect(file.sessions.some((s) => s.messages.some((m) => m.correction))).toBe(true)
    expect(file.sessions.some((s) => s.documents.length > 0)).toBe(true)

    expect(await importInOther(file)).toEqual({ imported: here.length, copies: 0, skipped: 0 })
    const withoutIds = (m: Message) => ({ ...m, id: '', sessionId: '' })
    for (const s of here) {
      const mine = await json<SessionDetail>('GET', `/api/sessions/${s.id}`)
      const theirs = await otherJson<SessionDetail>(`/api/sessions/${s.id}`)
      expect(theirs.messages.map(withoutIds)).toEqual(mine.messages.map(withoutIds))
      expect(theirs.dossier).toEqual(mine.dossier)
      expect(theirs.document?.content).toEqual(mine.document?.content)
      const { title, status, phase, createdAt, updatedAt, kind } = mine.session
      expect(theirs.session).toMatchObject({ title, status, phase, createdAt, updatedAt, kind })
    }

    // De novo, o mesmo arquivo: nada entra duas vezes.
    expect(await importInOther(file)).toEqual({ imported: 0, copies: 0, skipped: here.length })
  })

  test('conversa que mudou entra como cópia, e a que já estava fica igual', async () => {
    const source = (await json<Session[]>('GET', '/api/sessions')).find((s) => s.messageCount > 1) as Session
    const res = await request('GET', `/api/export?session=${source.id}`)
    expect(res.headers.get('content-disposition')).toContain('conversa-')
    const file = (await res.json()) as ConversationsFile
    expect(file.sessions).toHaveLength(1)
    const changed = structuredClone(file)
    const last = changed.sessions[0]?.messages.at(-1)
    if (!last) throw new Error('a conversa exportada veio sem falas')
    last.content += ' E mais uma coisa.'

    expect(await importInOther(changed)).toEqual({ imported: 0, copies: 1, skipped: 0 })
    const copy = (await otherJson<Session[]>('/api/sessions')).find((s) => s.title.endsWith('(importada)'))
    expect(copy?.id).toBeDefined()
    expect(copy?.id).not.toBe(source.id)
    const kept = await otherJson<SessionDetail>(`/api/sessions/${source.id}`)
    expect(kept.messages.at(-1)?.content.endsWith('E mais uma coisa.')).toBe(false)
    // A cópia já está lá: importar de novo não cria outra.
    expect(await importInOther(changed)).toEqual({ imported: 0, copies: 0, skipped: 1 })
  })

  test('recusa arquivo errado sem gravar nada', async () => {
    const before = (await otherJson<Session[]>('/api/sessions')).length
    const cases: [unknown, string][] = [
      [{ format: 'outra-coisa', version: 1, sessions: [] }, 'não é uma exportação'],
      [{ format: 'jarvis-conversas', version: 2, sessions: [] }, 'JARVIS mais novo'],
      [{ format: 'jarvis-conversas', version: 1, sessions: [session([message(1, 'sistema')])] }, 'conversa 1, fala 1, campo role'],
      // A primeira conversa está certa, a segunda não: nenhuma das duas entra.
      [{ format: 'jarvis-conversas', version: 1, sessions: [session([message(1)]), session([message(2), message(1)])] }, 'conversa 2, as falas estão fora de ordem'],
    ]
    for (const [file, reason] of cases) {
      const res = await inOther('POST', '/api/import', JSON.stringify(file))
      expect(res.status).toBe(400)
      expect(((await res.json()) as { error: string }).error).toContain(reason)
    }
    const broken = await inOther('POST', '/api/import', '{"format": "jarvis-con')
    expect(broken.status).toBe(400)
    expect(((await broken.json()) as { error: string }).error).toBe('Este arquivo não é uma exportação de conversas do JARVIS.')
    expect((await inOther('POST', '/api/import', '{}', { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await inOther('POST', '/api/import', '{}', { origin: 'http://evil.example' })).status).toBe(403)
    expect((await otherJson<Session[]>('/api/sessions')).length).toBe(before)
  })

  test('exportar uma conversa que não existe dá 404', async () => {
    expect((await request('GET', `/api/export?session=${Bun.randomUUIDv7()}`)).status).toBe(404)
  })
})

describe('Ollama fora do ar', () => {
  // Sem o Ollama, a mensagem é recusada antes de ser gravada e a interface devolve o
  // texto para a caixa; se ele cai no meio, a mensagem fica e o erro aparece na conversa.
  test('recusa com aviso claro, e no meio da resposta guarda a mensagem', async () => {
    let fakeOllama = startFakeOllama()
    const ollamaPort = Number(new URL(fakeOllama.url).port)
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-sem-ollama-'))
    const port = 7797
    const base = `http://127.0.0.1:${port}`
    const local = createApp(loadConfig({ JARVIS_PORT: String(port), JARVIS_DATA_DIR: dir, OLLAMA_URL: fakeOllama.url }), () => {})
    const call = (method: string, path: string, body?: unknown) =>
      fetchApp(local, 
        new Request(base + path, {
          method,
          headers: { host: `127.0.0.1:${port}`, origin: base, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      )
    const detailOf = async (id: string) => (await (await call('GET', `/api/sessions/${id}`)).json()) as SessionDetail
    try {
      expect((await call('PATCH', '/api/settings', { model: FAKE_MODEL, setupDone: true })).status).toBe(200)
      const cold = ((await (await call('POST', '/api/sessions', { kind: 'ideia' })).json()) as SessionDetail).session
      const warm = ((await (await call('POST', '/api/sessions', { kind: 'ideia' })).json()) as SessionDetail).session
      fakeOllama.stop()

      const status = (await (await call('GET', '/api/status')).json()) as StatusInfo
      expect(status.ollama.up).toBe(false)

      // Fora do ar desde o início: recusa antes de gravar.
      const refused = await call('POST', `/api/sessions/${cold.id}/messages`, { content: 'Outra ideia', depth: 'rapido' })
      expect(refused.status).toBe(503)
      expect(((await refused.json()) as { error: string }).error).toContain('Ollama')
      expect((await detailOf(cold.id)).messages).toHaveLength(0)
      expect((await detailOf(cold.id)).generating).toBe(false)

      // Com o Ollama de volta, uma troca normal; depois ele cai e a resposta seguinte falha no meio.
      fakeOllama = startFakeOllama(ollamaPort)
      await events(await call('POST', `/api/sessions/${warm.id}/messages`, { content: 'Primeira', depth: 'rapido' }))
      for (let i = 0; i < 100 && (await detailOf(warm.id)).backgroundBusy; i++) await Bun.sleep(20)
      fakeOllama.stop()

      const res = await call('POST', `/api/sessions/${warm.id}/messages`, { content: 'Uma ideia que não pode sumir', depth: 'rapido' })
      expect(res.status).toBe(200)
      const stream = await events(res)
      expect(stream[0]?.type).toBe('start')
      expect(String(stream.find((e) => e.type === 'error')?.message)).toContain('Ollama')
      const detail = await detailOf(warm.id)
      expect(detail.messages.map((m) => m.content)).toContain('Uma ideia que não pode sumir')
      expect(detail.generating).toBe(false)
    } finally {
      local.close()
      fakeOllama.stop()
      rmSync(dir, { recursive: true, force: true })
    }
    // O Windows leva até 2 s para recusar cada conexão, e mais com o computador ocupado.
  }, 15_000)
})
