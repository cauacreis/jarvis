import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CallServerMessage, Message, SpeedReport } from '../shared/types'
import { parseCallMessage, wavFile } from '../server/app'
import { openDatabase } from '../server/db/database'
import { DEFAULT_SETTINGS, Repo } from '../server/db/repo'
import { EventBus } from '../server/events'
import { Engine } from '../server/jarvis/engine'
import { Ollama } from '../server/llm/ollama'
import { canThink, isSlow, needsThought, paceReminder, resolveDepth, SPOKEN_SLOW, SPOKEN_THINKING } from '../server/jarvis/ritmo'
import { isBackchannel, looksLikeEcho, SentenceSplitter, speakable } from '../server/voz/fala'
import { errorMessage } from '../server/http'
import { syncVoicePrograms } from '../server/voz/instalar'
import { Call } from '../server/voz/ligacao'
import { encodeFrame, encodeJson, FrameReader, splitSpeech } from '../server/voz/protocolo'
import type { VoiceEvent, VoiceService } from '../server/voz/servico'
import { FAKE_MODEL, startFakeOllama, type FakeOllama } from './fake-ollama'

describe('texto para fala', () => {
  test('tira Markdown, links e emojis e fala números como se fala', () => {
    expect(speakable('## Caminhos\n- **Primeiro**: vender *online* 🚀\n- Ver [o guia](https://x.com) e https://y.com')).toBe(
      'Caminhos Primeiro: vender online Ver o guia e o link',
    )
    expect(speakable('Custa R$ 10.000 e rende 30% ao ano')).toBe('Custa 10.000 reais e rende 30 por cento ao ano')
    expect(speakable('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('a, b. 1, 2.')
    expect(speakable('Certo. [interrompida aqui] Vamos lá.')).toBe('Certo. Vamos lá.')
    expect(speakable('Eu sou JARVIS, e o SEBRAE pede CNPJ.')).toBe('Eu sou Jarvis, e o Sebrae pede CNPJ.')
  })

  test('corta a resposta em frases, com a primeira saindo logo', () => {
    const splitter = new SentenceSplitter()
    const out = [...splitter.push('Entendi. Qual é o '), ...splitter.push('seu destino? Me conta'), ...splitter.flush()]
    expect(out).toEqual(['Entendi.', 'Qual é o seu destino?', 'Me conta'])
  })

  test('não corta em abreviação nem em número com ponto', () => {
    const splitter = new SentenceSplitter()
    const out = [...splitter.push('Falei com o Dr. Paulo sobre os 10.000 reais. Ele topou. '), ...splitter.flush()]
    expect(out).toEqual(['Falei com o Dr. Paulo sobre os 10.000 reais.', 'Ele topou.'])
  })

  test('frase curta no meio vai junto com a próxima', () => {
    const splitter = new SentenceSplitter()
    const out = [...splitter.push('Primeira frase aqui. Sim. Então seguimos por esse lado. '), ...splitter.flush()]
    expect(out).toEqual(['Primeira frase aqui.', 'Sim. Então seguimos por esse lado.'])
  })

  test('texto longo sem pontuação sai em pedaços', () => {
    const splitter = new SentenceSplitter()
    const out = [...splitter.push('palavra '.repeat(80)), ...splitter.flush()]
    expect(out.length).toBeGreaterThan(1)
    for (const part of out) expect(part.length).toBeLessThanOrEqual(270)
  })

  test('reconhece eco da própria voz', () => {
    const spoken = 'Entendi. Qual é o cenário final que você quer alcançar com a padaria?'
    expect(looksLikeEcho('qual é o cenário final que você quer alcançar', spoken)).toBe(true)
    expect(looksLikeEcho('Qual é o cenário final que você quer', spoken)).toBe(true)
    expect(looksLikeEcho('Quero duas lojas em dezoito meses', spoken)).toBe(false)
    expect(looksLikeEcho('sim', spoken)).toBe(false)
  })

  test('quem só acompanha não está pedindo a palavra', () => {
    for (const t of ['Uhum.', 'Tá bom.', 'Ah, sim.', 'Entendi.', 'Isso mesmo!']) expect(isBackchannel(t)).toBe(true)
    for (const t of ['Tá, mas espera.', 'Não.', 'Sim, quero abrir em março.', '']) expect(isBackchannel(t)).toBe(false)
  })
})

const speedReport = (model: string, wordsPerSecond: number): SpeedReport => ({
  measuredAt: '',
  results: [{ model, ok: true, error: null, sizeGb: 1, gpuShare: 0, loadSeconds: 1, firstWordSeconds: 1, wordsPerSecond, readTokensPerSecond: 100, goodForText: true, goodForVoice: true }],
  recommended: null,
  reason: '',
})

describe('ritmo da conversa', () => {
  test('separa conversa solta de pergunta que pede análise', () => {
    for (const t of [
      'Me ajuda a montar um plano para abrir a padaria?',
      'O que você acha dessa ideia de vender online?',
      'Qual seria o melhor caminho para começar?',
      'Compara as duas opções pra mim',
      'Por onde eu começo se tenho pouco dinheiro?',
      'Quais são os riscos de abrir agora?',
      'Como eu faço para conseguir os primeiros clientes?',
    ]) {
      expect([t, needsThought(t)]).toEqual([t, true])
    }
    for (const t of ['Oi, tudo bem?', 'Tenho dez mil reais guardados.', 'Sou eu e a minha irmã.', 'Sim, no meu bairro mesmo.', 'Por quê?', 'Pode ser.']) {
      expect([t, needsThought(t)]).toEqual([t, false])
    }
    expect(needsThought('Atacar a ideia', 'atacar')).toBe(true)
    expect(needsThought('Onde estamos', 'onde')).toBe(false)
    expect(needsThought(`${'palavra '.repeat(50)}fim`)).toBe(true)
  })

  test('só pensa antes onde pensar é rápido', () => {
    const at = (wordsPerSecond: number) => ({ ...DEFAULT_SETTINGS, model: 'm', speed: speedReport('m', wordsPerSecond) })
    // Este notebook (13 palavras/s) levaria uns 40 s: responde direto e avisa.
    expect(canThink(at(13), false)).toBe(false)
    expect(isSlow(at(13))).toBe(true)
    expect(canThink(at(25), false)).toBe(true)
    expect(canThink(at(25), true)).toBe(false)
    expect(canThink(at(60), true)).toBe(true)
    expect(isSlow(at(60))).toBe(false)
    expect([resolveDepth('auto', true, true), resolveDepth('auto', true, false), resolveDepth('auto', false, true), resolveDepth('profundo', false, false)]).toEqual([
      'profundo', 'rapido', 'rapido', 'profundo',
    ])
  })

  test('o lembrete depende só do que fica salvo na mensagem', () => {
    const base = { action: null, depth: 'rapido' as const, audio: null }
    expect(paceReminder({ ...base, content: 'Oi, tudo bem?', via: 'voz' })).toContain('três frases')
    expect(paceReminder({ ...base, content: 'O que você acha dessa ideia toda?', via: 'voz' })).toContain('oito frases')
    expect(paceReminder({ ...base, content: 'Tenho dez mil reais.', via: 'texto' })).toContain('até quatro frases')
    expect(paceReminder({ ...base, content: 'O que você acha dessa ideia toda?', via: 'texto' })).toBe('')
  })
})

describe('protocolo da voz', () => {
  test('quadros chegam inteiros mesmo picados', () => {
    const a = encodeJson({ ev: 'pronto' })
    const audio = new Uint8Array(8)
    new DataView(audio.buffer).setUint32(0, 7, true)
    audio.set([1, 2, 3, 4], 4)
    const b = encodeFrame('P', audio)
    const all = new Uint8Array(a.length + b.length)
    all.set(a)
    all.set(b, a.length)
    const reader = new FrameReader()
    const frames = [...reader.push(all.slice(0, 3)), ...reader.push(all.slice(3, 11)), ...reader.push(all.slice(11))]
    expect(frames.map((f) => f.kind)).toEqual(['J', 'P'])
    expect(splitSpeech((frames[1] as { payload: Uint8Array }).payload)).toEqual({ id: 7, pcm: new Uint8Array([1, 2, 3, 4]) })
  })

  test('fluxo corrompido é recusado', () => {
    expect(() => new FrameReader().push(new Uint8Array([88, 0, 0, 0, 0]))).toThrow()
  })

  test('mensagens da tela são conferidas', () => {
    expect(parseCallMessage('{"type":"mudo","on":true}')).toEqual({ type: 'mudo', on: true })
    expect(parseCallMessage('{"type":"tocou","id":3}')).toEqual({ type: 'tocou', id: 3 })
    expect(parseCallMessage('{"type":"tocou","id":"3"}')).toBeNull()
    expect(parseCallMessage('{"type":"modo","modo":"outro"}')).toBeNull()
    expect(parseCallMessage('{"type":"apagar tudo"}')).toBeNull()
    expect(parseCallMessage('não é json')).toBeNull()
  })

  test('WAV com cabeçalho certo', () => {
    const wav = wavFile(new Uint8Array(480), 24_000)
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF')
    expect(new DataView(wav.buffer).getUint32(24, true)).toBe(24_000)
    expect(wav.length).toBe(524)
  })

  test('erro na instalação da voz chega à tela com o motivo', async () => {
    // O Bun no lugar do uv: "bun sync" falha, como um uv sync que não deu certo.
    const error = await syncVoicePrograms(process.execPath, tmpdir(), new AbortController().signal).catch((e: unknown) => e)
    expect(errorMessage(error).startsWith('Não consegui instalar os programas da voz')).toBe(true)
  })
})

// A ligação com o motor de verdade, um Ollama falso e um serviço de voz de mentira.

class StubVoice {
  sent: Record<string, unknown>[] = []
  private listeners = new Set<(event: VoiceEvent) => void>()
  acquire() {}
  release() {}
  async start() {
    return { ev: 'pronto', vozes: [], segundosCarga: 0 } as const
  }
  subscribe(listener: (event: VoiceEvent) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  send(command: Record<string, unknown>) {
    this.sent.push(command)
    // Sintetiza na hora, em dois pedaços, como a voz de verdade.
    if (command.cmd !== 'falar') return
    const id = command.id as number
    queueMicrotask(() => {
      this.emit({ ev: 'audio', id, pcm: new Uint8Array(2400) })
      this.emit({ ev: 'audio', id, pcm: new Uint8Array(2400) })
      this.emit({ ev: 'voz_fim', id, segundos: 0.1, gasto: 0 })
    })
  }
  sendAudio() {}
  emit(event: VoiceEvent) {
    for (const listener of this.listeners) listener(event)
  }
  spoken() {
    return this.sent.filter((c) => c.cmd === 'falar')
  }
}

async function waitFor(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('tempo esgotado esperando a condição')
    await Bun.sleep(10)
  }
}

describe('ligação', () => {
  let fake: FakeOllama
  let dir: string
  let repo: Repo
  let db: ReturnType<typeof openDatabase>
  let engine: Engine
  let voice: StubVoice
  let sent: CallServerMessage[]
  let audio: number
  let call: Call
  let sessionId: string

  beforeAll(() => {
    fake = startFakeOllama()
    dir = mkdtempSync(join(tmpdir(), 'jarvis-voz-'))
    db = openDatabase(join(dir, 'jarvis.db'), join(dir, 'backups'))
    repo = new Repo(db)
    repo.updateSettings({ model: FAKE_MODEL, numCtx: 8192, userName: 'Cauã', setupDone: true })
    engine = new Engine({ repo: () => repo, ollama: new Ollama(fake.url), events: new EventBus(), keepAlive: '1m' })
  })

  afterAll(() => {
    engine.stopAll()
    db.close()
    fake.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  async function open() {
    sessionId = repo.createSession('ideia').id
    voice = new StubVoice()
    sent = []
    audio = 0
    call = new Call({
      sessionId,
      engine,
      repo: () => repo,
      events: new EventBus(),
      voice: voice as unknown as VoiceService,
      send: (m) => sent.push(m),
      sendAudio: () => void audio++,
      log: () => {},
    })
    await call.start('maos-livres')
  }

  const states = () => sent.filter((m) => m.type === 'estado').map((m) => (m as { estado: string }).estado)
  const messages = (): Message[] => repo.listMessages(sessionId)
  /** A tela toca cada frase que chegou: começa e termina. */
  function playAll() {
    for (const m of sent.filter((x) => x.type === 'fala') as { id: number }[]) {
      call.onClient({ type: 'tocando', id: m.id })
      call.onClient({ type: 'tocou', id: m.id })
    }
  }

  test('a fala vira mensagem, a resposta vira voz e tudo fica salvo', async () => {
    await open()
    expect(states()).toEqual(['preparando', 'ouvindo'])
    voice.emit({ ev: 'fala_inicio', durante_voz: false })
    voice.emit({ ev: 'final', texto: 'Quero abrir uma padaria.', segundosFala: 2, segundosTranscricao: 1 })
    await waitFor(() => voice.spoken().length === 2 && sent.filter((m) => m.type === 'fala').length === 2)
    expect(voice.spoken().map((c) => c.texto)).toEqual(['Entendi.', 'Qual é o seu destino?'])
    // Cada frase é anunciada uma vez, chega em pedaços e avisa quando acabou.
    expect(audio).toBe(4)
    expect(sent.filter((m) => m.type === 'fala-fim')).toHaveLength(2)
    playAll()
    await waitFor(() => states().at(-1) === 'ouvindo' && messages().length === 2)
    const [user, assistant] = messages()
    expect(user).toMatchObject({ role: 'user', via: 'voz', content: 'Quero abrir uma padaria.' })
    expect(assistant).toMatchObject({ role: 'assistant', via: 'voz', interrupted: false, content: 'Entendi. Qual é o seu destino?' })
    expect(states()).toEqual(['preparando', 'ouvindo', 'escutando', 'pensando', 'falando', 'ouvindo'])
    // O prompt da ligação pede respostas curtas e sem Markdown.
    const request = fake.calls.findLast((c) => c.path === '/api/chat' && !c.body?.format)
    const system = ((request?.body?.messages ?? []) as { role: string; content: string }[])[0]?.content ?? ''
    expect(system).toContain('LIGAÇÃO EM ANDAMENTO')
    // Durante a ligação o dossiê espera; ao encerrar, ele é atualizado.
    const extractionsBefore = fake.calls.filter((c) => c.body?.format).length
    await call.end()
    await waitFor(() => fake.calls.filter((c) => c.body?.format).length > extractionsBefore)
  })

  test('falar por cima pausa a voz e guarda só o que foi ouvido', async () => {
    await open()
    voice.emit({ ev: 'final', texto: 'Quero abrir uma padaria.', segundosFala: 2, segundosTranscricao: 1 })
    await waitFor(() => sent.filter((m) => m.type === 'fala').length === 2 && messages().length === 2)
    const [first] = sent.filter((m) => m.type === 'fala') as { id: number }[]
    call.onClient({ type: 'tocando', id: first?.id as number })
    voice.emit({ ev: 'fala_inicio', durante_voz: true })
    expect(sent.at(-2)).toEqual({ type: 'pausar' })
    voice.emit({ ev: 'final', texto: 'Espera, tenho outra ideia.', segundosFala: 1, segundosTranscricao: 1 })
    await waitFor(() => messages().length === 4)
    expect(sent.some((m) => m.type === 'calar')).toBe(true)
    const [, interrupted, next] = messages()
    expect(interrupted).toMatchObject({ role: 'assistant', content: 'Entendi.', interrupted: true })
    expect(next).toMatchObject({ role: 'user', content: 'Espera, tenho outra ideia.', via: 'voz' })
    // A síntese esperou enquanto a pessoa falava por cima.
    expect(voice.sent.some((c) => c.cmd === 'segurar' && c.on === true)).toBe(true)
    // Para o modelo, a nota vai na fala da pessoa, não na resposta cortada.
    await waitFor(() => fake.calls.some((c) => c.path === '/api/chat' && !c.body?.format && JSON.stringify(c.body).includes('tenho outra ideia')))
    const chat = fake.calls.findLast((c) => c.path === '/api/chat' && !c.body?.format)
    const sentHistory = chat?.body?.messages as { role: string; content: string }[]
    expect(sentHistory.find((m) => m.role === 'assistant')?.content).toBe('Entendi.')
    expect(sentHistory.at(-1)?.content.startsWith('[Interrompeu você.] Espera, tenho outra ideia.')).toBe(true)
    playAll()
    await call.end()
  })

  test('barulho por cima: a voz continua de onde parou', async () => {
    await open()
    voice.emit({ ev: 'final', texto: 'Quero abrir uma padaria.', segundosFala: 2, segundosTranscricao: 1 })
    await waitFor(() => sent.filter((m) => m.type === 'fala').length === 2)
    const [first] = sent.filter((m) => m.type === 'fala') as { id: number }[]
    call.onClient({ type: 'tocando', id: first?.id as number })
    voice.emit({ ev: 'fala_inicio', durante_voz: true })
    voice.emit({ ev: 'descartado', motivo: 'ruido' })
    const types = sent.map((m) => m.type)
    expect(types.lastIndexOf('continuar')).toBeGreaterThan(types.lastIndexOf('pausar'))
    expect(sent.some((m) => m.type === 'calar')).toBe(false)
    playAll()
    await waitFor(() => states().at(-1) === 'ouvindo')
    expect(messages().at(-1)).toMatchObject({ role: 'assistant', interrupted: false })
    await call.end()
  })

  test('falar de novo antes de ouvir a resposta junta as duas falas', async () => {
    await open()
    voice.emit({ ev: 'final', texto: 'Quero pensar devagar', segundosFala: 2, segundosTranscricao: 1 })
    await waitFor(() => states().includes('pensando'))
    voice.emit({ ev: 'final', texto: 'numa padaria de bairro.', segundosFala: 2, segundosTranscricao: 1 })
    await waitFor(() => messages().length >= 1 && messages()[0]?.content === 'Quero pensar devagar numa padaria de bairro.')
    expect(messages().filter((m) => m.role === 'user')).toHaveLength(1)
    await call.end()
    await waitFor(() => !engine.isGenerating(sessionId))
    // Nada foi ouvido da resposta interrompida: ela não fica salva.
    expect(messages().filter((m) => m.role === 'assistant' && m.content.startsWith('palavra')).every((m) => m.interrupted)).toBe(true)
  })

  test('pergunta que pede análise: avisa na hora que vai pensar, e o aviso não fica salvo', async () => {
    await open()
    // "Sem pressa" faz o modelo falso demorar: dá tempo de o aviso sair antes da resposta.
    voice.emit({ ev: 'final', texto: 'Me ajuda a montar um plano para a padaria, sem pressa?', segundosFala: 3, segundosTranscricao: 1 })
    await waitFor(() => voice.spoken().length === 3 && messages().length === 2, 5000)
    expect(SPOKEN_THINKING).toContain(voice.spoken()[0]?.texto as string)
    expect(voice.spoken()[1]?.texto).toBe('Entendi.')
    playAll()
    await waitFor(() => states().at(-1) === 'ouvindo')
    expect(messages()[1]?.content).toBe('Entendi. Qual é o seu destino?')
    // As reações foram preparadas de antemão.
    expect(voice.sent.some((c) => c.cmd === 'aquecer' && (c.textos as string[]).length > 5)).toBe(true)
    await call.end()
  })

  test('resposta igual à anterior é descartada antes de ser mostrada, e outra é pedida', async () => {
    const id = repo.createSession('ideia').id
    const ask = async (content: string) => {
      const from = fake.calls.length
      const shown: string[] = []
      const ctx = await engine.prepareReply(id, { mode: 'new', content, depth: 'auto' })
      for await (const event of engine.streamReply(ctx)) if (event.type === 'content') shown.push(event.text)
      const asked = fake.calls.slice(from).filter((c) => c.path === '/api/chat' && !c.body?.format && JSON.stringify(c.body).includes(content))
      return { shown: shown.join(''), asked }
    }
    const first = await ask('Quero abrir uma floricultura.')
    expect(first.asked).toHaveLength(1)
    // O modelo falso sempre responde igual: a segunda resposta é a repetição.
    const second = await ask('Tenho dez mil reais para a floricultura.')
    expect(second.asked).toHaveLength(2)
    // Na segunda tentativa, o modelo não vê a resposta que copiou.
    const roles = (call: (typeof second.asked)[number] | undefined) => ((call?.body?.messages ?? []) as { role: string }[]).map((m) => m.role)
    expect(roles(second.asked[0])).toContain('assistant')
    expect(roles(second.asked[1])).not.toContain('assistant')
    // Só a segunda tentativa aparece, e uma vez só.
    expect(second.shown).toBe('Entendi. Qual é o seu destino?')
  })

  test('resposta que demora para começar ganha uma reação antes', async () => {
    await open()
    voice.emit({ ev: 'final', texto: 'Quero pensar sem pressa nenhuma', segundosFala: 2, segundosTranscricao: 1 })
    await waitFor(() => voice.spoken().length > 0, 2500)
    expect(SPOKEN_SLOW).toContain(voice.spoken()[0]?.texto as string)
    const [reaction] = sent.filter((m) => m.type === 'fala') as { id: number }[]
    call.onClient({ type: 'tocando', id: reaction?.id as number })
    await call.end()
    // Só a reação foi ouvida: nada da resposta fica salvo.
    expect(messages().filter((m) => m.role === 'assistant')).toHaveLength(0)
  })

  test('"uhum" no meio da resposta não interrompe; depois de uma pergunta, "sim" responde', async () => {
    await open()
    voice.emit({ ev: 'final', texto: 'Quero abrir uma padaria.', segundosFala: 2, segundosTranscricao: 1 })
    await waitFor(() => sent.filter((m) => m.type === 'fala').length === 2 && messages().length === 2)
    const [first, question] = sent.filter((m) => m.type === 'fala') as { id: number }[]
    call.onClient({ type: 'tocando', id: first?.id as number })
    voice.emit({ ev: 'fala_inicio', durante_voz: true })
    voice.emit({ ev: 'final', texto: 'Tá bom.', segundosFala: 1, segundosTranscricao: 0.2 })
    await waitFor(() => sent.at(-1)?.type === 'estado' && states().at(-1) === 'falando')
    expect(sent.some((m) => m.type === 'calar')).toBe(false)
    expect(messages()).toHaveLength(2)
    call.onClient({ type: 'tocou', id: first?.id as number })
    call.onClient({ type: 'tocando', id: question?.id as number })
    voice.emit({ ev: 'final', texto: 'Sim.', segundosFala: 1, segundosTranscricao: 0.2 })
    await waitFor(() => messages().some((m) => m.content === 'Sim.'))
    await call.end()
  })

  test('a leitura antecipada é o começo exato da próxima resposta', async () => {
    // O dossiê de outra conversa usaria o modelo e apagaria a leitura: espera ele acabar.
    const idle = () => repo.listAllSessions().every((s) => !engine.isBackgroundBusy(s.id) && !engine.isGenerating(s.id))
    await waitFor(idle, 4000)
    await Bun.sleep(150)
    await waitFor(idle)
    const id = repo.createSession('ideia').id
    repo.insertMessage({ sessionId: id, role: 'user', content: 'Quero abrir uma livraria.' })
    repo.insertMessage({ sessionId: id, role: 'assistant', content: 'Entendi. Qual é o seu destino?' })
    // Só as leituras desta conversa: as ligações dos outros testes também adiantam as delas.
    const readings = () =>
      fake.calls.filter(
        (c) =>
          c.path === '/api/chat' &&
          (c.body?.options as { num_predict?: number })?.num_predict === 1 &&
          JSON.stringify(c.body).includes('livraria'),
      )
    engine.readAhead(id)
    await waitFor(() => readings().length === 1)
    await engine.warmup(id)
    // Nada mudou na conversa: não lê de novo.
    engine.readAhead(id)
    await Bun.sleep(60)
    expect(readings()).toHaveLength(1)
    const read = readings().at(-1)?.body?.messages as { content: string }[]
    const ctx = await engine.prepareReply(id, { mode: 'new', content: 'Duas lojas em um ano.', depth: 'auto' })
    for await (const _event of engine.streamReply(ctx)) {
      // até o fim
    }
    // A primeira tentativa: o modelo falso responde sempre igual, e a repetição faz pedir outra.
    const reply = fake.calls.find((c) => c.path === '/api/chat' && !c.body?.format && JSON.stringify(c.body).includes('Duas lojas em um ano'))
    const asked = reply?.body?.messages as { content: string }[]
    expect(asked.slice(0, read.length)).toEqual(read)
    expect(asked).toHaveLength(read.length + 1)
  })

  test('num computador lento, o dossiê de uma conversa não disputa com a resposta de outra', async () => {
    repo.updateSettings({ speed: speedReport(FAKE_MODEL, 13) })
    const patient = new Engine({ repo: () => repo, ollama: new Ollama(fake.url), events: new EventBus(), keepAlive: '1m', dossierDelayMs: 200 })
    const say = async (id: string, content: string) => {
      const ctx = await patient.prepareReply(id, { mode: 'new', content, depth: 'auto' })
      for await (const _event of patient.streamReply(ctx)) {
        // até o fim
      }
    }
    const extracted = () => fake.calls.some((c) => c.body?.format && JSON.stringify(c.body).includes('sapataria'))
    const [first, second] = [repo.createSession('ideia').id, repo.createSession('ideia').id]
    await say(first, 'Quero abrir uma sapataria.')
    expect(patient.isBackgroundBusy(first)).toBe(true)
    // Esta resposta demora bem mais que a pausa do dossiê.
    await say(second, 'Fale devagar sobre a papelaria.')
    expect(extracted()).toBe(false)
    await waitFor(() => extracted() && !patient.isBackgroundBusy(first))

    // Durante uma ligação, o dossiê de qualquer conversa espera.
    patient.setCall(second, true)
    patient.scheduleBackground(first, { forceDossier: true })
    expect(patient.isBackgroundBusy(first)).toBe(false)
    patient.setCall(second, false)
    expect(patient.isBackgroundBusy(first)).toBe(true)
    patient.stopAll()
    repo.updateSettings({ speed: null })
  })

  test('num computador lento, a conversa fica lida e o dossiê espera uma pausa', async () => {
    repo.updateSettings({ speed: speedReport(FAKE_MODEL, 13) })
    const patient = new Engine({ repo: () => repo, ollama: new Ollama(fake.url), events: new EventBus(), keepAlive: '1m', dossierDelayMs: 300 })
    const id = repo.createSession('ideia').id
    const order = () =>
      fake.calls
        .filter((c) => c.path === '/api/chat' && JSON.stringify(c.body).includes('sorveteria'))
        .map((c) => (c.body?.format ? 'dossiê' : (c.body?.options as { num_predict?: number })?.num_predict === 1 ? 'leitura' : 'resposta'))
    const say = async (content: string) => {
      const ctx = await patient.prepareReply(id, { mode: 'new', content, depth: 'auto' })
      for await (const _event of patient.streamReply(ctx)) {
        // até o fim
      }
    }
    await say('Quero abrir uma sorveteria.')
    await waitFor(() => order().length === 2)
    // Quem responde logo não espera pelo dossiê.
    await say('A sorveteria fica perto da praia.')
    await waitFor(() => order().includes('dossiê'))
    const before = order().slice(0, order().indexOf('dossiê'))
    expect(before.slice(0, 3)).toEqual(['resposta', 'leitura', 'resposta'])
    expect(before.at(-1)).toBe('leitura')
    // Depois do dossiê, a conversa é lida de novo.
    await waitFor(() => order().at(-1) === 'leitura' && !patient.isBackgroundBusy(id))
    patient.stopAll()
    repo.updateSettings({ speed: null })
  })

  test('a própria voz voltando pelo microfone é ignorada', async () => {
    await open()
    voice.emit({ ev: 'final', texto: 'Quero abrir uma padaria.', segundosFala: 2, segundosTranscricao: 1 })
    await waitFor(() => sent.filter((m) => m.type === 'fala').length === 2)
    playAll()
    await waitFor(() => states().at(-1) === 'ouvindo')
    voice.emit({ ev: 'final', texto: 'Qual é o seu destino', segundosFala: 1, segundosTranscricao: 1 })
    voice.emit({ ev: 'final', texto: 'qual é o seu destino', segundosFala: 1, segundosTranscricao: 1 })
    await Bun.sleep(100)
    expect(messages()).toHaveLength(2)
    await waitFor(() => sent.some((m) => m.type === 'aviso'))
    await call.end()
  })
})
