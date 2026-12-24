import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SETTINGS, Repo } from '../server/db/repo'
import { openDatabase } from '../server/db/database'
import { Companion, parseCompanionMessage, thinkingTitle, type Card, type ToCompanion } from '../server/desktop/companheiro'
import type { Confirmations } from '../server/desktop/confirmacao'
import { Engine } from '../server/jarvis/engine'
import { Ollama } from '../server/llm/ollama'
import type { VoiceService } from '../server/voz/servico'
import type { StatusInfo } from '../shared/types'
import { startTestApp } from './app-de-teste'
import { FAKE_MODEL, startFakeOllama, type FakeOllama } from './fake-ollama'
import { FakeHands, fakeActions, fakeReminders, noEyes } from './maos-de-mentira'
import { StubVoice, waitFor } from './voz-de-mentira'

// Chamar sem abrir a janela: o programa da bandeja de um lado, a conversa do outro, com a voz
// e as mãos de mentira.

type CardMessage = Omit<Partial<Card>, 'estado'> & { type: 'cartao'; estado: string }

describe('chamado sem janela', () => {
  let fake: FakeOllama
  let dir: string
  let db: ReturnType<typeof openDatabase>
  let repo: Repo
  let engine: Engine
  let confirmations: Confirmations
  let hands: FakeHands
  let events: ReturnType<typeof fakeActions>['events']
  let reminders: ReturnType<typeof fakeReminders>
  /** O relógio dos lembretes. Nulo: o de verdade. */
  let clock: Date | null = null
  let voice: StubVoice
  let tray: Companion
  let sent: ToCompanion[]
  let spoken: number
  let busy: boolean

  beforeAll(() => {
    fake = startFakeOllama()
    dir = mkdtempSync(join(tmpdir(), 'jarvis-bandeja-'))
    db = openDatabase(join(dir, 'jarvis.db'), join(dir, 'backups'))
    repo = new Repo(db)
    hands = new FakeHands(join(dir, 'casa'))
    const a = fakeActions(hands, {}, undefined, fakeReminders(() => clock ?? new Date()))
    confirmations = a.confirmations
    events = a.events
    reminders = a.reminders
    engine = new Engine({ repo: () => repo, eyes: noEyes, models: new Ollama(fake.url), events, actions: a.actions, keepAlive: '1m' })
  })
  afterEach(() => tray.end())
  afterAll(() => {
    engine.stopAll()
    db.close()
    fake.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  function start({ byName = false, installed = true } = {}) {
    repo.updateSettings({ model: FAKE_MODEL, numCtx: 8192, setupDone: true, companion: { ...DEFAULT_SETTINGS.companion, answerByName: byName } })
    voice = new StubVoice()
    voice.installed = installed
    sent = []
    // Cada conversa conta as frases do começo.
    done.clear()
    spoken = 0
    busy = false
    tray = new Companion({
      engine,
      repo: () => repo,
      events,
      confirmations,
      voice: voice as unknown as VoiceService,
      reminders,
      prepare: () => {},
      busy: () => busy,
      windowCall: () => null,
      handsOn: () => true,
      quietly: () => Promise.resolve(null),
      send: (m) => sent.push(m),
      sendAudio: () => spoken++,
      log: () => {},
    })
    tray.onMessage({ type: 'ola' })
  }
  const cards = () => sent.filter((m) => m.type === 'cartao') as CardMessage[]
  const card = () => cards().at(-1)
  const microphones = () => sent.filter((m) => m.type === 'microfone').map((m) => (m as { modo: string }).modo)
  const count = (type: string) => sent.filter((m) => m.type === type).length
  const done = new Set<number>()
  /** O programa tocou tudo o que chegou até agora. */
  function play() {
    for (const m of sent) {
      if (m.type !== 'fala-fim' || done.has(m.id)) continue
      done.add(m.id)
      tray.onMessage({ type: 'tocando', id: m.id })
      tray.onMessage({ type: 'tocou', id: m.id })
    }
  }
  async function played(check: () => boolean) {
    await waitFor(() => {
      play()
      return check()
    })
  }

  test('pelo atalho: abre o microfone, ouve, responde em voz alta e espera mais', async () => {
    start()
    expect(sent[0]).toMatchObject({ type: 'config', vozInstalada: true, atenderPeloNome: false, atalho: 'Ctrl+Alt+J' })
    expect(microphones()).toEqual([])
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    // O que a pessoa diz enquanto o reconhecimento carrega fica guardado, e na ordem.
    tray.onAudio(new Uint8Array(640))
    tray.onAudio(new Uint8Array(640))
    expect(microphones()).toEqual(['conversa'])
    expect(count('som')).toBe(1)
    await waitFor(() => voice.heard === 2)
    await waitFor(() => card()?.titulo === 'Pode falar')
    expect(card()).toMatchObject({ estado: 'ouvindo', some: 9 })
    expect(voice.started[0]).toBe(false)

    fake.replies.push('Boa ideia, e barata. Quantas horas por semana você tem?')
    voice.say('Pensei em dar aula de violão.')
    await waitFor(() => voice.spoken().length >= 2)
    await waitFor(() => card()?.pedido === 'Pensei em dar aula de violão.')
    expect(spoken).toBeGreaterThan(0)
    await played(() => card()?.titulo === 'Pode continuar')
    // Terminou em pergunta: dá mais tempo para a pessoa responder.
    expect(card()).toMatchObject({ estado: 'ouvindo', some: 14, texto: 'Boa ideia, e barata. Quantas horas por semana você tem?' })
  })

  test('a resposta que fica pronta antes da voz aparece na hora e é dita quando ela carrega', async () => {
    start()
    let loaded = () => {}
    voice.speech = new Promise((ok) => (loaded = ok))
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    await waitFor(() => card()?.titulo === 'Pode falar')
    voice.say('que horas são?')
    await waitFor(() => /\d/.test(card()?.texto ?? '') && card()?.estado === 'falando')
    expect(voice.spoken()).toHaveLength(0)
    loaded()
    await waitFor(() => voice.spoken().length === 1)
    await played(() => card()?.titulo === 'Pode continuar')

    // Se a pessoa segue falando antes de a voz chegar, o que ela já leu não é dito depois.
    tray.onMessage({ type: 'fechar' })
    await waitFor(() => card()?.estado === 'oculto')
    voice.sent = []
    voice.speech = new Promise((ok) => (loaded = ok))
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    await waitFor(() => card()?.titulo === 'Pode falar')
    voice.say('que horas são?')
    await waitFor(() => card()?.estado === 'falando')
    voice.say('que dia é hoje?')
    await waitFor(() => (card()?.texto ?? '').startsWith('Hoje é'))
    loaded()
    await waitFor(() => voice.spoken().length === 1)
    expect(String(voice.spoken()[0]?.texto)).toStartWith('Hoje é')
    const stored = repo.listMessages(repo.quickSession().id).slice(-4)
    expect(stored.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })

  test('dizer só o nome no meio da resposta pede a palavra; antes dela, não atrapalha', async () => {
    start()
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    await waitFor(() => card()?.titulo === 'Pode falar')
    fake.replies.push('Primeiro ponto, com calma. Segundo ponto, também com calma.')
    voice.say('Me conta os pontos.')
    await waitFor(() => voice.spoken().length >= 1)
    // Ainda não começou a falar: "Jarvis?" é só pressa.
    voice.say('Cheves.')
    await Bun.sleep(80)
    expect(count('calar')).toBe(0)
    tray.onMessage({ type: 'tocando', id: voice.spoken()[0]?.id as number })
    voice.say('Jervich.')
    await waitFor(() => count('calar') === 1)
    await waitFor(() => card()?.titulo === 'Pode falar')
    expect(count('som')).toBe(2)
    expect(card()).toMatchObject({ estado: 'ouvindo', pedido: '' })
    expect(repo.listMessages(repo.quickSession().id).findLast((m) => m.role === 'user')?.content).toBe('Me conta os pontos.')
  })

  test('o atalho de novo corta a resposta; parado, fecha tudo', async () => {
    start()
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    await waitFor(() => card()?.titulo === 'Pode falar')
    fake.replies.push('Primeiro ponto, com calma. Segundo ponto, também com calma.')
    voice.say('Me conta os pontos.')
    await waitFor(() => voice.spoken().length >= 1)
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    await waitFor(() => count('calar') === 1)
    await waitFor(() => card()?.estado === 'ouvindo')
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    await waitFor(() => card()?.estado === 'oculto')
    expect(microphones()).toEqual(['conversa', 'fechado'])
    expect(tray.status().listening).toBe(false)
  })

  test('por escrito, a resposta também fica por escrito', async () => {
    start()
    tray.onMessage({ type: 'texto', texto: ' que horas são? ' })
    await waitFor(() => /\d/.test(card()?.texto ?? ''))
    expect(voice.spoken()).toHaveLength(0)
    expect(card()?.pedido).toBe('que horas são?')
    await waitFor(() => card()?.titulo === 'Pode continuar')
  })

  test('sem a voz instalada, o cartão é só de escrever', async () => {
    start({ installed: false })
    expect(sent[0]).toMatchObject({ vozInstalada: false })
    tray.onMessage({ type: 'chamar', por: 'menu' })
    await waitFor(() => card()?.titulo === 'Escreva o que você precisa')
    expect(card()).toMatchObject({ foco: true })
    expect(card()?.some).toBeUndefined()
    expect(microphones()).toEqual([])
    expect(count('som')).toBe(0)
    tray.onMessage({ type: 'texto', texto: 'abre o Spotify' })
    await waitFor(() => card()?.texto === 'Abri o Spotify.')
    expect(voice.started).toEqual([])
  })

  test('pelo nome: espera sem voz, atende no meio da frase e volta a esperar', async () => {
    start({ byName: true })
    await waitFor(() => microphones().at(-1) === 'espera')
    expect(voice.started).toEqual([false])
    expect(voice.sent.at(-2)).toMatchObject({ cmd: 'ouvir', modo: 'espera', nome: 'JARVIS', sensibilidade: 'normal' })
    // A biblioteca da voz já vai abrindo, para a primeira resposta não esperar por ela.
    expect(voice.sent.at(-1)).toEqual({ cmd: 'adiantar_voz' })
    expect(tray.status().listening).toBe(true)
    // Esperando o nome, o que o microfone pega vai só para o reconhecimento, e nada aparece.
    tray.onAudio(new Uint8Array(640))
    expect(voice.heard).toBe(1)
    expect(cards()).toHaveLength(0)

    voice.emit({ ev: 'chamou' })
    await waitFor(() => card()?.titulo === 'Ouvindo')
    // A pessoa ainda está falando: sem toque por cima e sem trocar de microfone agora.
    expect(count('som')).toBe(0)
    expect(microphones().at(-1)).toBe('espera')
    expect(voice.sent.some((c) => c.cmd === 'zerar')).toBe(false)
    voice.emit({ ev: 'fala_fim', segundosFala: 1.4 })
    voice.say('Que horas são?')
    await waitFor(() => /\d/.test(card()?.texto ?? ''))
    expect(microphones().at(-1)).toBe('conversa')

    await played(() => card()?.titulo === 'Pode continuar')
    tray.onMessage({ type: 'fechar' })
    await waitFor(() => microphones().at(-1) === 'espera')
    expect(voice.sent.findLast((c) => c.cmd === 'ouvir')).toMatchObject({ cmd: 'ouvir', modo: 'espera', mudo: false })
    expect(voice.kept).toBe(true)

    // Desligar pelo menu da bandeja fecha o microfone na hora.
    tray.onMessage({ type: 'opcao', nome: 'atenderPeloNome', on: false })
    await waitFor(() => microphones().at(-1) === 'fechado')
    expect(repo.getSettings().companion.answerByName).toBe(false)
    expect(voice.kept).toBe(false)
  })

  test('disse só o nome: dá um toque e espera o pedido', async () => {
    start({ byName: true })
    await waitFor(() => tray.status().listening)
    voice.emit({ ev: 'chamou' })
    await waitFor(() => card()?.titulo === 'Ouvindo')
    voice.emit({ ev: 'descartado', motivo: 'nome' })
    await waitFor(() => card()?.titulo === 'Pode falar')
    expect(count('som')).toBe(1)
    expect(microphones().at(-1)).toBe('conversa')
  })

  test('o que não tem volta aparece no cartão, e o clique responde', async () => {
    start()
    const file = join(hands.places.documentos, 'rascunho.txt')
    writeFileSync(file, 'velho')
    tray.onMessage({ type: 'texto', texto: 'apaga o arquivo rascunho.txt dos documentos' })
    await waitFor(() => card()?.estado === 'confirmar')
    expect(card()?.confirmar).toMatchObject({ pergunta: 'Mandar rascunho.txt para a Lixeira?', sim: 'Apagar', nao: 'Cancelar', perigo: true })
    // A pergunta não some sozinha enquanto a pessoa decide.
    expect(card()?.some).toBeUndefined()
    expect(existsSync(file)).toBe(true)
    tray.onMessage({ type: 'confirmar', id: card()?.confirmar?.id ?? '', sim: true })
    await waitFor(() => card()?.texto === 'rascunho.txt está na Lixeira.')
    expect(card()?.confirmar).toBeUndefined()
    expect(existsSync(file)).toBe(false)
  })

  test('fechar o cartão com uma pergunta aberta é um não', async () => {
    start()
    const file = join(hands.places.documentos, 'fica.txt')
    writeFileSync(file, 'x')
    tray.onMessage({ type: 'texto', texto: 'apaga o arquivo fica.txt dos documentos' })
    await waitFor(() => card()?.estado === 'confirmar')
    tray.onMessage({ type: 'fechar' })
    await waitFor(() => !confirmations.waiting && card()?.estado === 'oculto')
    expect(existsSync(file)).toBe(true)
  })

  test('com a janela numa ligação, ele avisa e não abre o microfone', async () => {
    start({ byName: true })
    await waitFor(() => tray.status().listening)
    busy = true
    await tray.yield()
    expect(microphones().at(-1)).toBe('fechado')
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    expect(card()).toMatchObject({ texto: 'Já estamos conversando na janela.', some: 5 })
    expect(microphones().at(-1)).toBe('fechado')
    busy = false
    tray.refresh()
    await waitFor(() => microphones().at(-1) === 'espera')
  })

  test('microfone que não abre: explica e deixa escrever', async () => {
    start()
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    await waitFor(() => card()?.titulo === 'Pode falar')
    tray.onMessage({ type: 'microfone', ok: false, mensagem: 'O Windows não liberou o microfone.' })
    await waitFor(() => (card()?.texto ?? '').startsWith('O Windows não liberou o microfone.'))
    expect(tray.status().microphone).toBe('O Windows não liberou o microfone.')
  })

  test('com a tela bloqueada, ninguém é atendido', async () => {
    start({ byName: true })
    await waitFor(() => microphones().at(-1) === 'espera')
    tray.onMessage({ type: 'tela', bloqueada: true })
    await waitFor(() => microphones().at(-1) === 'fechado')
    voice.emit({ ev: 'chamou' })
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    await Bun.sleep(30)
    expect(cards()).toHaveLength(0)
    tray.onMessage({ type: 'tela', bloqueada: false })
    await waitFor(() => microphones().at(-1) === 'espera')

    // No meio de um chamado, bloquear encerra na hora.
    tray.onMessage({ type: 'chamar', por: 'atalho' })
    await waitFor(() => card()?.titulo === 'Pode falar')
    tray.onMessage({ type: 'tela', bloqueada: true })
    await waitFor(() => card()?.estado === 'oculto')
    await Bun.sleep(30)
    expect(microphones().at(-1)).toBe('fechado')
  })

  test('com uma IA de fora, o cartão diz quem está pensando', () => {
    start()
    expect(thinkingTitle(FAKE_MODEL)).toBe('Pensando')
    expect(thinkingTitle('@anthropic/modelo')).toBe('Pensando com a Anthropic')
  })

  test('recados malformados do programa são ignorados', () => {
    const bad = ['', '[]', 'null', '{}', '{"type":"__proto__"}', '{"type":"constructor"}', '{"type":"chamar","por":"outro"}', '{"type":"texto","texto":" "}', '{"type":"texto","texto":7}', '{"type":"confirmar","id":"a","sim":"sim"}', '{"type":"opcao","nome":"hands","on":true}', '{"type":"tocou","id":1.5}', '{"type":"tela","bloqueada":1}', '{"type":"gesto","gesto":"figa","vale":""}', '{"type":"gesto","gesto":"mao"}', '{"type":"camera","estado":"gravando","mensagem":""}']
    for (const raw of bad) expect([raw, parseCompanionMessage(raw)]).toEqual([raw, null])
    expect(parseCompanionMessage(`{"type":"texto","texto":"${'a'.repeat(4001)}"}`)).toBeNull()
    expect(parseCompanionMessage('{"type":"confirmar","id":"a","sim":true}')).toEqual({ type: 'confirmar', id: 'a', sim: true })
  })
})

describe('a conexão do programa', () => {
  const PORT = 7754
  const kit = startTestApp(PORT)
  const server = Bun.serve({ hostname: '127.0.0.1', port: PORT, fetch: (req, s) => kit.app.fetch(req, s), websocket: kit.app.websocket })
  afterAll(async () => {
    kit.close()
    await server.stop(true)
  })

  test('só aceita a origem do próprio JARVIS, avisa os ajustes e some quando desliga', async () => {
    const refused = await fetch(`http://127.0.0.1:${PORT}/api/companheiro`, { headers: { origin: 'https://outro.com', upgrade: 'websocket', connection: 'upgrade' } })
    expect(refused.status).toBe(403)
    expect((await fetch(`http://127.0.0.1:${PORT}/api/companheiro`)).status).toBe(403)
    const companion = async () => (await kit.json<StatusInfo>('GET', '/api/status')).companion
    expect(await companion()).toBeNull()
    expect((await kit.request('POST', '/api/inicio', { on: true })).status).toBe(409)

    const got: ToCompanion[] = []
    const socket = new WebSocket(`ws://127.0.0.1:${PORT}/api/companheiro`, { headers: { origin: `http://127.0.0.1:${PORT}` } } as never)
    socket.onmessage = (event) => got.push(JSON.parse(String(event.data)) as ToCompanion)
    await new Promise((ok) => (socket.onopen = ok))
    socket.send(JSON.stringify({ type: 'ola', versao: 1 }))
    socket.send(JSON.stringify({ type: 'atalho', ok: false }))
    socket.send(JSON.stringify({ type: 'inicio', on: false }))
    await waitFor(() => got.length > 0)
    expect(got[0]).toMatchObject({ type: 'config', nome: 'JARVIS', vozInstalada: false })
    expect(await companion()).toEqual({ hotkeyOk: false, startsWithWindows: false, listening: false, microphone: null, camera: { state: 'fechada', message: '' } })

    await kit.json('PATCH', '/api/settings', { assistantName: 'Sexta', companion: { hotkey: 'ctrl+alt+k' } })
    await waitFor(() => got.length > 1)
    expect(got[1]).toMatchObject({ type: 'config', nome: 'Sexta', atalho: 'Ctrl+Alt+K' })
    await kit.json('POST', '/api/inicio', { on: true })
    await waitFor(() => got.some((m) => m.type === 'inicio'))

    // Limpar os pedidos rápidos no meio de um chamado fecha o cartão, e o próximo começa do zero.
    const { session } = await kit.json<{ session: { id: string } }>('POST', '/api/rapida', {})
    socket.send(JSON.stringify({ type: 'chamar', por: 'atalho' }))
    await waitFor(() => got.some((m) => m.type === 'cartao' && 'titulo' in m && m.titulo === 'Escreva o que você precisa'))
    expect((await kit.request('DELETE', `/api/sessions/${session.id}`)).status).toBe(200)
    await waitFor(() => got.findLast((m) => m.type === 'cartao')?.estado === 'oculto')
    const next = await kit.json<{ session: { id: string } }>('POST', '/api/rapida', {})
    expect(next.session.id).not.toBe(session.id)

    socket.close()
    let now = await companion()
    for (let i = 0; now && i < 100; i++) {
      await Bun.sleep(10)
      now = await companion()
    }
    expect(now).toBeNull()
  })
})
