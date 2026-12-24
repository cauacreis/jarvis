// O chamado sem janela. O ícone da bandeja (windows/) avisa que a pessoa chamou, pelo atalho,
// pelo menu ou pelo nome; a conversa acontece por aqui, na sessão dos pedidos rápidos. O
// microfone e a voz vão e vêm por um WebSocket, e o que se vê é um cartão no canto da tela.

import {
  CAMERA_STATES,
  GESTURES,
  isOutside,
  type ActionRecord,
  type CallServerMessage,
  type CallState,
  type CameraState,
  type ChatEvent,
  type CompanionStatus,
  type ConfirmRequest,
  type GestureName,
} from '../../shared/types'
import type { Repo } from '../db/repo'
import type { EventBus } from '../events'
import { errorMessage } from '../http'
import type { Engine } from '../jarvis/engine'
import { Bell, NOTICE_ANSWERS, type BellMessage, type NoticeAnswer } from '../lembretes/aviso'
import type { Reminders } from '../lembretes/lembretes'
import { Outside } from '../llm/fora'
import { Call } from '../voz/ligacao'
import type { VoiceEvent, VoiceService } from '../voz/servico'
import type { Confirmations } from './confirmacao'
import { actOf, cameraWanted, meanings, type Scene, type Sign, toSigns } from './gestos'
import type { Step } from './ordens'

type Microphone = 'fechado' | 'espera' | 'conversa'

export interface Card {
  estado: 'ouvindo' | 'pensando' | 'fazendo' | 'falando' | 'confirmar' | 'erro'
  titulo: string
  /** O que ele entendeu que a pessoa pediu. */
  pedido: string
  texto: string
  itens: string[]
  confirmar?: { id: string; pergunta: string; sim: string; nao: string; perigo: boolean }
  /** Segundos até o cartão sumir sozinho. */
  some?: number
  /** O teclado vai para o cartão: só quando a pessoa chamou para escrever. */
  foco?: boolean
  /** Mostra a última foto recebida em "foto". */
  foto?: boolean
  /** A foto saiu deste computador, para esta IA. */
  para?: string
}

export type ToCompanion =
  | { type: 'config'; nome: string; vozInstalada: boolean; atenderPeloNome: boolean; atalho: string; verGestos: boolean }
  | ({ type: 'cartao' } & Card)
  | { type: 'cartao'; estado: 'oculto' }
  /** A foto que a câmera tirou, em base64: vai uma vez, e o cartão diz quando mostrar. */
  | { type: 'foto'; imagem: string }
  | { type: 'microfone'; modo: Microphone }
  | { type: 'inicio'; on: boolean }
  | { type: 'aviso'; titulo: string; texto: string }
  | { type: 'fala-fim'; id: number }
  | { type: 'pausar' | 'continuar' | 'calar' | 'som' }
  /** Abre a janela do JARVIS nesta página. */
  | { type: 'abrir'; caminho: string }
  /** A câmera fica aberta ou não, e o que cada gesto faz agora. */
  | { type: 'gestos'; camera: boolean; valem: Sign[] }
  /** O gesto foi atendido: o que dizer no aviso. */
  | { type: 'gesto-fez'; texto: string }
  | BellMessage

export type FromCompanion =
  /** "portatil": tem bateria, e então dorme quando a tampa fecha. */
  | { type: 'ola'; portatil?: boolean }
  | { type: 'chamar'; por: 'atalho' | 'menu' }
  | { type: 'texto'; texto: string }
  | { type: 'confirmar'; id: string; sim: boolean }
  | { type: 'fechar' }
  | { type: 'tocando' | 'tocou'; id: number }
  | { type: 'microfone'; ok: boolean; mensagem: string }
  | { type: 'opcao'; nome: 'atenderPeloNome' | 'verGestos'; on: boolean }
  | { type: 'gesto'; gesto: GestureName; vale: string }
  | { type: 'camera'; estado: CameraState; mensagem: string }
  | { type: 'atalho'; ok: boolean }
  | { type: 'inicio'; on: boolean }
  | { type: 'tela'; bloqueada: boolean }
  | { type: 'lembrete'; id: string; fazer: NoticeAnswer }

const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max

/** Confere a forma de um recado do programa antes de usá-lo. */
export function parseCompanionMessage(raw: string): FromCompanion | null {
  let m: Record<string, unknown>
  try {
    m = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return null
  }
  if (!m || typeof m !== 'object') return null
  return wellFormed(m) ? (m as unknown as FromCompanion) : null
}

function wellFormed(m: Record<string, unknown>): boolean {
  switch (m.type) {
    case 'fechar':
      return true
    case 'ola':
      return m.portatil === undefined || typeof m.portatil === 'boolean'
    case 'lembrete':
      return isText(m.id, 64) && NOTICE_ANSWERS.includes(m.fazer as NoticeAnswer)
    case 'chamar':
      return m.por === 'atalho' || m.por === 'menu'
    case 'texto':
      return isText(m.texto, 4000) && m.texto.trim().length > 0
    case 'confirmar':
      return isText(m.id, 64) && typeof m.sim === 'boolean'
    case 'tocando':
    case 'tocou':
      return Number.isInteger(m.id)
    case 'microfone':
      return typeof m.ok === 'boolean' && isText(m.mensagem, 300)
    case 'opcao':
      return (m.nome === 'atenderPeloNome' || m.nome === 'verGestos') && typeof m.on === 'boolean'
    case 'gesto':
      return GESTURES.includes(m.gesto as GestureName) && isText(m.vale, 1000)
    case 'camera':
      return CAMERA_STATES.includes(m.estado as CameraState) && isText(m.mensagem, 300)
    case 'atalho':
      return typeof m.ok === 'boolean'
    case 'inicio':
      return typeof m.on === 'boolean'
    case 'tela':
      return typeof m.bloqueada === 'boolean'
  }
  return false
}

export interface CompanionDeps {
  engine: Engine
  repo: () => Repo
  events: EventBus
  confirmations: Confirmations
  voice: VoiceService
  reminders: Reminders
  /** Deixa pronto o que demora, como a lista de programas. */
  prepare: () => void
  /** A janela do JARVIS está numa ligação, ou instalando a voz: o microfone não é daqui. */
  busy: () => boolean
  /** A ligação da janela, se houver: os gestos também valem nela. */
  windowCall: () => Call | null
  /** As ações no computador estão ligadas? */
  handsOn: () => boolean
  /** Faz sem abrir conversa. Nulo: o pedido precisa de uma. */
  quietly: (order: string | Step, sessionId: string) => Promise<string | null>
  send: (message: ToCompanion) => void
  sendAudio: (bytes: Uint8Array) => void
  log: (message: string, error?: unknown) => void
}

/** Quem está pensando: com uma IA de fora, a conversa sai deste computador, e o cartão diz. */
export const thinkingTitle = (model: string | null) => (isOutside(model) ? `Pensando com a ${Outside.nameOf(model)}` : 'Pensando')

/** Quanto do microfone fica guardado enquanto o reconhecimento carrega: 40 s em pedaços de 20 ms. */
const KEEP_FRAMES = 2000
const DRAW_MS = 60
/** Sem ninguém falar, o cartão some depois disto. */
const QUIET_S = { chamado: 9, pergunta: 14, resposta: 6, erro: 12 }
const RETRY_MS = [3_000, 15_000, 60_000]
/** Experimentar os gestos termina sozinho depois disto: a página pode ter sumido sem avisar. */
const TRY_MS = 120_000

export class Companion {
  private call: Call | null = null
  private state: CallState = 'preparando'
  private card = blank()
  private question: ConfirmRequest | null = null
  private actions: ActionRecord[] = []
  /** A resposta deste chamado foi por escrito: some só depois de dar tempo de ler. */
  private silent = false
  private answered = false
  private drawing: ReturnType<typeof setTimeout> | null = null
  private microphone: Microphone = 'fechado'
  private microphoneError: string | null = null
  /** O que o microfone pegou antes de o reconhecimento estar pronto. */
  private early: Uint8Array[] = []
  private waiting = false
  private failures = 0
  private retry: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private locked = false
  private staring = 0
  private hotkeyOk = true
  private startsWithWindows = false
  /** Avisa os lembretes. Começa quando o programa se apresenta: antes disso não se sabe se a tela está bloqueada. */
  private bell: Bell | null = null
  portable = false
  private camera: CompanionStatus['camera'] = { state: 'fechada', message: '' }
  /** O último recado sobre os gestos, para só mandar o que mudou. O programa começa com a câmera fechada. */
  private sensed = JSON.stringify({ type: 'gestos', camera: false, valem: [] })
  private trying: ReturnType<typeof setTimeout> | null = null
  private readonly off: (() => void)[]

  constructor(private readonly d: CompanionDeps) {
    this.off = [d.voice.subscribe((event) => this.onVoice(event)), d.confirmations.onChange((request, open) => this.onQuestion(request, open))]
  }

  status(): CompanionStatus {
    return { hotkeyOk: this.hotkeyOk, startsWithWindows: this.startsWithWindows, listening: this.waiting, microphone: this.microphoneError, camera: this.camera }
  }

  /** Os ajustes mudaram, ou a voz foi instalada. */
  refresh() {
    if (this.closed) return
    const { assistantName, companion, gestures } = this.d.repo().getSettings()
    this.d.send({ type: 'config', nome: assistantName, vozInstalada: this.hears(), atenderPeloNome: companion.answerByName, atalho: companion.hotkey, verGestos: gestures.on })
    this.sense()
    if (!this.call) void this.awaitName()
  }

  /** A janela vai usar o microfone. */
  async yield() {
    await this.close()
  }

  setStartup(on: boolean) {
    this.d.send({ type: 'inicio', on })
  }

  async end() {
    if (this.closed) return
    this.closed = true
    for (const off of this.off) off()
    if (this.retry) clearTimeout(this.retry)
    if (this.drawing) clearTimeout(this.drawing)
    if (this.trying) clearTimeout(this.trying)
    this.bell?.stop()
    this.d.voice.keepListening(false)
    const call = this.call
    this.call = null
    await call?.end()
  }

  // Do programa

  onMessage(message: FromCompanion) {
    if (this.closed) return
    switch (message.type) {
      case 'ola':
        this.portable = message.portatil === true
        this.refresh()
        this.bell ??= this.ringBell()
        this.sense()
        break
      case 'lembrete':
        this.bell?.answer(message.id, message.fazer)
        break
      case 'chamar':
        this.onSummon()
        break
      case 'texto':
        if (!this.call) void this.open('texto')
        this.silent = true
        this.call?.typed(message.texto.trim())
        break
      case 'confirmar':
        this.d.confirmations.answer(message.id, message.sim, 'clique')
        break
      case 'fechar':
        void this.close()
        break
      case 'tocando':
      case 'tocou':
        this.call?.onClient(message)
        break
      case 'microfone':
        this.onMicrophone(message.ok, message.mensagem)
        break
      case 'opcao': {
        const repo = this.d.repo()
        const { companion, gestures } = repo.getSettings()
        repo.updateSettings(message.nome === 'verGestos' ? { gestures: { ...gestures, on: message.on } } : { companion: { ...companion, answerByName: message.on } })
        this.refresh()
        break
      }
      case 'gesto':
        void this.onGesture(message.gesto, message.vale).catch((error: unknown) => this.d.log('falha ao atender um gesto', error))
        break
      case 'camera':
        this.camera = { state: message.estado, message: message.mensagem }
        break
      case 'atalho':
        this.hotkeyOk = message.ok
        break
      case 'inicio':
        this.startsWithWindows = message.on
        break
      case 'tela':
        // Com a tela bloqueada, quem está falando pode não ser o dono: ninguém é atendido.
        this.locked = message.bloqueada
        this.bell?.update()
        this.sense()
        if (this.locked) void this.close()
        else this.refresh()
        break
    }
    if (['opcao', 'atalho', 'inicio', 'microfone', 'camera'].includes(message.type)) this.d.events.emit({ type: 'status' })
  }

  onAudio(bytes: Uint8Array) {
    if (this.call?.hearing) this.call.onAudio(bytes)
    else if (this.call) {
      this.early.push(bytes.slice())
      if (this.early.length > KEEP_FRAMES) this.early.shift()
    } else if (this.waiting) this.d.voice.sendAudio(bytes)
  }

  private ringBell(): Bell {
    const { reminders, voice, repo, events, send, sendAudio, log } = this.d
    return new Bell({
      reminders,
      voice,
      speech: () => {
        const settings = repo().getSettings()
        return settings.speakReminders ? settings.voice : null
      },
      busy: () => this.call !== null || this.d.busy(),
      locked: () => this.locked,
      open: (path) => {
        // Com a janela já aberta, é ela que muda de página; o programa só a traz para a frente.
        events.emit({ type: 'go', path })
        send({ type: 'abrir', caminho: path })
      },
      send: (message) => {
        send(message)
        this.sense()
      },
      sendAudio,
      log,
    })
  }

  /** O atalho de novo: no meio da resposta, corta e ouve; parado, fecha. */
  private onSummon() {
    if (!this.call) void this.open('chamado')
    else if (this.call.busy) this.call.interrupt()
    else void this.close()
  }

  private onMicrophone(ok: boolean, why: string) {
    this.microphoneError = ok ? null : why
    if (ok || !this.call || this.answered) return
    this.card.texto = `${why} Enquanto isso, dá para escrever.`
    this.draw()
  }

  // A conversa

  private hears() {
    return this.d.voice.missing().length === 0
  }

  /** Termina quando ele já está ouvindo. */
  private async open(by: 'chamado' | 'nome' | 'texto' | 'gesto') {
    const { engine, repo, events, confirmations, voice, log } = this.d
    if (this.locked) return
    if (this.d.busy()) {
      this.d.send({ type: 'cartao', ...blank(), titulo: repo().getSettings().assistantName, texto: 'Já estamos conversando na janela.', some: 5 })
      return
    }
    this.d.prepare()
    this.reset()
    this.waiting = false
    const call: Call = new Call({
      sessionId: repo().quickSession().id,
      engine,
      repo,
      events,
      confirmations,
      voice,
      quick: true,
      send: (message) => {
        if (this.call === call) this.onCall(message)
      },
      sendAudio: this.d.sendAudio,
      log,
    })
    this.call = call
    this.bell?.hush()
    this.draw()
    if (this.hears() && by !== 'nome') {
      this.useMicrophone('conversa')
      if (by === 'chamado') this.d.send({ type: 'som' })
    }
    this.sense()
    await call.start('maos-livres', { halfway: by === 'nome' })
  }

  private async close() {
    const call = this.call
    if (!call) {
      if (this.waiting) this.useMicrophone('fechado')
      this.waiting = false
      return
    }
    this.call = null
    this.reset()
    this.useMicrophone('fechado')
    this.d.send({ type: 'calar' })
    this.d.send({ type: 'cartao', estado: 'oculto' })
    this.sense()
    await call.end()
    this.bell?.update()
    if (!this.call) await this.awaitName()
  }

  private reset() {
    this.state = 'preparando'
    this.card = blank()
    this.actions = []
    this.question = null
    this.silent = false
    this.answered = false
    this.early = []
    if (this.drawing) clearTimeout(this.drawing)
    this.drawing = null
  }

  private onCall(message: CallServerMessage) {
    switch (message.type) {
      case 'pronto':
        for (const bytes of this.early) this.call?.onAudio(bytes)
        this.early = []
        break
      case 'estado':
        this.state = message.estado
        this.sense()
        // Chamado pelo nome: o microfone que tira o eco só entra quando a pessoa termina a frase.
        if (this.hears() && message.estado !== 'escutando' && message.estado !== 'preparando' && message.estado !== 'erro') this.useMicrophone('conversa')
        break
      case 'parcial':
        this.newRequest(message.texto)
        break
      case 'chamou':
        this.newRequest('')
        this.d.send({ type: 'som' })
        break
      case 'chat':
        this.onChat(message.event)
        break
      case 'aviso':
        this.card.texto = message.texto
        this.answered = true
        break
      case 'erro':
        this.card.texto = message.mensagem
        break
      case 'fala-fim':
      case 'pausar':
      case 'continuar':
      case 'calar':
        this.d.send(message)
        return
      case 'fala':
        return
    }
    this.draw()
  }

  private newRequest(text: string) {
    this.card = { ...blank(), pedido: text }
    this.actions = []
    this.answered = false
  }

  private onChat(event: ChatEvent) {
    switch (event.type) {
      case 'start':
        this.newRequest(event.userMessage?.content ?? this.card.pedido)
        this.silent = event.userMessage?.via === 'texto'
        break
      case 'content':
        this.card.texto += event.text
        break
      case 'image': {
        const image = this.d.repo().imageToSee(event.message.id, true)
        if (!image) break
        this.d.send({ type: 'foto', imagem: Buffer.from(image.bytes).toString('base64') })
        const { card } = this
        card.foto = true
        // Quem vai ver a foto pode ser uma IA de fora: o cartão diz, como a janela diz.
        this.d.engine.eyes().then((eyes) => {
          if (!isOutside(eyes)) return
          card.para = Outside.nameOf(eyes)
          this.draw()
        }, () => {})
        break
      }
      case 'action': {
        const at = this.actions.findIndex((a) => a.id === event.action.id)
        if (at < 0) this.actions.push(event.action)
        else this.actions[at] = event.action
        break
      }
      case 'done':
        this.card.texto = event.message.content
        this.answered = true
        break
      case 'error':
        this.answered = true
        break
    }
  }

  private onQuestion(request: ConfirmRequest, open: boolean) {
    this.sense()
    if (!this.call || request.sessionId !== this.call.sessionId) return
    if (open) this.question = request
    else if (this.question?.id === request.id) this.question = null
    this.draw()
  }

  // Os gestos

  /** Conta ao programa o que mudou: a câmera aberta ou não, e o que cada gesto vale agora. */
  sense() {
    if (this.closed) return
    const scene = this.scene()
    const message = { type: 'gestos' as const, camera: cameraWanted(scene), valem: toSigns(meanings(scene)) }
    const text = JSON.stringify(message)
    if (text === this.sensed) return
    this.sensed = text
    this.d.send(message)
  }

  /** Em Ajustes, a pessoa quer ver se ele entende os gestos dela. Nenhum faz nada enquanto isso. */
  tryGestures(on: boolean) {
    if (this.trying) clearTimeout(this.trying)
    this.trying = on ? setTimeout(() => this.tryGestures(false), TRY_MS) : null
    this.sense()
  }

  /** Enquanto ele olha a mão da pessoa, ou o que ela segura, nenhum gesto vale. */
  async still<T>(run: () => Promise<T>): Promise<T> {
    this.staring++
    this.sense()
    try {
      return await run()
    } finally {
      this.staring--
      this.sense()
    }
  }

  private scene(): Scene {
    const { repo, confirmations, windowCall, handsOn } = this.d
    const { gestures, assistantName } = repo().getSettings()
    const call = this.call ?? windowCall()
    return {
      gestures,
      assistantName,
      hands: handsOn(),
      locked: this.locked,
      trying: this.trying !== null,
      staring: this.staring > 0,
      questions: confirmations.list(),
      notice: this.bell?.notice ?? null,
      talk: call && { state: call.phase, asked: call.asked, inWindow: call !== this.call },
    }
  }

  private async onGesture(gesture: GestureName, key: string) {
    // Entre a câmera ver e o recado chegar, a situação pode ter mudado: aí ele já não vale.
    const act = actOf(meanings(this.scene()), gesture, key)
    if (!act) return
    const { events, confirmations, windowCall, quietly, repo, send } = this.d
    switch (act.do) {
      case 'experimentar':
        events.emit({ type: 'gesture', gesture })
        break
      case 'chamar':
        void this.open('chamado')
        break
      case 'fechar':
        void this.close()
        break
      case 'calar':
        ;(this.call ?? windowCall())?.interrupt()
        break
      case 'dizer':
        ;(this.call ?? windowCall())?.signed(act.text)
        break
      case 'responder':
        confirmations.answer(act.id, act.yes, 'gesto')
        break
      case 'lembrete':
        this.bell?.answer(act.id, act.what)
        break
      case 'agir':
      case 'pedir': {
        const order = act.do === 'agir' ? act.step : act.text
        const done = await quietly(order, repo().quickSession().id)
        if (done !== null) send({ type: 'gesto-fez', texto: done.replace(/\.$/, '') })
        else if (act.do === 'pedir' && !this.call) await this.ask(act.text)
        break
      }
    }
  }

  /** O pedido de um gesto que precisa de resposta: vira uma conversa, como se a pessoa tivesse falado. */
  private async ask(text: string) {
    const opened = this.open('gesto')
    const { call } = this
    if (!call) return
    this.newRequest(text)
    this.draw()
    await opened
    if (this.call === call) call.signed(text)
  }

  // O cartão

  /** As mudanças de uma mesma resposta saem juntas, para o cartão não piscar. */
  private draw() {
    this.drawing ??= setTimeout(() => {
      this.drawing = null
      if (this.call) this.d.send({ type: 'cartao', ...this.view() })
    }, DRAW_MS)
  }

  private view(): Card {
    const { card, question, state } = this
    if (question) {
      return {
        ...card,
        estado: 'confirmar',
        titulo: 'Preciso do seu sim',
        texto: '',
        itens: question.details,
        confirmar: { id: question.id, pergunta: question.question, sim: question.yes, nao: 'Cancelar', perigo: question.danger },
      }
    }
    // Uma ação só já está contada na resposta; várias viram uma lista.
    const done = this.actions.filter((a) => a.state !== 'fazendo')
    const itens = done.length > 1 ? done.map((a) => (a.state === 'feito' ? a.title : `${a.title}: ${a.detail}`)) : []
    const running = this.actions.findLast((a) => a.state === 'fazendo')
    const plain = { ...card, texto: plainText(card.texto), itens }
    if (state === 'erro') return { ...plain, estado: 'erro', titulo: 'Não deu certo', some: QUIET_S.erro }
    if (state === 'falando') return { ...plain, estado: 'falando', titulo: this.d.repo().getSettings().assistantName }
    if (state === 'transcrevendo') return { ...plain, estado: 'pensando', titulo: 'Entendendo' }
    if (state === 'pensando' && running) return { ...plain, estado: 'fazendo', titulo: running.title }
    if (state === 'pensando' && card.para) return { ...plain, estado: 'pensando', titulo: `Mostrando a foto para a ${card.para}` }
    if (state === 'pensando') return { ...plain, estado: 'pensando', titulo: thinkingTitle(this.d.repo().getSettings().model) }
    if (!this.hears()) return { ...plain, estado: 'ouvindo', titulo: 'Escreva o que você precisa', foco: !this.answered, some: this.answered ? this.quiet() : undefined }
    if (state === 'escutando') return { ...plain, estado: 'ouvindo', titulo: 'Ouvindo' }
    return { ...plain, estado: 'ouvindo', titulo: this.answered ? 'Pode continuar' : 'Pode falar', some: state === 'preparando' ? undefined : this.quiet() }
  }

  private quiet(): number {
    if (!this.answered) return QUIET_S.chamado
    const text = this.card.texto.trim()
    const spoken = text.endsWith('?') ? QUIET_S.pergunta : QUIET_S.resposta
    // Por escrito, dá tempo de ler com calma.
    return this.silent || !this.hears() ? Math.min(60, spoken + Math.round(text.split(/\s+/).length * 0.4)) : spoken
  }

  // O microfone e o nome

  private useMicrophone(mode: Microphone) {
    if (this.microphone === mode) return
    this.microphone = mode
    this.d.send({ type: 'microfone', modo: mode })
  }

  /** Deixa o microfone aberto esperando o nome, se a pessoa escolheu isso. */
  private async awaitName() {
    const { voice, repo } = this.d
    const settings = repo().getSettings()
    const wanted = settings.companion.answerByName && this.hears()
    voice.keepListening(wanted)
    if (!wanted || this.call || this.closed || this.locked || this.d.busy()) {
      if (!this.call) this.useMicrophone('fechado')
      this.waiting = false
      return
    }
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    try {
      await voice.start({ speak: false })
    } catch (error) {
      this.onVoiceLost(errorMessage(error))
      return
    }
    // Enquanto carregava, a pessoa pode ter chamado pelo atalho, ou mudado de ideia.
    if (this.call || this.closed || this.locked || this.d.busy() || !repo().getSettings().companion.answerByName) return
    const { assistantName, companion } = repo().getSettings()
    voice.send({ cmd: 'ouvir', modo: 'espera', nome: assistantName, sensibilidade: companion.sensitivity, mudo: false, assistenteFalando: false })
    this.waiting = true
    this.useMicrophone('espera')
    // A primeira resposta falada não espera a biblioteca da voz abrir, que é a parte demorada.
    voice.send({ cmd: 'adiantar_voz' })
  }

  private onVoice(event: VoiceEvent) {
    if (this.closed) return
    if (event.ev === 'chamou' && this.waiting && !this.call) {
      this.failures = 0
      void this.open('nome')
    } else if (event.ev === 'descartado' && event.motivo === 'nome' && this.call) {
      // Disse só o nome: agora sim, um toque para a pessoa falar.
      this.d.send({ type: 'som' })
    } else if (event.ev === 'saiu' && this.waiting) {
      this.waiting = false
      this.onVoiceLost('a voz parou enquanto esperava o nome')
    }
  }

  private onVoiceLost(why: string) {
    this.d.log(why)
    this.useMicrophone('fechado')
    const wait = RETRY_MS[this.failures++]
    if (wait) this.retry = setTimeout(() => void this.awaitName(), wait)
    else this.d.send({ type: 'aviso', titulo: 'Parei de atender pelo nome', texto: 'O reconhecimento de voz não está ligando. O atalho de teclado continua valendo.' })
  }
}

const blank = (): Card => ({ estado: 'ouvindo', titulo: '', pedido: '', texto: '', itens: [] })

/** O cartão mostra texto puro. */
function plainText(text: string): string {
  return text
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^(\s*)[-*+]\s+/gm, '$1• ')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
    .trim()
}
