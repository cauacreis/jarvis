import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CallServerMessage, Message } from '../shared/types'
import { parseCallMessage, wavFile } from '../server/app'
import { openDatabase } from '../server/db/database'
import { Repo } from '../server/db/repo'
import { EventBus } from '../server/events'
import { Engine } from '../server/jarvis/engine'
import { Ollama } from '../server/llm/ollama'
import { listeningContext, looksLikeEcho, SentenceSplitter, speakable } from '../server/voz/fala'
import { errorMessage } from '../server/http'
import { chooseStt, syncVoicePrograms } from '../server/voz/instalar'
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

  test('contexto do reconhecimento com nomes, assunto e a última pergunta', () => {
    const context = listeningContext({ assistantName: 'JARVIS', userName: 'Cauã', title: 'Padaria', lastReply: '**Qual** é o orçamento?' })
    expect(context).toBe('JARVIS e Cauã conversam sobre Padaria. Qual é o orçamento?')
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

  test('escolhe o reconhecimento mais preciso que cabe no tempo', () => {
    const r = (modelo: 'large-v3-turbo' | 'small' | 'base', segundos: number, texto = 'ok') => ({ modelo, dispositivo: 'cpu', segundos, texto, acertou: true })
    expect(chooseStt([r('large-v3-turbo', 0.4), r('small', 0.2)])).toBe('large-v3-turbo')
    expect(chooseStt([r('large-v3-turbo', 12), r('small', 1.5)])).toBe('small')
    expect(chooseStt([r('large-v3-turbo', 12), r('small', 3.3)])).toBe('small')
    expect(chooseStt([r('small', 1, '')])).toBeNull()
  })

  test('erro na instalação da voz chega à tela com o motivo', async () => {
    // O Bun no lugar do uv: "bun sync" falha, como um uv sync que não deu certo.
    const error = await syncVoicePrograms(process.execPath, tmpdir(), false, new AbortController().signal).catch((e: unknown) => e)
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
    return { ev: 'pronto', stt: 'small', dispositivo: 'cpu', vozes: [], parciais: false, segundosCarga: 0, segundosTranscricaoVazia: 0 } as const
  }
  subscribe(listener: (event: VoiceEvent) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  send(command: Record<string, unknown>) {
    this.sent.push(command)
    // Sintetiza na hora: 0,1 s de áudio por frase.
    if (command.cmd === 'falar') queueMicrotask(() => this.emit({ ev: 'audio', id: command.id as number, pcm: new Uint8Array(4800) }))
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
    call = new Call({
      sessionId,
      engine,
      repo: () => repo,
      events: new EventBus(),
      voice: voice as unknown as VoiceService,
      send: (m) => sent.push(m),
      sendAudio: () => {},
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
