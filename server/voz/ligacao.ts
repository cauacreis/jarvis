import type { CallClientMessage, CallMode, CallServerMessage, CallState, Message } from '../../shared/types'
import type { Repo } from '../db/repo'
import type { EventBus } from '../events'
import { errorMessage } from '../http'
import type { Engine, ReplyContext } from '../jarvis/engine'
import { listeningContext, looksLikeEcho, SentenceSplitter, speakable } from './fala'
import type { VoiceEvent, VoiceService } from './servico'

// Uma ligação: a fala da pessoa vira mensagem, a resposta vira voz frase a frase, e
// tudo fica salvo na sessão como numa conversa digitada.

interface Chunk {
  id: number
  text: string
  state: 'gerando' | 'pronto' | 'tocando' | 'tocou'
}

interface Turn {
  ctx: ReplyContext
  chunks: Chunk[]
  splitter: SentenceSplitter
  generating: boolean
  saved: Message | null
  /** A pessoa começou a falar por cima: a voz está pausada até saber se era fala. */
  paused: boolean
  stopped: boolean
  /** A resposta chegou ao tamanho máximo da ligação e a geração foi parada. */
  capped: boolean
  done: Promise<void>
}

export interface CallDeps {
  sessionId: string
  engine: Engine
  repo: () => Repo
  events: EventBus
  voice: VoiceService
  send: (message: CallServerMessage) => void
  sendAudio: (bytes: Uint8Array) => void
  log: (message: string, error?: unknown) => void
}

/** Depois de a voz parar, o que o microfone ouvir neste intervalo ainda pode ser eco. */
const ECHO_WINDOW_MS = 4000
/** Ligação não é palestra: a resposta falada para aqui, mesmo que o modelo queira seguir. */
const MAX_SENTENCES = 5
const MAX_WORDS = 75

export class Call {
  private state: CallState | null = null
  private turn: Turn | null = null
  private queue: Promise<void> = Promise.resolve()
  private off: (() => void) | null = null
  private nextId = 1
  private ended = false
  private ready = false
  private speaking = false
  private echoes = 0
  private lastSpoken = ''
  private lastSpokeAt = 0

  constructor(private readonly d: CallDeps) {}

  get sessionId() {
    return this.d.sessionId
  }

  async start(mode: CallMode) {
    const { engine, sessionId, voice } = this.d
    voice.acquire()
    engine.setCall(sessionId, true)
    this.off = voice.subscribe((event) => this.onVoice(event))
    this.setState('preparando')
    // Enquanto a voz carrega, o Ollama já lê a conversa.
    void engine.warmup(sessionId).catch((error: unknown) => this.d.log('falha ao preparar a conversa', error))
    try {
      const ready = await voice.start(this.d.repo().getSettings().voice.stt)
      if (this.ended) return
      this.ready = true
      this.d.send({ type: 'pronto', stt: ready.stt, dispositivo: ready.dispositivo, parciais: ready.parciais })
      voice.send({ cmd: 'zerar' })
      voice.send({ cmd: 'calar' })
      voice.send({ cmd: 'ouvir', modo: mode, mudo: false, assistenteFalando: false, contexto: this.context() })
      this.setState('ouvindo')
    } catch (error) {
      if (this.ended) return
      this.d.send({ type: 'erro', mensagem: errorMessage(error) })
      this.setState('erro')
    }
  }

  // Da tela

  onAudio(bytes: Uint8Array) {
    if (this.ready && !this.ended) this.d.voice.sendAudio(bytes)
  }

  onClient(message: CallClientMessage) {
    if (this.ended) return
    const { voice } = this.d
    switch (message.type) {
      case 'mudo':
        voice.send({ cmd: 'ouvir', mudo: message.on })
        break
      case 'modo': {
        voice.send({ cmd: 'ouvir', modo: message.modo })
        const repo = this.d.repo()
        repo.updateSettings({ voice: { ...repo.getSettings().voice, mode: message.modo } })
        break
      }
      case 'apertar':
        voice.send({ cmd: 'apertar', baixo: message.baixo })
        break
      case 'tocando': {
        const chunk = this.turn?.chunks.find((c) => c.id === message.id)
        if (!chunk || this.turn?.stopped) break
        chunk.state = 'tocando'
        this.setSpeaking(true)
        if (!this.turn?.paused) this.setState('falando')
        break
      }
      case 'tocou': {
        const turn = this.turn
        const chunk = turn?.chunks.find((c) => c.id === message.id)
        if (!turn || !chunk) break
        chunk.state = 'tocou'
        this.checkTurnEnd(turn)
        break
      }
      case 'interromper':
        this.enqueue(async () => {
          await this.stopTurn()
          this.setState('ouvindo')
        })
        break
      case 'fim':
        void this.end()
        break
    }
  }

  // Do serviço de voz

  private onVoice(event: VoiceEvent) {
    if (this.ended || !this.ready) return
    const turn = this.turn
    switch (event.ev) {
      case 'fala_inicio':
        if (turn && !turn.stopped) {
          // Fala por cima: pausa já, decide quando o texto chegar.
          turn.paused = true
          this.d.voice.send({ cmd: 'segurar', on: true })
          if (this.speaking) this.d.send({ type: 'pausar' })
        }
        this.setState('escutando')
        break
      case 'fala_fim':
        if (!turn) this.setState('transcrevendo')
        break
      case 'parcial':
        this.d.send({ type: 'parcial', texto: event.texto })
        break
      case 'descartado':
        if (turn?.paused) {
          turn.paused = false
          this.d.voice.send({ cmd: 'segurar', on: false })
          if (this.speaking) this.d.send({ type: 'continuar' })
          this.setState(this.speaking ? 'falando' : 'pensando')
        } else if (!turn) {
          this.setState('ouvindo')
        }
        break
      case 'final':
        this.enqueue(() => this.onFinal(event.texto))
        break
      case 'audio': {
        const chunk = turn?.chunks.find((c) => c.id === event.id)
        if (!turn || !chunk || turn.stopped) break
        chunk.state = 'pronto'
        const header = new Uint8Array(4)
        new DataView(header.buffer).setUint32(0, event.id, true)
        const bytes = new Uint8Array(4 + event.pcm.byteLength)
        bytes.set(header)
        bytes.set(event.pcm, 4)
        this.d.send({ type: 'fala', id: event.id, texto: chunk.text, taxa: 24_000, segundos: event.pcm.byteLength / 48_000 })
        this.d.sendAudio(bytes)
        break
      }
      case 'voz_erro': {
        const chunk = turn?.chunks.find((c) => c.id === event.id)
        if (!turn || !chunk) break
        this.d.log(`frase não sintetizada: ${event.mensagem}`)
        chunk.state = 'tocou'
        this.checkTurnEnd(turn)
        break
      }
      case 'erro':
        this.d.log(`voz: ${event.mensagem}`)
        if (event.fatal) {
          this.d.send({ type: 'erro', mensagem: event.mensagem })
          this.setState('erro')
        }
        break
      case 'saiu':
        this.ready = false
        this.d.send({ type: 'erro', mensagem: 'A voz parou. Encerre a ligação e ligue de novo.' })
        this.setState('erro')
        break
    }
  }

  private async onFinal(text: string) {
    if (this.ended) return
    const turn = this.turn
    const recent = Date.now() - this.lastSpokeAt < ECHO_WINDOW_MS
    const spoken = turn ? turn.chunks.map((c) => c.text).join(' ') : recent ? this.lastSpoken : ''
    if (spoken && looksLikeEcho(text, spoken)) {
      this.echoes++
      if (turn?.paused) {
        turn.paused = false
        this.d.voice.send({ cmd: 'segurar', on: false })
        if (this.speaking) this.d.send({ type: 'continuar' })
        this.setState(this.speaking ? 'falando' : 'pensando')
      } else if (!turn) {
        this.setState('ouvindo')
      }
      if (this.echoes === 2) {
        this.d.send({
          type: 'aviso',
          texto: 'O microfone está ouvindo a minha voz. Com fones de ouvido, ou no modo aperte para falar, isso para.',
        })
      }
      return
    }
    let merge = false
    if (turn) merge = !(await this.stopTurn()).trim()
    await this.reply(text, merge)
  }

  // A resposta

  private async reply(text: string, merge: boolean) {
    const { engine, sessionId } = this.d
    const repo = this.d.repo()
    const lastUser = merge ? repo.listMessages(sessionId).findLast((m) => m.role === 'user') : undefined
    let ctx: ReplyContext
    try {
      ctx = await engine.prepareReply(
        sessionId,
        lastUser && repo.listMessages(sessionId).at(-1)?.id === lastUser.id
          ? { mode: 'edit-last', content: `${lastUser.content} ${text}`.trim(), depth: 'rapido', voice: true }
          : { mode: 'new', content: text, depth: 'rapido', voice: true },
      )
    } catch (error) {
      this.d.send({ type: 'aviso', texto: errorMessage(error) })
      this.setState('ouvindo')
      return
    }
    const turn: Turn = {
      ctx,
      chunks: [],
      splitter: new SentenceSplitter(),
      generating: true,
      saved: null,
      paused: false,
      stopped: false,
      capped: false,
      done: Promise.resolve(),
    }
    ctx.keepOnAbort = () =>
      turn.capped && !turn.stopped
        ? { text: turn.chunks.map((c) => c.text).join(' '), interrupted: false }
        : { text: heardText(turn), interrupted: true }
    this.turn = turn
    this.setState('pensando')
    turn.done = (async () => {
      try {
        for await (const event of engine.streamReply(ctx)) {
          if (event.type === 'ping') continue
          this.d.send({ type: 'chat', event })
          if (event.type === 'content' && !turn.stopped && !turn.capped) {
            for (const sentence of turn.splitter.push(event.text)) this.speak(turn, sentence)
            const words = turn.chunks.reduce((n, c) => n + c.text.split(/\s+/).length, 0)
            if (turn.chunks.length >= MAX_SENTENCES || words >= MAX_WORDS) {
              turn.capped = true
              ctx.ctrl.abort()
            }
          }
          if (event.type === 'done') turn.saved = event.message
          if (event.type === 'error') this.d.send({ type: 'aviso', texto: event.message })
        }
      } catch (error) {
        this.d.log('falha na resposta da ligação', error)
      }
      turn.generating = false
      if (!turn.stopped) {
        if (!turn.capped) for (const sentence of turn.splitter.flush()) this.speak(turn, sentence)
        this.checkTurnEnd(turn)
      }
    })()
  }

  private speak(turn: Turn, sentence: string) {
    const text = speakable(sentence)
    if (!/[\p{L}\p{N}]/u.test(text)) return
    const id = this.nextId++
    turn.chunks.push({ id, text, state: 'gerando' })
    const { voice, speed } = this.d.repo().getSettings().voice
    this.d.voice.send({ cmd: 'falar', id, texto: text, voz: voice, velocidade: speed })
  }

  private checkTurnEnd(turn: Turn) {
    if (turn !== this.turn || turn.generating || turn.stopped) return
    if (!turn.chunks.every((c) => c.state === 'tocou')) return
    this.turn = null
    this.lastSpoken = turn.chunks.map((c) => c.text).join(' ')
    this.lastSpokeAt = Date.now()
    this.setSpeaking(false)
    this.d.voice.send({ cmd: 'ouvir', contexto: this.context() })
    if (this.state !== 'escutando') this.setState('ouvindo')
  }

  /** Para a resposta em curso. Devolve o que a pessoa chegou a ouvir. */
  private async stopTurn(): Promise<string> {
    const turn = this.turn
    if (!turn) return ''
    turn.stopped = true
    this.d.voice.send({ cmd: 'calar' })
    this.d.send({ type: 'calar' })
    const heard = heardText(turn)
    if (turn.generating) {
      turn.ctx.ctrl.abort()
      await turn.done
    } else if (turn.saved) {
      const { sessionId, events } = this.d
      const repo = this.d.repo()
      if (!heard.trim()) {
        repo.deleteMessage(turn.saved.id)
        events.emit({ type: 'message-removed', sessionId, messageId: turn.saved.id })
      } else if (turn.chunks.some((c) => c.state !== 'tocou')) {
        const message = repo.updateMessage(turn.saved.id, { content: heard, interrupted: true })
        if (message) events.emit({ type: 'message', sessionId, message })
      }
    }
    if (this.turn === turn) this.turn = null
    if (heard.trim()) {
      this.lastSpoken = heard
      this.lastSpokeAt = Date.now()
    }
    this.setSpeaking(false)
    this.d.voice.send({ cmd: 'ouvir', contexto: this.context() })
    return heard
  }

  async end() {
    if (this.ended) return
    const turn = this.turn
    if (turn) await this.stopTurn()
    this.ended = true
    this.off?.()
    const { voice, engine, sessionId } = this.d
    if (this.ready) {
      voice.send({ cmd: 'calar' })
      voice.send({ cmd: 'zerar' })
      voice.send({ cmd: 'ouvir', mudo: true, assistenteFalando: false })
    }
    voice.release()
    engine.setCall(sessionId, false)
  }

  // Apoio

  private enqueue(task: () => Promise<void>) {
    this.queue = this.queue.then(task).catch((error: unknown) => this.d.log('falha na ligação', error))
  }

  private setState(state: CallState) {
    if (this.state === state || this.ended) return
    this.state = state
    this.d.send({ type: 'estado', estado: state })
  }

  private setSpeaking(on: boolean) {
    if (this.speaking === on) return
    this.speaking = on
    if (this.ready) this.d.voice.send({ cmd: 'ouvir', assistenteFalando: on })
  }

  private context() {
    const repo = this.d.repo()
    const settings = repo.getSettings()
    const session = repo.getSession(this.d.sessionId)
    const lastReply = repo
      .listMessages(this.d.sessionId)
      .findLast((m) => m.role === 'assistant')?.content
    return listeningContext({
      assistantName: settings.assistantName,
      userName: settings.userName,
      title: session?.title ?? null,
      lastReply: lastReply ?? null,
    })
  }
}

/** As frases que já começaram a tocar: é o que a pessoa ouviu, ou começou a ouvir. */
function heardText(turn: Turn): string {
  return turn.chunks
    .filter((c) => c.state === 'tocando' || c.state === 'tocou')
    .map((c) => c.text)
    .join(' ')
}
