import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CallServerMessage } from '../shared/types'
import { openDatabase } from '../server/db/database'
import { Repo } from '../server/db/repo'
import type { Confirmations } from '../server/desktop/confirmacao'
import { Engine } from '../server/jarvis/engine'
import { SPOKEN_SLOW, SPOKEN_STILL } from '../server/jarvis/ritmo'
import { Ollama } from '../server/llm/ollama'
import { yesOrNo } from '../server/voz/fala'
import { Call } from '../server/voz/ligacao'
import type { VoiceService } from '../server/voz/servico'
import { FAKE_MODEL, startFakeOllama, type FakeOllama } from './fake-ollama'
import { FakeHands, fakeActions, noEyes } from './maos-de-mentira'
import { StubVoice, waitFor } from './voz-de-mentira'

describe('sim ou não', () => {
  test('sim com todas as letras', () => {
    for (const t of ['Sim.', 'Pode.', 'Pode fazer!', 'Sim, pode mandar.', 'Claro.', 'Com certeza.', 'Isso mesmo.', 'Tá bom.', 'Ah, sim.', 'Confirmo.', 'Pode mandar para a Lixeira.', 'Jarvis, pode sim.', 'Beleza, manda.']) {
      expect([t, yesOrNo(t)]).toEqual([t, true])
    }
  })
  test('qualquer não vale mais que um sim', () => {
    for (const t of ['Não.', 'Não, não!', 'Claro que não.', 'Cancela.', 'Pode cancelar.', 'Deixa pra lá.', 'Pode deixar.', 'Para!', 'Para com isso.', 'Espera.', 'Melhor não.', 'Por que não?', 'Nem pensar.', 'Sim, não, espera.']) {
      expect([t, yesOrNo(t)]).toEqual([t, false])
    }
  })
  test('na dúvida, nem sim nem não', () => {
    for (const t of ['Uhum.', 'Hum.', 'É.', 'Ah.', 'O quê?', 'Quais arquivos?', 'Sim, mas só o primeiro.', 'Pode, menos o último.', 'Sim?', 'Abre o Spotify.', 'Sim, eu queria falar daquela padaria que eu te contei ontem.', '']) {
      expect([t, yesOrNo(t)]).toEqual([t, null])
    }
  })
})

describe('confirmar por voz', () => {
  let fake: FakeOllama
  let dir: string
  let db: ReturnType<typeof openDatabase>
  let repo: Repo
  let engine: Engine
  let confirmations: Confirmations
  let hands: FakeHands
  let voice: StubVoice
  let call: Call
  let sent: CallServerMessage[]
  let file: string

  beforeAll(() => {
    fake = startFakeOllama()
    dir = mkdtempSync(join(tmpdir(), 'jarvis-sim-'))
    db = openDatabase(join(dir, 'jarvis.db'), join(dir, 'backups'))
    repo = new Repo(db)
    repo.updateSettings({ model: FAKE_MODEL, numCtx: 8192, setupDone: true })
    hands = new FakeHands(join(dir, 'casa'))
    const a = fakeActions(hands)
    confirmations = a.confirmations
    engine = new Engine({ repo: () => repo, eyes: noEyes, models: new Ollama(fake.url), events: a.events, actions: a.actions, keepAlive: '1m' })
  })
  afterEach(() => call.end())
  afterAll(() => {
    engine.stopAll()
    db.close()
    fake.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  /** Pede para apagar um arquivo e espera a pergunta, já dita até o fim. */
  async function ask(order = 'Apaga o arquivo rascunho.txt dos documentos.') {
    file = join(hands.places.documentos, 'rascunho.txt')
    writeFileSync(file, 'velho')
    voice = new StubVoice()
    sent = []
    call = new Call({
      sessionId: repo.quickSession().id,
      engine,
      repo: () => repo,
      events: { emit: () => {} } as never,
      confirmations,
      voice: voice as unknown as VoiceService,
      send: (m) => sent.push(m),
      sendAudio: () => {},
      log: () => {},
    })
    await call.start('maos-livres')
    voice.say(order)
    await waitFor(() => confirmations.waiting && phrases().length === 1)
    play()
  }
  const phrases = () => sent.filter((m) => m.type === 'fala') as { id: number; texto: string }[]
  const states = () => sent.filter((m) => m.type === 'estado').map((m) => (m as { estado: string }).estado)
  const played = new Set<number>()
  function play() {
    for (const { id } of phrases()) {
      if (played.has(id)) continue
      played.add(id)
      call.onClient({ type: 'tocando', id })
      call.onClient({ type: 'tocou', id })
    }
  }
  const last = () => repo.listMessages(repo.quickSession().id).at(-1)

  test('pergunta em voz alta, ouve o sim e só então faz', async () => {
    await ask()
    expect(phrases()[0]?.texto).toBe('Mandar rascunho.txt para a Lixeira?')
    // Depois de perguntar, volta a ouvir com a sensibilidade normal: "sim" é curto.
    expect(states().at(-1)).toBe('ouvindo')
    expect(voice.sent.filter((c) => c.cmd === 'ouvir').at(-1)).toMatchObject({ assistenteFalando: false })
    expect(existsSync(file)).toBe(true)
    voice.say('Pode.')
    await waitFor(() => !existsSync(file) && phrases().length === 2)
    play()
    await waitFor(() => states().at(-1) === 'ouvindo')
    expect(last()?.actions?.[0]).toMatchObject({ state: 'feito' })
    // A pergunta não vira parte da resposta guardada.
    expect(last()?.content).not.toContain('?')
  })

  test('não é não, e o arquivo fica', async () => {
    await ask()
    voice.say('Não, deixa.')
    await waitFor(() => !confirmations.waiting && phrases().length === 2)
    expect(existsSync(file)).toBe(true)
    expect(phrases()[1]?.texto).toBe('Tudo bem, não fiz.')
    expect(last()?.actions?.[0]).toMatchObject({ state: 'recusado' })
  })

  test('resposta que não dá para entender: pergunta de novo, uma vez', async () => {
    await ask()
    voice.say('Uhum.')
    await waitFor(() => phrases().length === 2)
    expect(phrases()[1]?.texto).toBe('Como? Mandar rascunho.txt para a Lixeira?')
    expect(confirmations.waiting).toBe(true)
    play()
    voice.say('Sim, pode.')
    await waitFor(() => !existsSync(file))
  })

  test('o eco da própria pergunta não responde por ninguém', async () => {
    await ask()
    voice.say('Mandar rascunho para a lixeira')
    await Bun.sleep(60)
    expect(confirmations.waiting).toBe(true)
    expect(existsSync(file)).toBe(true)
  })

  test('mudar de assunto deixa a ação sem fazer', async () => {
    await ask()
    voice.say('Na verdade eu queria saber que horas são agora.')
    await waitFor(() => !confirmations.waiting)
    expect(existsSync(file)).toBe(true)
  })

  test('responder com um clique também vale, e ele para de perguntar', async () => {
    await ask()
    voice.say('Uhum.')
    await waitFor(() => phrases().length === 2)
    // A segunda pergunta ainda está tocando.
    call.onClient({ type: 'tocando', id: phrases()[1]?.id as number })
    expect(confirmations.answer(confirmations.list()[0]?.id as string, true, 'clique')).toBe(true)
    await waitFor(() => !existsSync(file))
    expect(sent.some((m) => m.type === 'calar')).toBe(true)
  })

  test('o que exige clique não aceita o sim por voz', async () => {
    voice = new StubVoice()
    sent = []
    const id = repo.quickSession().id
    call = new Call({ sessionId: id, engine, repo: () => repo, events: { emit: () => {} } as never, confirmations, voice: voice as unknown as VoiceService, send: (m) => sent.push(m), sendAudio: () => {}, log: () => {} })
    await call.start('maos-livres')
    fake.replies.push({ tools: [['rodar_comando', { comando: 'Remove-Item C:\\coisas -Recurse' }]] }, 'Tudo bem.')
    voice.say('Limpa aquela bagunça toda que ficou lá das coisas antigas, do jeito que você achar melhor.')
    await waitFor(() => confirmations.waiting && phrases().length > 0)
    expect(confirmations.list()[0]?.click).toBe(true)
    expect(phrases().at(-1)?.texto).toContain('clique')
    play()
    voice.say('Sim.')
    await waitFor(() => phrases().at(-1)?.texto === 'Essa eu só faço com o seu clique, na tela.')
    expect(confirmations.waiting).toBe(true)
    voice.say('Não.')
    await waitFor(() => !confirmations.waiting)
  })

  test('enquanto espera a resposta, não diz que está pensando', async () => {
    await ask()
    await Bun.sleep(1500)
    const said = voice.spoken().map((c) => c.texto as string)
    expect(said.some((t) => [...SPOKEN_SLOW, ...SPOKEN_STILL].includes(t))).toBe(false)
    voice.say('Não.')
    await waitFor(() => !confirmations.waiting)
  })
})
