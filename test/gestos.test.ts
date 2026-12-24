import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../server/db/database'
import { DEFAULT_SETTINGS, Repo } from '../server/db/repo'
import type { Actions, Outcome } from '../server/desktop/acoes'
import { Companion, type Card, type ToCompanion } from '../server/desktop/companheiro'
import type { Confirmations } from '../server/desktop/confirmacao'
import { aboutGestures, sayFingers, sayGesture } from '../server/desktop/falar-de-gestos'
import { cameraWanted, meanings, type Scene, type Sign } from '../server/desktop/gestos'
import { Engine } from '../server/jarvis/engine'
import type { Notice } from '../server/lembretes/aviso'
import { Ollama } from '../server/llm/ollama'
import type { Call } from '../server/voz/ligacao'
import type { VoiceService } from '../server/voz/servico'
import { FREE_GESTURES, GESTURES, type ConfirmRequest, type GestureName, type GestureSettings, type ServerEvent, type Settings } from '../shared/types'
import { startTestApp } from './app-de-teste'
import { FAKE_MODEL, startFakeOllama, type FakeOllama } from './fake-ollama'
import { FakeHands, fakeActions, fakeReminders, noEyes } from './maos-de-mentira'
import { StubVoice, waitFor } from './voz-de-mentira'

// O que cada gesto vale em cada situação, e o caminho dele até a ação. Ver a mão é com o programa.

const question = (more: Partial<ConfirmRequest> = {}): ConfirmRequest => ({ id: 'q1', sessionId: 's', question: 'Mando para a Lixeira?', details: [], yes: 'Apagar', danger: true, click: false, ...more })
const notice = (more: Partial<Notice> = {}): Notice => ({ id: 'l1', tipo: 'lembrete', titulo: 'Lembrete', texto: 'Pagar a luz', detalhe: '', itens: [], feito: 'Feito', adiar: 'Adiar 10 min', abrir: '', toca: '', ...more })
const scene = (more: Partial<Scene> = {}): Scene => ({
  gestures: { on: true, when: 'sempre', orders: {} },
  assistantName: 'JARVIS',
  hands: true,
  locked: false,
  trying: false,
  staring: false,
  questions: [],
  notice: null,
  talk: null,
  ...more,
})
const says = (s: Scene) => Object.fromEntries(meanings(s).map((m) => [m.gesto, m.texto]))
const idle = { acenar: 'Chamar o JARVIS', ligar: 'Chamar o JARVIS', mao: 'Pausar a música', joinha: 'Aumentar o volume', negativo: 'Abaixar o volume' }

describe('o que cada gesto vale', () => {
  test('sem nada acontecendo, chama e mexe na música', () => {
    expect(says(scene())).toEqual(idle)
    // Sem música, mão aberta e joinha são só a pessoa falando com as mãos: o programa confere antes.
    for (const m of meanings(scene())) expect([m.gesto, m.musica === true]).toEqual([m.gesto, ['mao', 'joinha', 'negativo'].includes(m.gesto)])
    expect(says(scene({ hands: false }))).toEqual({ acenar: 'Chamar o JARVIS', ligar: 'Chamar o JARVIS' })
  })

  test('os livres fazem o que a pessoa escreveu, e pedem mais tempo de mão parada', () => {
    const s = scene({ gestures: { on: true, when: 'sempre', orders: { paz: 'abre o Spotify' } } })
    expect(says(s)).toEqual({ ...idle, paz: 'Abre o Spotify' })
    const hold = (gesto: GestureName) => meanings(s).find((m) => m.gesto === gesto)?.segura ?? 0
    expect(hold('paz')).toBeGreaterThan(hold('mao'))
  })

  test('uma pergunta aberta manda em tudo', () => {
    const s = scene({ questions: [question()], notice: notice(), talk: { state: 'falando', asked: false, inWindow: false } })
    expect(says(s)).toEqual({ joinha: 'Apagar', negativo: 'Não fazer', mao: 'Não fazer' })
  })

  test('o que não tem volta exige segurar mais o joinha', () => {
    const hold = (danger: boolean) => meanings(scene({ questions: [question({ danger })] })).find((m) => m.gesto === 'joinha')?.segura ?? 0
    expect(hold(true)).toBeGreaterThan(hold(false))
  })

  test('um comando só vale com clique: por gesto, só o não', () => {
    expect(says(scene({ questions: [question({ click: true })] }))).toEqual({ negativo: 'Não fazer', mao: 'Não fazer' })
  })

  test('com duas perguntas, nenhum gesto responde', () => {
    expect(meanings(scene({ questions: [question(), question({ id: 'q2' })] }))).toEqual([])
  })

  test('enquanto ele fala ou pensa, a mão aberta e o dedo nos lábios param', () => {
    for (const state of ['falando', 'pensando'] as const) expect(Object.keys(says(scene({ talk: { state, asked: false, inWindow: true } })))).toEqual(['mao', 'silencio'])
  })

  test('depois de uma pergunta dele, joinha é sim e polegar para baixo é não', () => {
    const talk = { state: 'ouvindo', asked: true, inWindow: false } as const
    expect(says(scene({ talk }))).toEqual({ joinha: 'Sim', negativo: 'Não', mao: 'Encerrar', acenar: 'Encerrar' })
    // A ligação da janela se encerra na janela.
    expect(says(scene({ talk: { ...talk, inWindow: true } }))).toEqual({ joinha: 'Sim', negativo: 'Não' })
    // Enquanto a pessoa fala, a mão dela acompanha a conversa.
    expect(meanings(scene({ talk: { ...talk, state: 'escutando' } }))).toEqual([])
    expect(says(scene({ talk: { ...talk, asked: false } }))).toEqual({ mao: 'Encerrar', acenar: 'Encerrar' })
  })

  test('num lembrete e num alarme', () => {
    expect(says(scene({ notice: notice() }))).toEqual({ joinha: 'Feito', negativo: 'Adiar 10 min' })
    const alarm = notice({ tipo: 'alarme', feito: 'Parar', toca: 'alarme' })
    expect(says(scene({ notice: alarm }))).toEqual({ mao: 'Parar', joinha: 'Parar', silencio: 'Parar', negativo: 'Adiar 10 min' })
    // Ele perguntou algo com um lembrete na tela: o sim é da conversa.
    expect(says(scene({ notice: notice(), talk: { state: 'ouvindo', asked: true, inWindow: false } })).joinha).toBe('Sim')
  })

  test('a câmera só abre quando algum gesto pode valer', () => {
    const only = (when: GestureSettings['when'], on = true) => ({ gestures: { on, when, orders: {} } })
    expect(cameraWanted(scene())).toBe(true)
    expect(cameraWanted(scene(only('comigo')))).toBe(false)
    expect(cameraWanted(scene({ ...only('comigo'), notice: notice() }))).toBe(true)
    expect(cameraWanted(scene({ ...only('comigo'), questions: [question()] }))).toBe(true)
    expect(cameraWanted(scene({ ...only('comigo'), talk: { state: 'ouvindo', asked: false, inWindow: true } }))).toBe(true)
    expect(cameraWanted(scene({ locked: true, questions: [question()] }))).toBe(false)
    expect(cameraWanted(scene({ ...only('sempre', false), trying: true, notice: notice() }))).toBe(false)
  })

  test('enquanto ele olha a mão, ela é o assunto: a câmera fica aberta e nada vale', () => {
    const looking = scene({ staring: true, questions: [question()] })
    expect(cameraWanted(looking)).toBe(true)
    expect(meanings(looking)).toEqual([])
  })

  test('experimentando, todos aparecem e nenhum faz nada', () => {
    const all = meanings(scene({ trying: true, questions: [question()] }))
    expect(all.map((m) => m.gesto)).toEqual([...GESTURES])
    expect(all.every((m) => m.act.do === 'experimentar')).toBe(true)
  })
})

describe('do gesto à ação', () => {
  let fake: FakeOllama
  let dir: string
  let db: ReturnType<typeof openDatabase>
  let repo: Repo
  let engine: Engine
  let actions: Actions
  let confirmations: Confirmations
  let hands: FakeHands
  let events: ReturnType<typeof fakeActions>['events']
  let reminders: ReturnType<typeof fakeReminders>
  let now = new Date('2026-12-24T14:00:00')
  let voice: StubVoice
  let tray: Companion
  let sent: ToCompanion[]
  let inWindow: Call | null

  beforeAll(() => {
    fake = startFakeOllama()
    dir = mkdtempSync(join(tmpdir(), 'jarvis-gestos-'))
    db = openDatabase(join(dir, 'jarvis.db'), join(dir, 'backups'))
    repo = new Repo(db)
    hands = new FakeHands(join(dir, 'casa'))
    const a = fakeActions(hands, {}, undefined, fakeReminders(() => now))
    ;({ actions, confirmations, events, reminders } = a)
    engine = new Engine({ repo: () => repo, eyes: noEyes, models: new Ollama(fake.url), events, actions, keepAlive: '1m' })
  })
  beforeEach(() => start())
  afterEach(() => tray.end())
  afterAll(() => {
    engine.stopAll()
    db.close()
    fake.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  function start(gestures: Partial<GestureSettings> = {}) {
    repo.updateSettings({ model: FAKE_MODEL, numCtx: 8192, setupDone: true, gestures: { ...DEFAULT_SETTINGS.gestures, on: true, ...gestures } })
    voice = new StubVoice()
    sent = []
    inWindow = null
    hands.asked.length = 0
    tray = new Companion({
      engine,
      repo: () => repo,
      events,
      confirmations,
      voice: voice as unknown as VoiceService,
      reminders,
      prepare: () => {},
      busy: () => inWindow !== null,
      windowCall: () => inWindow,
      handsOn: () => actions.on,
      quietly: (order, sessionId) => actions.quietly(order, sessionId),
      send: (m) => sent.push(m),
      sendAudio: () => {},
      log: () => {},
    })
    tray.onMessage({ type: 'ola' })
  }
  async function again(gestures: Partial<GestureSettings>) {
    await tray.end()
    start(gestures)
  }
  const table = () => sent.findLast((m) => m.type === 'gestos') as { camera: boolean; valem: Sign[] } | undefined
  const sign = (gesto: GestureName) => table()?.valem.find((s) => s.gesto === gesto)
  /** A pessoa segurou o gesto até valer. */
  function make(gesto: GestureName, vale = sign(gesto)?.vale) {
    if (vale === undefined) throw new Error(`${gesto} não vale nada agora`)
    tray.onMessage({ type: 'gesto', gesto, vale })
  }
  const card = () => sent.findLast((m) => m.type === 'cartao') as (Partial<Card> & { estado: string }) | undefined
  const result = () => (sent.findLast((m) => m.type === 'gesto-fez') as { texto: string } | undefined)?.texto
  const played = new Set<number>()
  async function hear(check: () => boolean) {
    await waitFor(() => {
      for (const m of sent) {
        if (m.type !== 'fala-fim' || played.has(m.id)) continue
        played.add(m.id)
        tray.onMessage({ type: 'tocando', id: m.id })
        tray.onMessage({ type: 'tocou', id: m.id })
      }
      return check()
    })
  }

  test('de fábrica fica desligado, e o menu do ícone liga', async () => {
    expect(DEFAULT_SETTINGS.gestures.on).toBe(false)
    await again({ on: false })
    expect(table()).toBeUndefined()
    tray.onMessage({ type: 'opcao', nome: 'verGestos', on: true })
    expect(repo.getSettings().gestures.on).toBe(true)
    expect(table()?.camera).toBe(true)
    expect(sent.findLast((m) => m.type === 'config')).toMatchObject({ verGestos: true })
  })

  test('acenar chama; a mão aberta corta a fala; o joinha responde à pergunta, em voz alta', async () => {
    played.clear()
    make('acenar')
    await waitFor(() => card()?.titulo === 'Pode falar')
    fake.replies.push('Boa ideia. Já tem um lugar?', 'Ótimo, então o custo principal já está resolvido.')
    voice.say('Quero abrir uma escola de violão.')
    await waitFor(() => sign('mao')?.texto === 'Parar de falar' || sign('mao')?.texto === 'Parar')
    await hear(() => sign('joinha')?.texto === 'Sim')
    const before = voice.spoken().length
    make('joinha')
    await waitFor(() => card()?.pedido === 'Sim.')
    await waitFor(() => voice.spoken().length > before)
    // A voz começa a tocar, e o dedo nos lábios corta no meio.
    const last = () => sent.findLast((m) => m.type === 'fala-fim')?.id ?? -1
    await waitFor(() => last() >= 0 && !played.has(last()))
    tray.onMessage({ type: 'tocando', id: last() })
    await waitFor(() => sign('silencio')?.texto === 'Parar de falar')
    make('silencio')
    await waitFor(() => sign('mao')?.texto === 'Encerrar')
    make('acenar')
    await waitFor(() => sent.findLast((m) => m.type === 'cartao')?.estado === 'oculto')
    expect(sign('acenar')?.texto).toBe('Chamar o JARVIS')
  })

  test('o joinha diz sim a uma pergunta, e um gesto atrasado não vale para a próxima', async () => {
    const ask = (more: Partial<ConfirmRequest> = {}) => {
      const { id: _, ...about } = question(more)
      return confirmations.ask(about, new AbortController().signal)
    }
    const first = ask()
    const old = sign('joinha')?.vale
    make('joinha')
    expect(await first).toBe(true)
    const second = ask()
    make('joinha', old)
    expect(confirmations.list()).toHaveLength(1)
    make('negativo')
    expect(await second).toBe(false)
    const command = ask({ click: true })
    expect(sign('joinha')).toBeUndefined()
    // Nem forjando o recado: um comando espera o clique.
    make('joinha', JSON.stringify({ do: 'responder', id: confirmations.list()[0]?.id, yes: true }))
    expect(confirmations.list()).toHaveLength(1)
    make('mao')
    expect(await command).toBe(false)
  })

  test('lembrete: joinha é feito, polegar para baixo adia', () => {
    const add = (text: string) => reminders.create({ kind: 'lembrete', text, at: new Date(now.getTime() + 60_000), repeat: null, sessionId: null }).reminder
    const later = (minutes: number) => {
      now = new Date(now.getTime() + minutes * 60_000)
      reminders.check()
    }
    add('pagar a luz')
    later(1)
    expect(sign('joinha')?.texto).toBe('Feito')
    make('negativo')
    expect(sign('joinha')?.texto).toBe('Aumentar o volume')
    later(10)
    make('joinha')
    expect(reminders.list()).toEqual([])
  })

  test('música, volume e o gesto combinado saem na hora, sem abrir conversa', async () => {
    make('mao')
    await waitFor(() => hands.asked.some((a) => a.action === 'midia'))
    make('joinha')
    await waitFor(() => result()?.startsWith('Volume em') === true)
    expect(result()).not.toEndWith('.')
    await again({ orders: { paz: 'abre o Spotify' } })
    make('paz')
    await waitFor(() => hands.asked.some((a) => a.action === 'abrir-programa'))
    await waitFor(() => result()?.includes('Spotify') === true)
    expect(card()).toBeUndefined()
  })

  test('o que precisa de resposta ou de um sim vira conversa', async () => {
    await again({ orders: { rock: 'que horas são?', punho: 'desliga o computador' } })
    make('rock')
    await waitFor(() => card()?.pedido === 'que horas são?' && /\d/.test(card()?.texto ?? ''))
    await waitFor(() => voice.spoken().length > 0)
    tray.onMessage({ type: 'fechar' })
    await waitFor(() => sign('punho') !== undefined)
    make('punho')
    await waitFor(() => confirmations.list().length === 1)
    expect(sign('joinha')?.segura).toBeGreaterThan(1000)
    make('mao')
    await waitFor(() => confirmations.list().length === 0)
    expect(hands.asked.some((a) => a.action === 'energia')).toBe(false)
  })

  test('com a tela bloqueada, a câmera fecha e nenhum gesto vale', () => {
    const open = sign('acenar')?.vale as string
    tray.onMessage({ type: 'tela', bloqueada: true })
    expect(table()).toMatchObject({ camera: false, valem: [] })
    make('acenar', open)
    expect(card()).toBeUndefined()
    tray.onMessage({ type: 'tela', bloqueada: false })
    expect(table()?.camera).toBe(true)
  })

  test('na ligação da janela, a mão aberta interrompe e o joinha responde', async () => {
    const did: string[] = []
    const call = { phase: 'falando', asked: false, interrupt: () => did.push('parou'), signed: (text: string) => did.push(text) }
    inWindow = call as unknown as Call
    tray.sense()
    make('mao')
    Object.assign(call, { phase: 'ouvindo', asked: true })
    tray.sense()
    make('joinha')
    expect(did).toEqual(['parou', 'Sim.'])
  })

  test('"que gesto é esse?", por voz: ele olha a mão, e ela não vale como ordem', async () => {
    played.clear()
    make('acenar')
    await waitFor(() => card()?.titulo === 'Pode falar')
    hands.signs = [{ gesto: 'joinha', dedos: 1 }]
    const asked = fake.calls.length
    voice.say('Que gesto é esse?')
    await waitFor(() => card()?.texto === 'É um joinha.')
    await hear(() => sign('mao')?.texto === 'Encerrar')
    // Nem foto, nem modelo.
    expect(hands.done).toEqual(['gesto'])
    expect(fake.calls.length).toBe(asked)

    let finish = () => {}
    const looking = tray.still(() => new Promise<void>((done) => (finish = done)))
    expect(table()).toEqual({ type: 'gestos', camera: true, valem: [] } as never)
    finish()
    await looking
    expect(sign('mao')?.texto).toBe('Encerrar')
  })

  test('experimentar conta o gesto para a tela e não faz nada', () => {
    const seen: ServerEvent[] = []
    const emit = spyOn(events, 'emit').mockImplementation((event) => void seen.push(event))
    tray.tryGestures(true)
    make('acenar')
    make('mao')
    expect(seen.filter((e) => e.type === 'gesture').map((e) => (e as { gesture: string }).gesture)).toEqual(['acenar', 'mao'])
    expect(card()).toBeUndefined()
    expect(hands.asked).toEqual([])
    tray.tryGestures(false)
    expect(sign('mao')?.texto).toBe(idle.mao)
    emit.mockRestore()
  })
})

describe('os ajustes dos gestos', () => {
  const kit = startTestApp(7755)
  afterAll(() => kit.close())

  test('liga, escolhe quando e combina um gesto; o que é inválido não entra', async () => {
    const save = async (gestures: unknown) => (await kit.json<Settings>('PATCH', '/api/settings', { gestures })).gestures
    expect(await save({ on: true, when: 'comigo' })).toEqual({ on: true, when: 'comigo', orders: {} })
    expect((await save({ orders: { paz: ' abre o Spotify ' } })).orders).toEqual({ paz: 'abre o Spotify' })
    // Um de cada vez: combinar outro não apaga o primeiro. Vazio desfaz.
    expect((await save({ orders: { rock: 'toca a próxima' } })).orders).toEqual({ paz: 'abre o Spotify', rock: 'toca a próxima' })
    expect((await save({ orders: { paz: '' } })).orders).toEqual({ rock: 'toca a próxima' })
    const status = async (gestures: unknown) => (await kit.request('PATCH', '/api/settings', { gestures })).status
    // Sim, não, parar e chamar têm sentido fixo.
    for (const bad of [{ on: 'sim' }, { when: 'nunca' }, { orders: { joinha: 'apaga tudo' } }, { orders: { __proto__x: 'a' } }, { orders: { paz: 7 } }, { orders: [] }, []]) expect([bad, await status(bad)]).toEqual([bad, 400])
    expect(await status({ orders: { paz: 'a'.repeat(200) } })).toBe(413)
    expect(FREE_GESTURES).not.toContain('joinha' as never)
  })

  test('experimentar precisa do programa perto do relógio', async () => {
    expect((await kit.request('POST', '/api/gestos/experimentar', { on: true })).status).toBe(409)
  })
})

describe('falar dos gestos', () => {
  const read = (text: string, o: { quick?: boolean; on?: boolean } = {}) => {
    const step = aboutGestures(text, { quick: o.quick ?? false, on: o.on ?? true, assistantName: 'Jarvis' })
    return step && Object.values(step.args).filter((v) => v !== true).join(' | ')
  }

  const SAID: [want: string, ...said: string[]][] = [
    ['ver', 'Jarvis, que gesto é esse?', 'que gesto eu tô fazendo?', 'qual gesto é esse que eu estou fazendo agora', 'o que eu tô fazendo com a mão?', 'adivinha o gesto', 'você tá vendo o meu gesto?', 'e agora, que gesto é esse?', 'tá vendo a minha mão?'],
    ['contar', 'quantos dedos eu tô mostrando?', 'quantos dedos tem aqui?', 'Quantos dedos você tá vendo?', 'conta os meus dedos', 'e agora, quantos dedos?', 'quantos dedos são esses?'],
    ['quais', 'quais gestos você entende?', 'como funcionam os gestos?', 'me ensina os gestos', 'o que cada gesto faz?', 'que gestos eu posso fazer?'],
    ['ligar', 'liga os gestos', 'ativa o reconhecimento de gestos', 'volta a ver os meus gestos'],
    ['desligar', 'desliga os gestos', 'para de olhar meus gestos', 'Jarvis, desliga a câmera por favor', 'para de me olhar', 'não me filma', 'fecha a câmera'],
    ['esquecer | paz', 'esquece o gesto de paz e amor', 'apaga o que eu combinei pro gesto de paz'],
    ['combinar | paz | abre o Spotify', 'quando eu fizer paz e amor, abre o Spotify', 'Quando eu fizer o sinal de paz e amor abre o Spotify.', 'abre o Spotify quando eu fizer paz e amor', 'quando eu fizer paz e amor, quero que você abre o Spotify'],
    ['combinar | tres | me diz as horas', 'sempre que eu levantar três dedos, me diz as horas'],
    ['combinar | punho | pausa a música', 'quando eu fechar a mão, pausa a música'],
    ['combinar | um | abre a calculadora', 'quando eu levantar um dedo, você abre a calculadora'],
    ['combinar | quatro | me conta uma piada', 'quando eu mostrar quatro dedos, me conta uma piada'],
    ['combinar | rock | abrir o YouTube', 'o gesto de rock é pra abrir o YouTube'],
    ['combinar | abre o Spotify', 'quando eu fizer esse gesto, abre o Spotify'],
    ['combinar | ?', 'quando eu fizer o gesto de coração, abre o Spotify'],
  ]
  test('entende o que se pede', () => {
    for (const [want, ...said] of SAID) for (const text of said) expect([text, read(text)]).toEqual([text, want])
  })

  test('conversa que só esbarra em mão, dedo, sinal ou câmera continua conversa', () => {
    for (const text of [
      'quando eu fizer três reuniões, me lembra de parar',
      'quando eu abrir a loja, vou precisar de gente',
      'quando eu der ok, segue em frente com o plano',
      'se eu fizer paz com o meu sócio, abre outra possibilidade',
      'que gesto eu posso usar no meu restaurante para agradar o cliente?',
      'quantos dedos tem um gato?',
      'que sinal é esse?',
      'o que é isso?',
      'liga a câmera',
      'quero comprar uma câmera',
      'para de gravar',
      'gestos simples ganham o cliente, o que você acha?',
      'quando eu fizer o sinal de 50%, manda o contrato',
      'quando eu fizer esse sinal, manda o contrato',
    ])
      expect([text, read(text)]).toEqual([text, null])
    // Nem chamado: o que vem depois do gesto não é um pedido.
    for (const text of [
      'se eu abrir mão do lucro, fico sem renda',
      'se eu abrir mão da loja, abre espaço pra outra coisa',
      'se eu fechar a mão com os gastos, sobra dinheiro',
      'quando eu levantar um dedo pra ajudar, ninguém agradece',
      'quando eu fizer um gesto de carinho, ela sorri',
      'sempre que eu levantar três dedos, o professor me chama',
      'quando eu fizer um joinha, o cliente sabe que deu certo',
      'quando eu der tchau pro emprego, vou abrir a loja',
      'eu perco dinheiro quando eu abrir a mão',
      'fica tranquilo quando eu fizer paz',
    ])
      for (const quick of [false, true]) expect([text, read(text, { quick })]).toEqual([text, null])
    // Com os gestos desligados, é o programa Câmera do Windows.
    expect(read('fecha a câmera', { on: false })).toBeNull()
    expect(read('desliga a câmera', { on: false })).toBe('desligar')
    // Chamado, a pessoa está falando com ele: "ok" só pode ser o gesto.
    expect(read('quando eu fizer ok, abre o Word', { quick: true })).toBe('combinar | ok | abre o Word')
    expect(read('quando eu fizer ok, abre o Word')).toBeNull()
  })

  test('diz o gesto e conta os dedos; sem ter certeza, avisa', () => {
    const hand = (gesto: string, dedos = 0) => ({ gesto, dedos })
    expect(sayGesture([hand('joinha')])).toBe('É um joinha.')
    expect(sayGesture([hand('tres')])).toBe('São três dedos.')
    expect(sayGesture([hand('paz'), hand('paz')])).toBe('É paz e amor em cada mão.')
    expect(sayGesture([hand('joinha'), hand('mao')])).toBe('Numa mão, um joinha; na outra, a mão aberta.')
    // Nome que o programa não conhece não vira resposta.
    expect(sayGesture([hand('', 4)])).toBe('Estou vendo a sua mão, mas não reconheço esse gesto.')
    expect(sayGesture([hand('toString')])).toBe('Estou vendo a sua mão, mas não reconheço esse gesto.')
    expect(sayGesture([])).toStartWith('Não vi nenhuma mão.')
    // A mão aberta tem cinco dedos, mesmo que só quatro apareçam.
    expect(sayFingers([hand('mao', 4)])).toBe('São cinco dedos.')
    expect(sayFingers([hand('um', 1)])).toBe('É um dedo.')
    expect(sayFingers([hand('mao', 5), hand('paz', 2)])).toBe('São sete dedos: cinco numa mão e dois na outra.')
    expect(sayFingers([hand('punho')])).toBe('Nenhum: a mão está fechada.')
    expect(sayFingers([hand('', 3)])).toBe('Acho que são três dedos, mas não tenho certeza.')
    expect(sayFingers([])).toStartWith('Não vi nenhuma mão.')
  })
})

describe('pedir pelos gestos', () => {
  let dir: string
  let hands: FakeHands
  let kit: ReturnType<typeof fakeActions>
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'jarvis-falar-de-gestos-'))
    hands = new FakeHands(dir)
    kit = fakeActions(hands, { gestures: { on: true, when: 'sempre', orders: {} } })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** A resposta à frase. Um modelo capaz não muda nada: dos gestos ele não sabe. */
  async function ask(text: string, smart = true): Promise<string> {
    const orders = await kit.actions.understand(text, 's', { quick: true, assistantName: 'Jarvis', smart: async () => smart })
    const [step] = orders?.steps ?? []
    if (!orders || !step) throw new Error(`não entendeu: ${text}`)
    const running = kit.actions.run(step, { sessionId: 's', ordered: true, said: text, tainted: false, changes: 0 }, 4000, new AbortController().signal, orders.first)
    for (;;) {
      const next = await running.next()
      if (next.done) return (next.value as Outcome).say
    }
  }

  test('combina, troca e desfaz um gesto livre', async () => {
    expect(await ask('quando eu fizer paz e amor, abre o Spotify')).toBe('Combinado. Paz e amor: abre o Spotify.')
    expect(await ask('quando eu fechar a mão, pausa a música')).toBe('Combinado. Punho fechado: pausa a música.')
    expect(kit.settings.gestures.orders).toEqual({ paz: 'abre o Spotify', punho: 'pausa a música' })
    expect(await ask('quais gestos você entende?')).toContain('Paz e amor: abre o Spotify. Punho fechado: pausa a música.')
    expect(await ask('esquece o gesto de paz')).toBe('Pronto. Paz e amor não faz mais nada.')
    expect(await ask('esquece o gesto de paz')).toBe('Paz e amor já não fazia nada.')
    expect(kit.settings.gestures.orders).toEqual({ punho: 'pausa a música' })
  })

  test('"e agora?" repete a pergunta, mas só logo em seguida', async () => {
    hands.signs = [{ gesto: 'joinha', dedos: 1 }]
    expect(await ask('que gesto é esse?')).toBe('É um joinha.')
    hands.signs = [{ gesto: 'paz', dedos: 2 }]
    expect(await ask('e agora?')).toBe('É paz e amor.')
    expect(await ask('quantos dedos?')).toBe('São dois dedos.')
    expect(await ask('Jarvis, e esse aqui?')).toBe('São dois dedos.')
    await ask('que horas são?')
    expect(await ask('e agora?').catch((e: Error) => e.message)).toBe('não entendeu: e agora?')
  })

  test('com a mão no ar, combina o gesto que ele viu', async () => {
    hands.signs = [{ gesto: 'rock', dedos: 2 }]
    expect(await ask('quando eu fizer esse gesto, abre o YouTube')).toBe('Combinado. Rock: abre o YouTube.')
    hands.signs = []
    expect(await ask('quando eu fizer esse gesto, abre o Word')).toStartWith('Não reconheci o gesto.')
    expect(kit.settings.gestures.orders).toEqual({ rock: 'abre o YouTube' })
  })

  test('sim, não, parar e chamar não mudam de sentido', async () => {
    expect(await ask('quando eu fizer joinha, abre o Spotify')).toBe('Joinha já é o seu sim. Você pode escolher paz e amor, ok, rock, punho fechado, ou um, três ou quatro dedos.')
    expect(await ask('quando eu acenar, abre o Spotify').catch((e: Error) => e.message)).toBe('não entendeu: quando eu acenar, abre o Spotify')
    expect(await ask('quando eu fizer o gesto de coração, abre o Spotify')).toStartWith('Esse gesto eu não reconheço.')
    expect(await ask('esquece o gesto de joinha')).toBe('Joinha já é o seu sim, e isso não muda.')
    expect(kit.settings.gestures.orders).toEqual({})
  })

  test('liga e desliga, e avisa quando o combinado não vale ainda', async () => {
    expect(await ask('desliga a câmera')).toBe('Gestos desligados, e a câmera fechou.')
    expect(kit.settings.gestures.on).toBe(false)
    expect(await ask('desliga a câmera')).toBe('A câmera já está fechada.')
    expect(await ask('quando eu fizer paz e amor, abre o Spotify')).toBe('Combinado. Paz e amor: abre o Spotify. Falta ligar os gestos: é só pedir.')
    expect(await ask('liga os gestos')).toBe('Gestos ligados. A luz da câmera fica acesa enquanto eu olho, e nada é gravado.')
    expect(kit.settings.gestures).toEqual({ on: true, when: 'sempre', orders: { paz: 'abre o Spotify' } })
    kit.settings.gestures.when = 'comigo'
    expect(await ask('quando eu fizer rock, abre o Word')).toContain('a câmera precisa ficar aberta o tempo todo')
    kit.settings.hands = 'desligado'
    expect(await ask('quando eu fizer rock, abre o Word')).toContain('as ações no computador estão desligadas')
  })

  test('com a câmera e os gestos desligados, não olha', async () => {
    Object.assign(kit.settings, { camera: false, gestures: { on: false, when: 'sempre', orders: {} } })
    expect(await ask('que gesto é esse?')).toBe('Olhar pela câmera está desligado. Dá para ligar em Ajustes.')
    expect(hands.done).toEqual([])
    kit.settings.camera = true
    hands.signs = [{ gesto: 'ok', dedos: 3 }]
    expect(await ask('que gesto é esse?')).toBe('É um ok.')
  })
})
