import {
  isOrder,
  isOutside,
  type ActionRecord,
  type ChatEvent,
  type ConcludeEvent,
  type ConsensusDocument,
  type Depth,
  type DepthChoice,
  type Dossier,
  type Message,
  type Phase,
  type QuickAction,
} from '../../shared/types'
import { publicSession, type NewMessage, type Repo, type SessionRow } from '../db/repo'
import type { Actions, Orders, Outcome, Turn } from '../desktop/acoes'
import { aboutThePhoto, asksToLook, asksToRead, medicineIn, mixesTopic, noteName, NOTHING_WRITTEN, orderOnPhoto, pointsAtThing, topicBefore, type PhotoOrder, type PhotoTalk } from '../desktop/olhar'
import { REMINDERS } from '../desktop/catalogo'
import { asksForComputer, asksForTools, type Step } from '../desktop/ordens'
import { asksForReminder, fromForm } from '../lembretes/pedido'
import { fold } from '../desktop/texto'
import type { EventBus } from '../events'
import { errorMessage, HttpError } from '../http'
import { chatText, isAbortError, isSmall, sees, type ChatMessage, type ChatModel, type ChatRequest, type ModelDetails, type ToolCall, type ToolSpec } from '../llm/modelo'
import { EXTRACTION_SAMPLING, LOOKING_SAMPLING, samplingFor, thinkParam, warmThink } from '../llm/tiers'
import { DOSSIER_SCHEMA, dossierToText, isFromPerson, keepWhatPersonSaid, mergeDossier, nameFromPhoto, normalize, parseExtraction } from './dossier'
import {
  actionsNote,
  chatSystemPrompt,
  concludePrompt,
  dossierPrompt,
  expandUserContent,
  fitTranscript,
  formatDate,
  INTERRUPTED_NOTE,
  LOOK_NAME,
  LOOK_READ,
  LOOK_SEARCH,
  LOOK_SEARCH_FORMAT,
  lookPrompt,
  MEDICINE_ENDING,
  NOT_ABLE,
  NOT_DONE,
  NOT_MARKED,
  MEDICINE_NOTE,
  MEDICINE_READ,
  momentNote,
  TELLS_TIME,
  parseProfileProposals,
  photoMention,
  photoText,
  PROFILE_SCHEMA,
  profilePrompt,
  PROMISED,
  readOut,
  REMINDER_FORMAT,
  reminderForm,
  type ProjectContext,
} from './prompts'
import { ClaimGuard, EchoGuard, echoRules, likesEmojis, NO_ECHO, promisesReminder, withoutEcho, withoutEmojis, type EchoRules } from './eco'
import { canThink, gathersForDossier, isSlow, needsThought, paceReminder, resolveDepth, textNotice } from './ritmo'
import { buildWindow, CHARS_PER_TOKEN, dropOldResults, estimateTokens } from './window'

export interface EngineDeps {
  repo: () => Repo
  models: ChatModel
  actions: Actions
  events: EventBus
  /** O modelo deste computador que enxerga, para quando o da conversa só lê texto. */
  eyes: () => Promise<string | null>
  keepAlive: string
  /** Num computador lento, quanto o dossiê espera depois da resposta. */
  dossierDelayMs?: number
  log?: (message: string, error?: unknown) => void
}

export interface ReplyInput {
  mode: 'new' | 'regenerate' | 'edit-last'
  content?: string
  depth: DepthChoice
  action?: QuickAction | null
  /** Mensagem enviada como áudio: o conteúdo é a transcrição dele. */
  audioId?: string
  /** A foto que vai com a mensagem, já enviada. */
  imageId?: string
  /** A câmera está aberta na ligação: "o que é isso?" fala do que está na frente dela. */
  near?: boolean
  /** A pessoa acabou de abrir a câmera: a primeira fala é sobre o que ela mostra. */
  look?: boolean
  /** Resposta de uma ligação: curta, sem Markdown, e a fala da pessoa veio por voz. */
  voice?: boolean
}

interface ModelSetup {
  model: string
  numCtx: number
  details: ModelDetails
}

export interface ReplyContext {
  sessionId: string
  /** Nulo quando o pedido foi entendido por regra e dispensa o modelo. */
  setup: ModelSetup | null
  orders: Orders | null
  depth: Depth
  userMessage: Message | null
  ctrl: AbortController
  voice: boolean
  /** Antes de responder, ele olha pela câmera. */
  look: boolean
  /** A fala é sobre uma foto: a que vem com ela, a que vai ser tirada ou a de há pouco. */
  photo: boolean
  /** A pergunta pede análise: a resposta pode ser mais longa, e quem espera é avisado. */
  elaborate: boolean
  /**
   * Numa ligação, quando a resposta é cortada: o texto a guardar (só o que foi ou
   * vai ser falado) e se ela conta como interrompida. Texto vazio não é salvo.
   */
  keepOnAbort?: () => { text: string; interrupted: boolean }
}

export interface ConcludeContext {
  sessionId: string
  setup: ModelSetup
  ctrl: AbortController
}

/** O que já saiu da resposta em andamento. */
interface Output {
  content: string
  thinking: string
  promptTokens: number | null
  outputTokens: number | null
  doneReason: string | null
}

/** O que veio de uma ida ao modelo. */
interface Asked {
  calls: ToolCall[]
  content: string
  thinking: string | null
  raw: unknown
  /** Ia dizer que marcou um lembrete, sem ter marcado. */
  reminder?: true
}

/** "É um tênis branco da marca X." vira o que se escreve numa busca. */
function searchWords(answer: string, written: string): string {
  let name = answer.split('\n').find((line) => line.trim()) ?? ''
  try {
    name = String((JSON.parse(answer) as { nome?: unknown }).nome ?? '')
  } catch {
    // Um modelo que não segue o campo responde em texto: vale a primeira linha.
  }
  name = name
    .replace(/^\W*(?:(?:isso|isto) )?(?:é|são|parece|parecem) (?:ser )?(?:(?:um|uma|o|a|uns|umas|os|as) )?/i, '')
    .replace(/["“”*_`]/g, '')
    .replace(/[.!\s]+$/, '')
    .trim()
    .slice(0, 80)
  // É pelo código que se acha a solução de um erro.
  const code = /\b0x[0-9a-f]{6,8}\b/i.exec(written)?.[0]
  return code && !name.includes(code) ? `${name} ${code}`.trim() : name
}

/** Há quanto tempo a mensagem foi dita. Sem mensagem, há muito. */
const ageOf = (m: Message | undefined) => (m ? Date.now() - Date.parse(m.createdAt) : Infinity)

interface ChatOptions {
  depth: Depth
  voice?: boolean
  elaborate?: boolean
  tools: ToolSpec[]
  /** O assunto é uma foto: quem não enxerga bem com as instruções longas recebe as curtas. */
  photo?: boolean
  /** Uma foto que ainda não foi enviada, para ler antes. */
  pending?: string | null
  /** O que ele acabou de dizer da foto da última fala, para a conversa responder o resto. */
  seen?: string
  /** Só para dizer o que aparece na foto da última fala, seja qual for a pergunta. */
  /** O que perguntar da foto no lugar do que a pessoa disse. */
  instead?: string
}

const canUseTools = (details: ModelDetails) => details.capabilities.includes('tools')
/** Quantas idas ao modelo uma resposta pode ter para agir no computador. */
const MAX_ROUNDS = { small: 6, large: 20 } as const
/** Escrevem onde estiver o cursor: só fazem sentido se o passo anterior deu certo. */
const NEEDS_THE_PREVIOUS = new Set(['escrever', 'teclas'])
/** Nos pedidos rápidos, o que foi dito há mais tempo já é outro assunto. */
const QUICK_MEMORY_MS = 10 * 60_000
/** O maior pedaço de um arquivo ou de uma janela que o modelo lê por vez. */
const MAX_RESULT_CHARS = 24_000
/** Enquanto só se fala da foto, ela continua à vista por estas falas da pessoa, contando a dela. */
const PHOTO_TALK = 10
/** Nos pedidos rápidos, ou depois de mudar de assunto, "isso" só é a foto até a segunda fala depois dela. */
const PHOTO_NEAR = 2
/** Quantas fotos da conversa um modelo grande vê de uma vez: as últimas. */
const MAX_PHOTOS = 4
/** Uma foto tirada há mais tempo que isto já é outro momento. */
const PHOTO_FRESH_MS = 10 * 60_000
/** Até aqui, "isso" ainda pode ser o que ele acabou de dizer. */
const TALKING_MS = 2 * 60_000
const LOOK_PREDICT = 700
/** Dizer o que se vê, antes da resposta de verdade, cabe em duas frases. */
const NAME_PREDICT = 110
const LOOK_DETAIL = '[Esta pede mais detalhe: pode responder em até oito frases.]'

/** Onde está a foto de que a conversa ainda fala, ou -1. "coming": a fala que está chegando ainda não está na lista. */
function photoInPlay(messages: Message[], coming = false): number {
  let spoken = coming ? 1 : 0
  for (let i = messages.length - 1; i >= 0 && spoken < PHOTO_TALK; i--) {
    const m = messages[i] as Message
    if (m.role !== 'user') continue
    if (m.image) return i
    spoken++
  }
  return -1
}

/** O próximo trecho da resposta, com o espaço que o separa do que já foi dito. */
function join(said: string, next: string): string {
  if (!said.trim()) return next
  return (/\n/.test(said + next) ? '\n\n' : ' ') + next.trimStart()
}

/** Modelo pequeno às vezes devolve a resposta anterior inteira: este começo igual já a entrega. */
const REPEAT_CHARS = 24

const NUM_PREDICT = { rapido: 2048, profundo: 6144 } as const
/** Na ligação a resposta é curta; o limite só evita um monólogo. */
const VOICE_PREDICT = { curta: 500, elaborada: 900 } as const
/** Num computador lento, quem começou a digitar e desistiu não deixa o dossiê para trás. */
const POSTPONED_MS = 45_000
/** Com esta quantidade de mensagens sem entrar no dossiê, ele não espera mais pela pausa. */
const DOSSIER_BACKLOG = 4
const BACKLOG_DELAY_MS = 5000
/** Como uma conversa nova, ainda sem nada: serve para adiantar a leitura da primeira mensagem. */
const BLANK_SESSION: SessionRow = {
  id: '',
  projectId: null,
  kind: 'ideia',
  title: '',
  titleLocked: false,
  status: 'ativa',
  phase: 'ideia',
  quick: false,
  profileSeq: 0,
  createdAt: '',
  updatedAt: '',
  messageCount: 0,
}
const EXTRACTION_PREDICT = 2048
/** Numa IA de fora cada palavra relida custa: o que não couber aqui continua no dossiê. */
const OUTSIDE_CTX = 32_768
const DOCUMENT_PREDICT = 3072
/** De quantas em quantas falas da pessoa o perfil é relido. */
const PROFILE_EVERY = { ideia: 10, apresentacao: 3 } as const

/** Espera que acaba antes se o sinal for abortado. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}

const sameStart = (text: string) => normalize(text).slice(0, 400)

/** Na apresentação e no consenso, recontar o que a pessoa disse é parte do trabalho. */
const recounts = (session: SessionRow, phase: Phase) => session.kind === 'apresentacao' || phase === 'consenso'

/**
 * O motor da conversa: uma resposta por vez em cada sessão e, depois de cada
 * resposta, a atualização do dossiê e do perfil em segundo plano. Uma mensagem
 * nova cancela o segundo plano, para a resposta não esperar na fila do Ollama.
 */
export class Engine {
  private generating = new Map<string, AbortController>()
  /** Onde a pessoa está: a última conversa em que ela começou a escrever ou mandou algo; sem sessão, uma nova. */
  private focus: { sessionId: string | null; projectId: string | null; imageId: string | null } | null = null
  private background = new Map<string, { ctrl: AbortController; again: () => void }>()
  /** Sessões cujo dossiê está sendo atualizado agora (o perfil não conta). */
  private dossierBusy = new Set<string>()
  /**
   * Sessões numa ligação. O segundo plano espera a ligação acabar: ele disputaria o
   * Ollama com a resposta falada e trocaria o prompt guardado, e cada fala ficaria lenta.
   */
  private inCall = new Set<string>()
  private deferred = new Map<string, boolean>()
  /** A leitura antecipada em andamento, e qual leitura já está guardada no Ollama. */
  private warming: { key: string; sessionId: string; ctrl: AbortController; done: Promise<void> } | null = null
  private warm: string | null = null
  private postponed = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private readonly d: EngineDeps) {}

  isGenerating(sessionId: string) {
    return this.generating.has(sessionId)
  }

  isBackgroundBusy(sessionId: string) {
    return this.background.has(sessionId)
  }

  isDossierUpdating(sessionId: string) {
    return this.dossierBusy.has(sessionId)
  }

  anyGenerating() {
    return this.generating.size > 0
  }

  setCall(sessionId: string, on: boolean) {
    if (on) {
      this.inCall.add(sessionId)
      this.makeRoom(sessionId)
      return
    }
    this.inCall.delete(sessionId)
    if (this.inCall.size) return
    const waiting = [...this.deferred]
    this.deferred.clear()
    for (const [id, forceDossier] of waiting) this.scheduleBackground(id, { forceDossier })
  }

  stop(sessionId: string) {
    this.generating.get(sessionId)?.abort()
  }

  cancelBackground(sessionId: string) {
    this.background.get(sessionId)?.ctrl.abort()
  }

  stopAll() {
    for (const ctrl of this.generating.values()) ctrl.abort()
    for (const { ctrl } of this.background.values()) ctrl.abort()
    this.warming?.ctrl.abort()
    for (const timer of this.postponed.values()) clearTimeout(timer)
    this.postponed.clear()
  }

  /** O modelo que olha as fotos: o da conversa, se enxerga, ou outro deste computador. */
  async eyes(): Promise<string | null> {
    const { model } = this.d.repo().getSettings()
    return model && sees(await this.d.models.show(model)) ? model : this.d.eyes()
  }

  /** O modelo da conversa ou, para falar de uma foto, um que enxerga. */
  private async modelSetup(photo = false): Promise<ModelSetup> {
    const settings = this.d.repo().getSettings()
    if (!settings.model) throw new HttpError(409, 'Escolha um modelo em Ajustes antes de conversar.')
    const model = (photo && (await this.eyes())) || settings.model
    const details = await this.d.models.show(model)
    const wanted = isOutside(model) ? OUTSIDE_CTX : settings.numCtx
    const numCtx = details.contextLength ? Math.min(wanted, details.contextLength) : wanted
    return { model, numCtx, details }
  }

  /** O que se sabe de uma foto da conversa: o texto nela, o assunto de antes e se a pergunta que veio com ela já era dos dois. */
  private photoTalk(messages: Message[], at: number) {
    const photo = messages[at] as Message
    const written = this.d.repo().imageToSee(photo.id, true)?.written ?? ''
    const described = messages.slice(at).find((m) => m.role === 'assistant')?.content ?? ''
    const before = messages.slice(0, at).flatMap((m) => (m.role === 'user' ? m.content : []))
    const known = `${written}\n${described}`
    const topic = topicBefore(before, [written])
    const mixed = !medicineIn(known, photo.content).shown && mixesTopic(photo.content, topic)
    // A resposta que juntou os dois já fala da ideia: só a que é da foto tira palavras do assunto.
    return { written, known, mixed, topic: mixed ? topic : topicBefore(before, [known]) }
  }

  /** A fala ainda é sobre a foto? Sem ela, que é a próxima, vale o assunto da última. */
  private onPhoto(session: SessionRow, messages: Message[], said: string | null, coming: boolean): boolean {
    const at = photoInPlay(messages, coming)
    const photo = messages[at]
    if (!photo) return false
    const after = messages.slice(at + 1).flatMap((m) => (m.role === 'user' ? m.content : []))
    // Ao refazer ou corrigir, a fala já está na lista: vale a que veio agora no lugar dela.
    if (said !== null && !coming) {
      if (!after.length) return true
      after.pop()
    }
    if (said !== null) after.push(said)
    // Nos pedidos rápidos a conversa não tem outro assunto, mas o de ontem já passou.
    const { assistantName } = this.d.repo().getSettings()
    const asksComputer = (text: string) => asksForComputer(text) && !orderOnPhoto(text, assistantName)
    if (session.quick) return after.length + (said === null && coming ? 1 : 0) <= PHOTO_NEAR && ageOf(photo) < PHOTO_FRESH_MS && !(said && asksComputer(said))
    const { known, topic, mixed } = this.photoTalk(messages, at)
    // Quem já perguntou da foto pensando na ideia continua na ideia.
    let talk: PhotoTalk = mixed ? 'ideia' : 'foto'
    let about = !mixed
    for (const [i, text] of after.entries()) {
      const order = talk === 'foto' && !!orderOnPhoto(text, assistantName)
      about = order || (aboutThePhoto(text, topic, talk) && (talk === 'foto' || i < PHOTO_NEAR) && !asksForComputer(text))
      if (talk === 'foto' && !about) talk = 'voltou'
      // Como usar um remédio só tem resposta segura nas instruções da foto.
      about ||= medicineIn(known, text).use
    }
    return about
  }

  /** "Olha isso aqui": a pessoa quer que ele abra a câmera agora? */
  private wantsLook(session: SessionRow, input: ReplyInput, content: string, messages: Message[]): boolean {
    if (session.kind !== 'ideia' || input.imageId) return false
    // Ao refazer ou corrigir a última fala, a foto dela continua valendo; o que veio antes é que é a conversa.
    const at = input.mode === 'new' ? messages.length : messages.findLastIndex((m) => m.role === 'user')
    if (messages[at]?.image) return false
    if (this.d.actions.speaksOfGestures(content, session.id, session.quick)) return false
    if (input.look) return true
    const before = messages.slice(0, at)
    const near = session.quick || !!input.near
    // Sem poder abrir a câmera, só responde isso a quem está claramente falando dela.
    if (!near && !this.d.actions.canLook) return false
    const photo = before[photoInPlay(before, true)]
    const shown = !!photo?.image?.camera && ageOf(photo) < PHOTO_FRESH_MS
    const { assistantName } = this.d.repo().getSettings()
    // "Anota isso", com a câmera aberta na ligação, ou "lê isso aqui e salva num arquivo".
    const order = shown ? null : orderOnPhoto(content, assistantName)
    if (order && order.do !== 'nada' && (order.looks ? near : input.near)) return true
    return asksToLook(content, { near, shown, talking: !shown && ageOf(before.at(-1)) < TALKING_MS, assistantName })
  }

  private lock(sessionId: string): AbortController {
    if (this.generating.has(sessionId)) {
      throw new HttpError(409, `${this.d.repo().getSettings().assistantName} ainda está respondendo nesta sessão.`)
    }
    const ctrl = new AbortController()
    this.generating.set(sessionId, ctrl)
    this.focus = { sessionId, projectId: null, imageId: null }
    this.makeRoom(sessionId)
    this.d.events.emit({ type: 'generating', sessionId, on: true })
    return ctrl
  }

  private unlock(sessionId: string, ctrl: AbortController) {
    if (this.generating.get(sessionId) !== ctrl) return
    this.generating.delete(sessionId)
    this.d.events.emit({ type: 'generating', sessionId, on: false })
  }

  // Resposta

  async prepareReply(sessionId: string, input: ReplyInput): Promise<ReplyContext> {
    const repo = this.d.repo()
    const session = repo.getSession(sessionId)
    if (!session) throw new HttpError(404, 'Sessão não encontrada.')
    if (session.status === 'concluida') throw new HttpError(409, 'Esta sessão foi encerrada. Reabra para continuar.')
    const ctrl = this.lock(sessionId)
    try {
      const settings = repo.getSettings()
      const messages = repo.listMessages(sessionId)
      const asked = input.mode === 'regenerate' ? messages.findLast((m) => m.role === 'user') : null
      const content = input.content ?? asked?.content ?? ''
      const action = input.action ?? asked?.action ?? null
      const look = !action && this.wantsLook(session, input, content, messages)
      const withImage = !!input.imageId || (input.mode !== 'new' && !!messages.findLast((m) => m.role === 'user')?.image)
      if (input.imageId && !(await this.eyes())) throw new HttpError(409, 'Nenhum modelo instalado aqui enxerga fotos. Em Ajustes dá para baixar um.')
      // "Abre o Spotify" não passa pelo modelo: sai na hora, e funciona até com o Ollama fechado.
      const orders =
        action || look || withImage || session.kind !== 'ideia'
          ? null
          : await this.d.actions.understand(content, sessionId, {
              quick: session.quick,
              assistantName: settings.assistantName,
              smart: () => this.modelSetup().then(({ details }) => canUseTools(details) && !isSmall(details), () => false),
            })
      const photo = !orders && (look || withImage || this.onPhoto(session, messages, content, input.mode === 'new'))
      const setup = orders ? null : await this.modelSetup(photo)
      if (setup) {
        this.cancelBackground(sessionId)
        this.settle(sessionId)
        // A leitura antecipada desta conversa continua: é o começo da própria resposta.
        if (this.warming && this.warming.sessionId !== sessionId) this.warming.ctrl.abort()
      }
      const elaborate = !!setup && needsThought(content, action)
      const depth = setup ? resolveDepth(input.depth, elaborate, !!thinkParam(setup.details, 'profundo') && canThink(settings, !!input.voice)) : 'rapido'
      const mark = orders ? [] : null
      let userMessage: Message | null = null
      if (input.mode === 'new') {
        userMessage = repo.insertMessage({
          sessionId,
          role: 'user',
          content,
          depth,
          action,
          via: input.voice ? 'voz' : 'texto',
          actions: mark,
        })
        if (input.audioId) repo.attachAudio(input.audioId, userMessage.id)
        if (input.imageId) repo.attachImage(input.imageId, userMessage.id)
        if (input.audioId || input.imageId) userMessage = repo.getMessage(userMessage.id)
      } else if (input.mode === 'regenerate') {
        const last = messages.at(-1)
        const target = last?.role === 'assistant' ? messages.at(-2) : last
        if (!target || target.role !== 'user') throw new HttpError(409, 'Não há resposta para refazer.')
        repo.truncateAfter(sessionId, target.seq)
        repo.updateMessage(target.id, { actions: mark })
      } else {
        const lastUser = messages.findLast((m) => m.role === 'user')
        if (!lastUser) throw new HttpError(409, 'Não há mensagem para editar.')
        repo.truncateAfter(sessionId, lastUser.seq)
        userMessage = repo.updateMessage(lastUser.id, { content, depth, action: null, actions: mark })
      }
      return {
        sessionId,
        setup,
        orders,
        depth,
        userMessage,
        ctrl,
        voice: input.voice ?? false,
        look,
        photo,
        elaborate: elaborate || depth === 'profundo',
      }
    } catch (error) {
      this.unlock(sessionId, ctrl)
      throw error
    }
  }

  streamReply(ctx: ReplyContext): AsyncGenerator<ChatEvent> {
    return ctx.orders ? this.followOrders(ctx, ctx.orders) : this.converse(ctx, ctx.setup as ModelSetup)
  }

  private saveReply(ctx: ReplyContext, reply: Pick<NewMessage, 'content'> & Partial<NewMessage>, started: number): Message {
    const message = this.d.repo().insertMessage({
      ...reply,
      content: reply.content.trim(),
      sessionId: ctx.sessionId,
      role: 'assistant',
      durationMs: Math.round(performance.now() - started),
      via: ctx.voice ? 'voz' : 'texto',
    })
    this.d.events.emit({ type: 'message', sessionId: ctx.sessionId, message })
    if (ctx.photo) this.nameByPhoto(ctx.sessionId)
    return message
  }

  /** O nome que uma conversa só de fotos ganha: o que ele viu na primeira. */
  private photoName(messages: Message[]): string {
    const at = messages.findIndex((m) => m.image)
    return at < 0 ? '' : nameFromPhoto(messages.slice(at).find((m) => m.role === 'assistant')?.content ?? '')
  }

  /** Perguntar o que é uma coisa não faz dossiê, de onde sairia o nome; quando a ideia vier, ela dá o dela. */
  private nameByPhoto(sessionId: string) {
    const repo = this.d.repo()
    const session = repo.getSession(sessionId)
    if (!session || session.quick || session.kind !== 'ideia' || session.title || session.titleLocked) return
    const title = this.photoName(repo.listMessages(sessionId))
    if (!title || this.conversation(sessionId).length) return
    repo.setPhaseAndTitle(sessionId, session.phase, title)
    this.d.events.emit({ type: 'session', session: publicSession(repo.getSession(sessionId) as SessionRow) })
  }

  /** Um pedido entendido por regra: faz e conta o que fez, sem modelo. */
  private async *followOrders(ctx: ReplyContext, orders: Orders): AsyncGenerator<ChatEvent> {
    const { sessionId, ctrl } = ctx
    const started = performance.now()
    const acted: ActionRecord[] = []
    let content = ''
    try {
      yield { type: 'start', userMessage: ctx.userMessage, assistantSeq: this.d.repo().nextSeq(sessionId), notice: null }
      const turn: Turn = { sessionId, ordered: true, tainted: false, changes: 0 }
      let failed = false
      for (const [i, step] of orders.steps.entries()) {
        // "Abre o bloco de notas e digita oi": se ele não abriu, o texto cairia em outra janela.
        if (failed && NEEDS_THE_PREVIOUS.has(step.tool)) break
        const outcome = yield* this.act(step, turn, 0, acted, ctrl.signal, i === 0 ? orders.first : undefined)
        failed = !outcome.ok
        const text = join(content, outcome.say)
        content += text
        yield { type: 'content', text }
      }
      yield { type: 'done', message: this.saveReply(ctx, { content, actions: acted }, started) }
    } catch (error) {
      const aborted = ctrl.signal.aborted || isAbortError(error)
      if (!aborted) this.d.log?.('falha ao atender um pedido', error)
      yield { type: 'done', message: this.saveReply(ctx, { content, actions: acted, interrupted: true }, started) }
      if (!aborted) yield { type: 'error', message: errorMessage(error) }
    } finally {
      this.unlock(sessionId, ctrl)
    }
  }

  /** Faz uma ação, avisando a tela a cada mudança e guardando o que aconteceu em `acted`. */
  private async *act(step: Step, turn: Turn, maxChars: number, acted: ActionRecord[], signal: AbortSignal, planned?: Orders['first']): AsyncGenerator<ChatEvent, Outcome> {
    const running = this.d.actions.run(step, turn, maxChars, signal, planned)
    for (;;) {
      const next = await running.next()
      if (next.done) return next.value
      const at = acted.findIndex((a) => a.id === next.value.id)
      if (at < 0) acted.push(next.value)
      else acted[at] = next.value
      yield { type: 'action', action: next.value }
    }
  }

  /** O que o modelo pode fazer no computador nesta resposta. */
  private toolsFor(session: SessionRow, { details }: ModelSetup, asked: string, saidBefore = ''): ToolSpec[] {
    const { actions } = this.d
    if (session.kind !== 'ideia' || !canUseTools(details)) return []
    if (!isSmall(details)) return actions.tools('todas', sees(details))
    // Ferramenta à mão distrai um modelo pequeno da conversa: só entra quando o assunto é o computador.
    const wanted = session.quick ? asksForTools(asked, saidBefore) || pointsAtThing(asked) : asksForComputer(asked)
    return actions.on && wanted ? actions.tools('basicas', sees(details)) : []
  }

  /** Um pedido de lembrete que a regra não entendeu: o modelo pequeno preenche a ficha, e o programa marca. Nulo: não era um pedido. */
  private async *fillReminder(asked: string, sessionId: string, setup: ModelSetup, acted: ActionRecord[], signal: AbortSignal): AsyncGenerator<ChatEvent, string | null> {
    const quiet: Output = { content: '', thinking: '', promptTokens: null, outputTokens: null, doneReason: null }
    const think = thinkParam(setup.details, 'rapido')
    const options = { ...EXTRACTION_SAMPLING, num_ctx: setup.numCtx, num_predict: NUM_PREDICT.rapido }
    const asking = this.ask({ messages: reminderForm(asked), format: REMINDER_FORMAT, think, options, model: setup.model, keepAlive: this.d.keepAlive }, quiet, NO_ECHO, '', signal)
    let next = await asking.next()
    while (!next.done) next = await asking.next()
    const step = fromForm(next.value.content, asked)
    // A ficha só leva a fala da pessoa: nada do que ele leu antes, num arquivo ou numa página, entra nela.
    return step && (yield* this.act(step, { sessionId, ordered: false, tainted: false, changes: 0, said: asked }, 0, acted, signal)).say
  }

  /** A foto que ele tirou passa a ser da fala da pessoa, e quem está com a conversa aberta a vê. */
  private keepPhoto(sessionId: string, imageId: string): ChatEvent[] {
    const repo = this.d.repo()
    const last = repo.listMessages(sessionId).findLast((m) => m.role === 'user')
    if (!last) return []
    repo.attachImage(imageId, last.id)
    const message = repo.getMessage(last.id) as Message
    this.d.events.emit({ type: 'message', sessionId, message })
    return [{ type: 'image', message }]
  }

  /** A foto como o modelo a vê: a menor num computador lento, que leva segundos para ler cada pedaço. */
  private photoMessage(id: string, model: string, before = ''): ChatMessage | null {
    const repo = this.d.repo()
    const image = repo.imageToSee(id, !isOutside(model) && isSlow(repo.getSettings()))
    return image && { role: 'user', content: photoText(image.written, before), images: [Buffer.from(image.bytes).toString('base64')] }
  }

  /**
   * "Anota isso", "copia esse texto", "pesquisa isso". Enquanto olha uma foto, o modelo pequeno não
   * tem as ferramentas à mão, e diria que anotou. A regra faz, com o texto que o Windows leu ou,
   * se for letra de mão, com o que o modelo copiou.
   */
  private async *doWithPhoto(order: PhotoOrder, ctx: ReplyContext, session: SessionRow, setup: ModelSetup, stored: Message[], written: string, acted: ActionRecord[]): AsyncGenerator<ChatEvent, string> {
    if (order.do === 'nada') return 'Isso eu ainda não sei fazer com uma foto. Dela eu leio, descrevo, anoto e copio o texto, e pesquiso o que é.'
    const search = order.do === 'pesquisar'
    let text = search ? '' : written.trim()
    if (!text) {
      const { messages, think, options } = this.buildLook(session, setup, stored, { depth: 'rapido', voice: ctx.voice, tools: [], instead: search ? LOOK_SEARCH : LOOK_READ })
      const quiet: Output = { content: '', thinking: '', promptTokens: null, outputTokens: null, doneReason: null }
      const asking = this.ask({ messages, think, options, ...(search ? { format: LOOK_SEARCH_FORMAT } : {}), model: setup.model, keepAlive: this.d.keepAlive }, quiet, NO_ECHO, '', ctx.ctrl.signal)
      let next = await asking.next()
      while (!next.done) next = await asking.next()
      text = search ? searchWords(next.value.content, written) : next.value.content.trim()
    }
    if (!text || NOTHING_WRITTEN.test(text)) return search ? 'Não consegui ver o que é. Mostre mais de perto, com luz.' : 'Não achei nada escrito. Mostre mais de perto, com luz.'
    const file = noteName(order.name ?? text)
    const step: Step =
      order.do === 'copiar'
        ? { tool: 'area_de_transferencia', args: { copiar: text } }
        : search
          ? { tool: 'pesquisar_na_web', args: { texto: text, onde: order.where } }
          : { tool: 'criar_arquivo', args: { caminho: file, conteudo: text } }
    const done = yield* this.act(step, { sessionId: ctx.sessionId, ordered: true, tainted: false, changes: 0 }, 0, acted, ctx.ctrl.signal)
    if (!done.ok || search) return done.say
    const said = order.do === 'copiar' ? done.say : `Anotei na área de trabalho, em "${file.replace(/\.txt$/, '')}".`
    const doubt = written ? '' : ' Confira, porque letra de mão eu posso errar.'
    return ctx.voice ? said + doubt : `${said}${doubt}\n\n${readOut(text, false)}`
  }

  /** A resposta do modelo, com quantas idas forem precisas para fazer o que ele pedir no computador. */
  private async *converse(ctx: ReplyContext, setup: ModelSetup): AsyncGenerator<ChatEvent> {
    const { sessionId, depth, ctrl } = ctx
    const repo = this.d.repo()
    const started = performance.now()
    const out: Output = { content: '', thinking: '', promptTokens: null, outputTokens: null, doneReason: null }
    const acted: ActionRecord[] = []
    const save = (interrupted: boolean, content = out.content) => {
      const { promptTokens, outputTokens } = out
      const reply = { content, depth, model: setup.model, thinking: out.thinking.trim() || null, promptTokens, outputTokens, interrupted }
      const message = this.saveReply(ctx, { ...reply, actions: acted.length ? acted : null }, started)
      this.scheduleBackground(sessionId)
      return message
    }

    try {
      const session = repo.getSession(sessionId) as SessionRow
      yield {
        type: 'start',
        userMessage: ctx.userMessage,
        assistantSeq: repo.nextSeq(sessionId),
        // Na ligação, quem avisa é a voz.
        notice: ctx.elaborate && !ctx.voice ? textNotice() : null,
      }
      if (ctx.look) {
        const step = { tool: 'olhar_camera', args: {} }
        const seen = yield* this.act(step, { sessionId, ordered: true, tainted: false, changes: 0 }, 0, acted, ctrl.signal)
        if (!seen.image) {
          // Sem foto não há o que perguntar ao modelo: o motivo é a resposta.
          if (ctx.userMessage) repo.updateMessage(ctx.userMessage.id, { actions: [] })
          yield { type: 'content', text: seen.say }
          yield { type: 'done', message: this.saveReply(ctx, { content: seen.say, actions: acted }, started) }
          return
        }
        yield* this.keepPhoto(sessionId, seen.image)
      }
      const stored = repo.listMessages(sessionId)
      const asked = stored.findLast((m) => m.role === 'user')?.content ?? ''
      /** O que ele já disse da foto, quando a pergunta é dela e da ideia ao mesmo tempo. */
      let seen = ''
      const at = ctx.photo && isSmall(setup.details) ? photoInPlay(stored) : -1
      if (at >= 0) {
        const { written, mixed } = this.photoTalk(stored, at)
        const order = orderOnPhoto(asked, repo.getSettings().assistantName)
        if (order) {
          const content = yield* this.doWithPhoto(order, ctx, session, setup, stored, written, acted)
          yield { type: 'content', text: content }
          yield { type: 'done', message: this.saveReply(ctx, { content, actions: acted.length ? acted : null }, started) }
          return
        }
        if (written && asksToRead(asked, repo.getSettings().assistantName)) {
          // Texto impresso, o Windows lê melhor e mais depressa do que um modelo pequeno.
          const content = readOut(written, ctx.voice)
          yield { type: 'content', text: content }
          yield { type: 'done', message: this.saveReply(ctx, { content, actions: acted.length ? acted : null }, started) }
          return
        }
        if (mixed && !session.quick && stored.at(-1) === stored[at]) {
          // Com a foto, o pequeno só diz bem o que vê; da ideia, quem sabe é a conversa.
          const { messages, think, options } = this.buildLook(session, setup, stored, { depth, voice: ctx.voice, tools: [], instead: LOOK_NAME })
          const look = { messages, think, options: { ...options, num_predict: Math.min(options.num_predict, NAME_PREDICT) }, model: setup.model, keepAlive: this.d.keepAlive }
          seen = (yield* this.ask(look, out, NO_ECHO, '', ctrl.signal)).content.trim()
          if (seen) setup = await this.modelSetup()
        }
      }
      const small = isSmall(setup.details)
      const formed = session.quick && asksForReminder(asked) && (small || !canUseTools(setup.details))
      const marked = formed ? yield* this.fillReminder(asked, sessionId, setup, acted, ctrl.signal) : null
      if (marked) {
        yield { type: 'content', text: marked }
        yield { type: 'done', message: this.saveReply(ctx, { content: marked, actions: acted }, started) }
        return
      }
      const tools = this.toolsFor(session, setup, asked, stored.findLast((m) => m.role === 'assistant')?.content)
      const { tainted, maxChars, budget, looking, medicine: firstMedicine, ...first } = this.buildChat(session, setup, { depth, voice: ctx.voice, elaborate: ctx.elaborate, tools, photo: ctx.photo && !seen, seen })
      this.warm = null
      const previous = session.quick || looking ? '' : sameStart(stored.findLast((m) => m.role === 'assistant' && !isOrder(m))?.content ?? '')
      const back = session.quick || looking ? NO_ECHO : echoRules(stored, setup.details, recounts(session, repo.getDossier(sessionId).dossier.phase))
      // Dizer duas vezes o que há na foto também é repetir.
      const rules = seen ? { ...back, said: [...back.said, seen] } : back
      let request: Omit<ChatRequest, 'model' | 'keepAlive' | 'signal'> = first
      const spoken = stored.filter((m) => m.role === 'user').slice(-3)
      const turn: Turn = { sessionId, ordered: false, tainted, changes: 0, ...(small ? { said: spoken.map((m) => m.content).join('\n') } : {}) }
      let ending = ''
      /** A pergunta é sobre como usar um remédio da foto. Nulo: não é conversa sobre foto. */
      let medicine = firstMedicine
      let minded = false
      for (let round = 0; ; round++) {
        const honest = small && session.quick && !acted.length
        const { calls, reminder, ...said } = yield* this.ask({ ...request, model: setup.model, keepAlive: this.d.keepAlive }, out, round ? NO_ECHO : rules, round ? '' : previous, ctrl.signal, honest)
        if (reminder) {
          // Ele entendeu que era um lembrete, e só disse que marcou: agora marca.
          ending = (formed ? null : yield* this.fillReminder(asked, sessionId, setup, acted, ctrl.signal)) ?? NOT_MARKED
          break
        }
        if (!calls.length) break
        if (round >= (small ? MAX_ROUNDS.small : MAX_ROUNDS.large)) {
          ending = 'Parei aqui, porque já foram muitas ações seguidas. Quer que eu continue?'
          break
        }
        request.messages.push({ role: 'assistant', ...said, toolCalls: calls })
        const outcomes: Outcome[] = []
        for (const call of calls) {
          if (REMINDERS.includes(call.name)) minded = true
          const outcome = yield* this.act({ tool: call.name, args: call.args }, turn, maxChars, acted, ctrl.signal)
          outcomes.push(outcome)
          request.messages.push({ role: 'tool', content: outcome.result, toolCallId: call.id, toolName: call.name })
        }
        const photos = outcomes.flatMap((o) => o.image ?? [])
        for (const id of photos) yield* this.keepPhoto(sessionId, id)
        if (photos.length && small) {
          // O pequeno só enxerga bem com as instruções curtas: a pergunta volta nelas, agora com a foto.
          const { messages, options, think, medicine: seen } = this.buildLook(session, setup, repo.listMessages(sessionId), { depth, voice: ctx.voice, elaborate: ctx.elaborate, tools: [] })
          request = { messages, options, think }
          medicine = seen
          continue
        }
        // Os resultados vêm todos juntos, logo depois dos pedidos; a foto, só então.
        for (const id of photos) {
          const photo = this.photoMessage(id, setup.model)
          if (photo) request.messages.push(photo)
        }
        // Contar o que fez custa outra ida ao modelo, e o pequeno se enrola: a frase pronta diz melhor.
        if (small && outcomes.every((o) => o.closes)) {
          ending = outcomes.map((o) => o.say).join(' ')
          break
        }
        dropOldResults(request.messages, budget)
      }
      // Sem texto legível na foto, é a resposta que mostra que era remédio.
      medicine ||= medicine === false && medicineIn(out.content, asked).use
      if (!ending && medicine && out.content.trim() && !/\bbula\b|farmac/i.test(out.content)) ending = MEDICINE_ENDING
      if (!ending && !minded && !session.quick && promisesReminder(out.content) && !this.d.actions.remindsOf(sessionId)) ending = PROMISED
      if (!ending && !out.content.trim() && acted.length) ending = 'Fiz o que está acima, mas não consegui montar a resposta. Pergunte de novo.'
      if (ending) {
        const text = join(out.content, ending)
        out.content += text
        yield { type: 'content', text }
      }
      if (!out.content.trim()) {
        yield {
          type: 'error',
          message: out.thinking
            ? 'O modelo pensou mas não chegou a responder. Tente de novo ou use o modo Rápido.'
            : 'O modelo não respondeu. Tente de novo.',
        }
        return
      }
      yield { type: 'done', message: save(out.doneReason === 'length') }
    } catch (error) {
      const aborted = ctrl.signal.aborted || isAbortError(error)
      if (!aborted) this.d.log?.('falha na resposta', error)
      const kept = aborted && ctx.keepOnAbort ? ctx.keepOnAbort() : { text: out.content, interrupted: true }
      // O que ele fez no computador fica registrado mesmo que a resposta não tenha saído.
      const keep = !!kept.text.trim() || acted.length > 0
      if (keep) yield { type: 'done', message: save(kept.interrupted, kept.text) }
      if (!aborted) yield { type: 'error', message: errorMessage(error) }
      else if (!keep) yield { type: 'stopped' }
    } finally {
      this.unlock(sessionId, ctrl)
    }
  }

  /** Uma ida ao modelo, já sem a fala da pessoa devolvida nem a resposta anterior repetida. */
  private async *ask(request: ChatRequest, out: Output, rules: EchoRules, previous: string, signal: AbortSignal, honest = false): AsyncGenerator<ChatEvent, Asked> {
    const before = out.thinking
    // O que está entre colchetes é nota nossa, e não a fala.
    const said = (request.messages.findLast((m) => m.role === 'user')?.content ?? '').replace(/\[[^\]]*\]/g, '')
    const plain = likesEmojis(said) ? (text: string) => text : withoutEmojis
    for (let retried = false; ; retried = true) {
      const echo = new EchoGuard(rules)
      const canAct = !!request.tools?.length
      const claims = honest ? new ClaimGuard(canAct) : null
      const calls: ToolCall[] = []
      let raw: unknown
      let content = ''
      let thinking = ''
      const show = (text: string): ChatEvent => {
        // O que ele disse antes de agir fica separado do que diz depois.
        const piece = content ? text : join(out.content, text)
        content += text
        out.content += piece
        return { type: 'content', text: piece }
      }
      // Enquanto o começo for igual ao da resposta anterior, nada é mostrado nem falado.
      let held = ''
      let holding = !retried && previous.length >= REPEAT_CHARS
      let repeated = false
      const attempt = new AbortController()
      for await (const chunk of this.d.models.chat({ ...request, signal: AbortSignal.any([signal, attempt.signal]) })) {
        if (chunk.thinking) {
          const text = thinking || !out.thinking ? chunk.thinking : `\n\n${chunk.thinking}`
          thinking += chunk.thinking
          out.thinking += text
          yield { type: 'thinking', text }
        }
        if (chunk.toolCalls) calls.push(...chunk.toolCalls)
        // O fim da resposta solta o que o filtro ainda segurava.
        const fresh = echo.push(plain(chunk.content)) + (chunk.done ? echo.flush() : '')
        const text = claims ? claims.push(fresh, chunk.done) : fresh
        if (text) {
          held += text
          const start = sameStart(held)
          holding = holding && previous.startsWith(start)
          if (holding && start.length >= REPEAT_CHARS) {
            repeated = true
            break
          }
          if (!holding) {
            yield show(held)
            held = ''
          }
        }
        if (chunk.done) {
          raw = chunk.raw
          out.promptTokens = chunk.promptEvalCount
          out.outputTokens = chunk.evalCount === null ? out.outputTokens : (out.outputTokens ?? 0) + chunk.evalCount
          out.doneReason = chunk.doneReason
        }
        // Com ferramentas, o pedido de ação ainda pode vir depois da frase.
        if (claims?.caught && !canAct) break
      }
      if (claims?.caught && !calls.length) {
        if (!canAct) attempt.abort()
        if (claims.reminder) {
          if (held.trim()) yield show(held)
          return { calls, content, thinking: null, raw: null, reminder: true }
        }
        if (!(content + held).trim()) held = canAct ? NOT_DONE : NOT_ABLE
      }
      // Só devolveu a fala da pessoa: outra tentativa; se der no mesmo, vale o que veio.
      const onlyEcho = !repeated && !calls.length && !(content + held).trim() && echo.dropped.trim() !== ''
      if (onlyEcho && retried) held = echo.dropped
      if (!repeated && (!onlyEcho || retried)) {
        if (held) yield show(held)
        return { calls, content, thinking: thinking || null, raw }
      }
      attempt.abort()
      out.thinking = before
      // Pedir "não repita" não adianta: ele lê o pedido em voz alta. Sem ver a resposta
      // anterior, não tem o que copiar.
      const copied = request.messages.findLastIndex((m) => m.role === 'assistant')
      if (copied >= 0) request.messages.splice(copied, 1)
    }
  }

  /** A conversa sobre uma foto, para um modelo pequeno: instruções curtas, a foto e o que se disse depois dela. */
  private buildLook(session: SessionRow, setup: ModelSetup, stored: Message[], o: ChatOptions) {
    const repo = this.d.repo()
    const settings = repo.getSettings()
    const at = o.pending ? stored.length : photoInPlay(stored)
    // O assunto da conversa não entra aqui: perto da foto, o pequeno dizia que o bilhete falava dele.
    const previous = stored[at - 1]
    const showed = previous?.role === 'assistant' && !!stored[at - 2]?.image && ageOf(previous) < PHOTO_FRESH_MS
    const before = showed ? ` Antes ela mostrou outra coisa, e você disse: "${previous.content.replace(/\s+/g, ' ').slice(0, 200)}"` : ''
    const messages: ChatMessage[] = [
      { role: 'system', content: lookPrompt({ userName: settings.userName, assistantName: settings.assistantName, voice: !!o.voice }) },
      this.photoMessage(o.pending ?? (stored[at] as Message).id, setup.model, before) ?? { role: 'user', content: photoText('') },
    ]
    const talk = stored.slice(at)
    // O remédio aparece no texto da foto, na pergunta ou no que ele já disse dela.
    const shown = o.pending ?? (stored[at] as Message).id
    const known = [repo.imageToSee(shown, true)?.written ?? '', ...talk.flatMap((m) => (m.role === 'assistant' ? m.content : []))].join('\n')
    let medicine = { shown: false, use: false }
    for (const m of talk) {
      if (m.role === 'assistant') {
        if (m.content.trim()) messages.push({ role: 'assistant', content: m.content })
        continue
      }
      // Cada pergunta entra sempre do mesmo jeito: assim o Ollama reaproveita a foto que já leu.
      medicine = medicineIn(known, m.content)
      const detail = needsThought(m.content, m.action) || m.depth === 'profundo'
      const note = medicine.shown ? MEDICINE_NOTE : detail ? LOOK_DETAIL : ''
      const asked = [expandUserContent(m), note].filter(Boolean).join('\n\n')
      messages.push({ role: 'user', content: medicine.use ? MEDICINE_READ : asksToRead(m.content, settings.assistantName) ? LOOK_READ : asked })
    }
    if (o.instead) (messages.at(-1) as ChatMessage).content = o.instead
    const think = thinkParam(setup.details, o.depth)
    const thinkingOn = think !== undefined && think !== false
    return {
      messages,
      think,
      options: { ...LOOKING_SAMPLING, num_ctx: setup.numCtx, num_predict: thinkingOn ? NUM_PREDICT.profundo : LOOK_PREDICT },
      tainted: true,
      maxChars: 0,
      budget: setup.numCtx,
      looking: true,
      medicine: medicine.use,
    }
  }

  private buildChat(session: SessionRow, setup: ModelSetup, o: ChatOptions) {
    const { depth, voice = false, elaborate = false, tools } = o
    const { quick } = session
    const repo = this.d.repo()
    const settings = repo.getSettings()
    const seeing = sees(setup.details)
    if (o.photo && seeing && isSmall(setup.details)) return this.buildLook(session, setup, repo.listMessages(session.id), o)
    const { dossier } = repo.getDossier(session.id)
    const talk = session.kind === 'ideia' && !quick
    const chatting = quick && isSmall(setup.details) && !tools.length && this.d.actions.on
    const system = chatSystemPrompt({
      kind: session.kind,
      userName: settings.userName,
      assistantName: settings.assistantName,
      phase: dossier.phase,
      // Nos pedidos rápidos, o perfil só pesaria para um modelo pequeno.
      profile: quick && isSmall(setup.details) ? [] : repo.listProfile().filter((p) => p.status === 'aprovado'),
      dossierText: talk ? dossierToText(dossier) : '',
      project: talk ? this.projectContext(session) : null,
      today: formatDate(),
      voice,
      outside: isOutside(setup.model),
      quick,
      tools: tools.length > 0,
      chatting,
      camera: tools.some((t) => t.name === 'olhar_camera'),
    })
    const all = repo.listMessages(session.id)
    const stored = quick ? all.filter((m, i) => i === all.length - 1 || Date.now() - Date.parse(m.createdAt) < QUICK_MEMORY_MS) : all
    const recounting = recounts(session, dossier.phase)
    // O modelo pequeno só olha fotos à parte, com as instruções curtas: aqui ele sabe que houve uma.
    const visible = new Set(seeing && !isSmall(setup.details) ? stored.filter((m) => m.image).slice(-MAX_PHOTOS).map((m) => m.id) : [])
    const says = (m: Message, i: number): string => {
      if (m.role !== 'user') {
        const natural = quick || isOrder(m)
        return natural ? m.content : withoutEcho(m.content, echoRules(stored.slice(0, i), setup.details, recounting))
      }
      // Fala cortada na ligação, ou ação feita: a nota vai na fala seguinte da pessoa. Na
      // resposta dele, o modelo pequeno copiava a marca e a lia em voz alta.
      const before = stored[i - 1]
      const cut = before?.role === 'assistant' && before.via === 'voz' && before.interrupted
      const missed = m.image && !visible.has(m.id) ? photoMention(repo.imageToSee(m.id, true)?.written ?? '', i === stored.length - 1 ? o.seen : '') : ''
      const asked = [cut ? INTERRUPTED_NOTE : '', before?.actions?.length ? actionsNote(before.actions) : '', missed, expandUserContent(m)].filter(Boolean).join(' ')
      // Modelo pequeno esquece a regra do começo do prompt, então ela vai junto de cada
      // fala. Em todas, e sempre igual: assim o Ollama reaproveita a leitura da conversa.
      const reminder = quick ? (chatting && !TELLS_TIME.test(fold(m.content)) ? '' : momentNote(m.createdAt)) : paceReminder(i === stored.length - 1 ? { ...m, depth } : m)
      return reminder ? `${asked}\n\n${reminder}` : asked
    }
    /** De que fala veio cada mensagem mandada ao modelo: a foto é uma, e a pergunta sobre ela é outra. */
    const owners: number[] = []
    const history: ChatMessage[] = []
    for (const [i, m] of stored.entries()) {
      const content = says(m, i)
      const photo = visible.has(m.id) ? this.photoMessage(m.id, setup.model) : null
      if (photo && isOutside(setup.model)) {
        // Nem toda IA de fora aceita duas falas seguidas da mesma pessoa.
        history.push({ ...photo, content: `${photo.content}\n\n${content}` })
      } else {
        if (photo) {
          history.push(photo)
          owners.push(i)
        }
        history.push({ role: m.role, content })
      }
      owners.push(i)
    }
    const pending = o.pending && seeing && !isSmall(setup.details) ? this.photoMessage(o.pending, setup.model) : null
    if (pending) history.push(pending)
    let think = thinkParam(setup.details, depth)
    // Na ligação, uma IA de fora pensa menos: a pessoa está esperando na linha.
    if (voice && think === 'high') think = 'medium'
    const thinkingOn = think !== undefined && think !== false
    const thinkingRoom = thinkingOn ? NUM_PREDICT.profundo - NUM_PREDICT.rapido : 0
    // Quem vai agir pode precisar escrever um arquivo inteiro no pedido, mesmo falando pouco.
    const numPredict = voice && !tools.length ? VOICE_PREDICT[elaborate ? 'elaborada' : 'curta'] + thinkingRoom : NUM_PREDICT[depth]
    const maxChars = Math.min(MAX_RESULT_CHARS, Math.floor((setup.numCtx * CHARS_PER_TOKEN) / 4))
    // As ferramentas também ocupam a memória do modelo, e o que elas trazem precisa caber.
    const specs = tools.length ? estimateTokens(JSON.stringify(tools)) : 0
    const room = tools.length ? specs + Math.ceil(maxChars / CHARS_PER_TOKEN) : 0
    const reserve = Math.min(numPredict + room, Math.floor(setup.numCtx * (tools.length ? 0.65 : 0.5)))
    const { messages, dropped } = buildWindow(system, history, setup.numCtx, reserve)
    return {
      messages,
      think,
      ...(tools.length ? { tools } : {}),
      // Num pedido rápido, o pequeno com muito sorteio divaga.
      options: { ...(quick && !thinkingOn && isSmall(setup.details) ? LOOKING_SAMPLING : samplingFor(setup.details.family, thinkingOn)), num_ctx: setup.numCtx, num_predict: numPredict },
      /** Algo lido de um arquivo, de uma página ou de uma foto ainda está nesta conversa. */
      tainted: stored.slice(owners[dropped] ?? stored.length).some((m) => m.image || m.actions?.some((a) => a.read)),
      maxChars,
      looking: false,
      medicine: null,
      budget: setup.numCtx - Math.min(numPredict, Math.floor(setup.numCtx / 2)) - specs,
    }
  }

  private projectContext(session: SessionRow): ProjectContext | null {
    const repo = this.d.repo()
    const project = session.projectId ? repo.getProject(session.projectId) : null
    if (!project) return null
    const others = project.share ? repo.listProjectDossiers(project.id, session.id) : []
    return {
      name: project.name,
      notes: project.notes,
      // Só o que a pessoa disse ou escreveu vale fora da conversa: sugestão do modelo não vira decisão do projeto.
      others: others.map(({ title, dossier, personSeqs }) => ({
        title,
        destination: dossier.destination && isFromPerson(dossier.destination, personSeqs) ? dossier.destination.text : null,
        decisions: dossier.decisions.filter((d) => isFromPerson(d, personSeqs)).map((d) => d.text),
      })),
    }
  }

  /**
   * Faz o Ollama ler a conversa antes da próxima fala. A leitura fica guardada, e a
   * resposta começa bem mais rápido, sobretudo sem placa de vídeo. Sem sessão, lê o
   * começo de uma conversa nova, no projeto em que ela vai nascer.
   */
  async warmup(sessionId: string | null, voice = false, projectId: string | null = null, pending: string | null = null): Promise<void> {
    const session = sessionId ? this.d.repo().getSession(sessionId) : { ...BLANK_SESSION, projectId }
    if (!session || session.status === 'concluida' || this.generating.size) return
    // Só o Ollama guarda a leitura entre um pedido e outro; numa IA de fora, seria pagar à toa.
    if (isOutside(this.d.repo().getSettings().model)) return
    // Uma foto escolhida, ainda sem pergunta, já pode ser lida: é a parte que mais demora.
    const photo = pending && this.d.repo().hasPendingImage(pending) ? pending : null
    const onPhoto = photo !== null || (sessionId !== null && this.onPhoto(session, this.d.repo().listMessages(sessionId), null, true))
    const setup = await this.modelSetup(onPhoto)
    if (isOutside(setup.model)) return
    const { tainted: _tainted, maxChars: _maxChars, budget: _budget, looking: _looking, medicine: _medicine, ...request } = this.buildChat(session, setup, {
      depth: 'rapido',
      voice,
      tools: this.toolsFor(session, setup, ''),
      photo: onPhoto,
      pending: photo,
    })
    if (request.messages.at(-1)?.role !== 'assistant') request.think = warmThink(setup.details, request.think)
    const key = `${setup.model}:${setup.numCtx}:${Bun.hash(JSON.stringify(request.messages))}`
    if (this.warm === key || this.generating.size) return
    if (this.warming?.key === key) return this.warming.done
    this.warming?.ctrl.abort()
    const ctrl = new AbortController()
    const read = async () => {
      for await (const _chunk of this.d.models.chat({
        ...request,
        model: setup.model,
        options: { ...request.options, num_predict: 1 },
        keepAlive: this.d.keepAlive,
        signal: ctrl.signal,
      })) {
        // só a leitura importa
      }
      this.warm = key
    }
    const entry = { key, sessionId: session.id, ctrl, done: Promise.resolve() }
    this.warming = entry
    entry.done = read().finally(() => {
      if (this.warming === entry) this.warming = null
    })
    return entry.done
  }

  /** A pessoa começou a digitar, ou escolheu uma foto: a conversa é lida agora, e não depois do envio. */
  readAhead(sessionId: string | null, projectId: string | null = null, imageId: string | null = null) {
    this.focus = { sessionId, projectId, imageId }
    this.d.actions.prepare()
    if (this.generating.size || this.inCall.size) return
    if (sessionId && this.background.has(sessionId)) {
      // Com placa de vídeo o dossiê termina logo, e a conversa é relida em seguida.
      if (!isSlow(this.d.repo().getSettings())) return
      this.postpone(sessionId)
    }
    this.makeRoom(sessionId)
    void this.warmup(sessionId, false, projectId, imageId).catch((error: unknown) => {
      if (!isAbortError(error)) this.d.log?.('falha ao adiantar a leitura', error)
    })
  }

  /** Relê a conversa em que a pessoa está, que pode não ser a que acabou de ter resposta. */
  private async warmFocus() {
    if (this.focus) await this.warmup(this.focus.sessionId, false, this.focus.projectId, this.focus.imageId)
  }

  /** Num computador lento, o dossiê das outras conversas sai da frente desta: os dois usam o mesmo modelo. */
  private makeRoom(sessionId: string | null) {
    if (!this.background.size || !isSlow(this.d.repo().getSettings())) return
    for (const id of this.background.keys()) if (id !== sessionId) this.postpone(id)
  }

  /** Para o segundo plano de uma conversa e o retoma do começo depois de uma pausa. */
  private postpone(sessionId: string) {
    const job = this.background.get(sessionId)
    if (!job) return
    job.ctrl.abort()
    this.settle(sessionId)
    this.postponed.set(
      sessionId,
      setTimeout(
        () => {
          this.postponed.delete(sessionId)
          if (!this.generating.has(sessionId)) job.again()
        },
        Math.min(POSTPONED_MS, this.d.dossierDelayMs || POSTPONED_MS),
      ),
    )
  }

  private settle(sessionId: string) {
    clearTimeout(this.postponed.get(sessionId))
    this.postponed.delete(sessionId)
  }

  // Segundo plano: dossiê e perfil

  scheduleBackground(sessionId: string, opts: { forceDossier?: boolean } = {}) {
    if (this.inCall.size) {
      this.deferred.set(sessionId, (this.deferred.get(sessionId) ?? false) || (opts.forceDossier ?? false))
      return
    }
    this.cancelBackground(sessionId)
    const ctrl = new AbortController()
    this.background.set(sessionId, { ctrl, again: () => this.scheduleBackground(sessionId, opts) })
    void this.runBackground(sessionId, ctrl.signal, opts.forceDossier ?? false)
      .finally(() => {
        if (this.background.get(sessionId)?.ctrl === ctrl) this.background.delete(sessionId)
      })
      // O dossiê usou o mesmo modelo e apagou a leitura da conversa: refaz enquanto a pessoa lê.
      .then(() => (ctrl.signal.aborted || this.inCall.size ? undefined : this.warmFocus()))
      .catch((error: unknown) => {
        if (!isAbortError(error)) this.d.log?.('falha ao adiantar a leitura', error)
      })
  }

  private async runBackground(sessionId: string, signal: AbortSignal, forceDossier: boolean) {
    const repo = this.d.repo()
    const session = repo.getSession(sessionId)
    if (!session || session.quick) return
    // Computador lento: o dossiê usa o mesmo modelo, e depois dele a conversa inteira precisa
    // ser relida. Então a conversa fica lida logo após a resposta, e o dossiê espera uma pausa.
    // Numa IA de fora, a espera junta várias falas num pedido só.
    if (!forceDossier && this.d.dossierDelayMs && gathersForDossier(repo.getSettings())) {
      while (this.generating.size && !signal.aborted) await pause(50, signal)
      await this.warmFocus().catch(() => {})
      const backlog = repo.countUserMessagesAfter(sessionId, repo.getDossier(sessionId).throughSeq)
      await pause(backlog >= DOSSIER_BACKLOG ? Math.min(BACKLOG_DELAY_MS, this.d.dossierDelayMs) : this.d.dossierDelayMs, signal)
      if (signal.aborted) return
    }
    this.warm = null
    try {
      if (session.kind === 'ideia') await this.updateDossier(sessionId, signal, forceDossier)
      if (repo.countUserMessagesAfter(sessionId, session.profileSeq) >= PROFILE_EVERY[session.kind]) {
        await this.extractProfile(sessionId, signal)
      }
    } catch (error) {
      // O estado do dossiê já foi avisado por updateDossier; aqui só fica o registro.
      if (!signal.aborted && !isAbortError(error)) this.d.log?.('falha no segundo plano', error)
    }
  }

  /**
   * As falas que são conversa: "abre o Spotify" e "que planta é essa?" não entram no dossiê nem
   * no perfil. Um remédio mostrado na câmera já virou premissa de uma cafeteria.
   */
  private conversation(sessionId: string): Message[] {
    const repo = this.d.repo()
    const session = repo.getSession(sessionId)
    if (!session) return []
    const messages = repo.listMessages(sessionId).filter((m) => !isOrder(m))
    let aside = false
    return messages.filter((m, i) => {
      if (m.role === 'user') aside = m.image ? !this.photoTalk(messages, i).mixed : this.onPhoto(session, messages.slice(0, i + 1), m.content, false)
      return !aside
    })
  }

  async updateDossier(sessionId: string, signal: AbortSignal, force = false) {
    const repo = this.d.repo()
    const { dossier, throughSeq } = repo.getDossier(sessionId)
    const messages = this.conversation(sessionId)
    const lastSeq = messages.at(-1)?.seq ?? 0
    let fresh = messages.filter((m) => m.seq > throughSeq)
    if (!fresh.length) {
      if (!force || !messages.length) return
      fresh = messages.slice(-6)
    }
    if (signal.aborted) return
    this.dossierBusy.add(sessionId)
    this.d.events.emit({ type: 'dossier-status', sessionId, state: 'atualizando' })
    // Todo "atualizando" termina em "pronto" ou "erro", aconteça o que acontecer.
    let state: 'pronto' | 'erro' = 'erro'
    try {
      state = await this.extractDossier(sessionId, signal, { dossier, messages, fresh, lastSeq })
    } finally {
      this.dossierBusy.delete(sessionId)
      this.d.events.emit({ type: 'dossier-status', sessionId, state: signal.aborted ? 'pronto' : state })
    }
  }

  private async extractDossier(
    sessionId: string,
    signal: AbortSignal,
    input: { dossier: Dossier; messages: Message[]; fresh: Message[]; lastSeq: number },
  ): Promise<'pronto' | 'erro'> {
    const repo = this.d.repo()
    const { dossier, messages, fresh, lastSeq } = input
    const setup = await this.modelSetup()
    const dossierText = dossierToText(dossier)
    const { assistantName } = repo.getSettings()
    const empty = dossierPrompt({ dossierText, transcript: '', assistantName })
    const room =
      (setup.numCtx - EXTRACTION_PREDICT - estimateTokens(empty.system) - estimateTokens(empty.user)) * CHARS_PER_TOKEN
    const prompt = dossierPrompt({
      dossierText,
      transcript: fitTranscript(fresh, Math.max(1500, room), assistantName),
      assistantName,
    })
    const request = {
      model: setup.model,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ] as ChatMessage[],
      think: thinkParam(setup.details, 'rapido'),
      format: DOSSIER_SCHEMA,
      options: { ...EXTRACTION_SAMPLING, num_ctx: setup.numCtx, num_predict: EXTRACTION_PREDICT },
      keepAlive: this.d.keepAlive,
      signal,
    }
    let extracted = parseExtraction((await chatText(this.d.models, request)).content, lastSeq, assistantName)
    if (!extracted && !signal.aborted) extracted = parseExtraction((await chatText(this.d.models, request)).content, lastSeq, assistantName)
    if (signal.aborted) return 'pronto'
    if (!extracted) return 'erro'
    // Relê o dossiê: a pessoa pode ter editado algo enquanto o modelo trabalhava.
    const current = repo.getDossier(sessionId).dossier
    const heard = messages.map((m) => (m.image ? { ...m, written: repo.imageToSee(m.id, true)?.written ?? '' } : m))
    const merged = mergeDossier(current, keepWhatPersonSaid(extracted, heard, { small: isSmall(setup.details), known: !!current.destination }))
    repo.saveDossier(sessionId, merged, lastSeq)
    const session = repo.getSession(sessionId)
    if (session) {
      // O título nasce da primeira extração e depois fica: mudar a cada resposta confunde a lista.
      const unnamed = !session.title || session.title === this.photoName(repo.listMessages(sessionId))
      const title = !session.titleLocked && unnamed && merged.title ? merged.title : null
      repo.setPhaseAndTitle(sessionId, merged.phase, title)
      const updated = repo.getSession(sessionId)
      if (updated) this.d.events.emit({ type: 'session', session: publicSession(updated) })
    }
    this.d.events.emit({ type: 'dossier', sessionId, dossier: merged })
    return 'pronto'
  }

  async extractProfile(sessionId: string, signal: AbortSignal) {
    const repo = this.d.repo()
    const session = repo.getSession(sessionId)
    if (!session) return
    const messages = this.conversation(sessionId)
    const lastSeq = messages.at(-1)?.seq ?? 0
    const fresh = messages.filter((m) => m.seq > session.profileSeq)
    if (!fresh.some((m) => m.role === 'user')) return
    const setup = await this.modelSetup()
    const settings = repo.getSettings()
    const all = repo.listProfile(true)
    const existing = all.filter((p) => p.status !== 'descartado')
    const empty = profilePrompt({ userName: settings.userName, assistantName: settings.assistantName, existing, transcript: '' })
    const room =
      (setup.numCtx - EXTRACTION_PREDICT - estimateTokens(empty.system) - estimateTokens(empty.user)) * CHARS_PER_TOKEN
    const prompt = profilePrompt({
      userName: settings.userName,
      assistantName: settings.assistantName,
      existing,
      transcript: fitTranscript(fresh, Math.max(1500, room), settings.assistantName),
    })
    const { content } = await chatText(this.d.models, {
      model: setup.model,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      think: thinkParam(setup.details, 'rapido'),
      format: PROFILE_SCHEMA,
      options: { ...EXTRACTION_SAMPLING, num_ctx: setup.numCtx, num_predict: EXTRACTION_PREDICT },
      keepAlive: this.d.keepAlive,
      signal,
    })
    if (signal.aborted) return
    // O que já está no perfil, ou que a pessoa já descartou, não volta como proposta.
    const known = new Set(all.map((p) => normalize(p.text)))
    const personSeqs = new Set(messages.filter((m) => m.role === 'user').map((m) => m.seq))
    for (const proposal of parseProfileProposals(content, lastSeq)) {
      // Observação sem uma fala da pessoa que a sustente não entra.
      if (proposal.source === null || !personSeqs.has(proposal.source)) continue
      const key = normalize(proposal.text)
      if (known.has(key)) continue
      known.add(key)
      repo.insertProfileItem({
        kind: proposal.kind,
        text: proposal.text,
        status: 'proposto',
        sourceSessionId: sessionId,
        sourceSeq: proposal.source,
      })
    }
    repo.setProfileSeq(sessionId, lastSeq)
    this.d.events.emit({ type: 'profile', pending: repo.countProfile('proposto') })
  }

  private scheduleProfile(sessionId: string) {
    this.cancelBackground(sessionId)
    const ctrl = new AbortController()
    this.background.set(sessionId, { ctrl, again: () => this.scheduleProfile(sessionId) })
    void this.extractProfile(sessionId, ctrl.signal)
      .catch((error) => {
        if (!ctrl.signal.aborted && !isAbortError(error)) this.d.log?.('falha ao ler o perfil', error)
      })
      .finally(() => {
        if (this.background.get(sessionId)?.ctrl === ctrl) this.background.delete(sessionId)
      })
  }

  // Encerramento

  async prepareConclude(sessionId: string): Promise<ConcludeContext> {
    const session = this.d.repo().getSession(sessionId)
    if (!session) throw new HttpError(404, 'Sessão não encontrada.')
    if (session.quick) throw new HttpError(409, 'Os pedidos rápidos não têm encerramento.')
    if (session.status === 'concluida') throw new HttpError(409, 'Esta sessão já foi encerrada.')
    const ctrl = this.lock(sessionId)
    try {
      const setup = await this.modelSetup()
      this.cancelBackground(sessionId)
      return { sessionId, setup, ctrl }
    } catch (error) {
      this.unlock(sessionId, ctrl)
      throw error
    }
  }

  async *streamConclude(ctx: ConcludeContext): AsyncGenerator<ConcludeEvent> {
    const { sessionId, setup, ctrl } = ctx
    const repo = this.d.repo()
    try {
      const session = repo.getSession(sessionId) as SessionRow
      let document: ConsensusDocument | null = null

      if (session.kind === 'apresentacao') {
        yield { type: 'status', text: 'Guardando o que aprendi' }
        await this.extractProfile(sessionId, ctrl.signal)
      } else if (session.messageCount > 0) {
        yield { type: 'status', text: 'Atualizando o dossiê' }
        await this.updateDossier(sessionId, ctrl.signal)
        yield { type: 'status', text: 'Escrevendo o documento' }
        const settings = repo.getSettings()
        const { dossier } = repo.getDossier(sessionId)
        const current = repo.getSession(sessionId) as SessionRow
        const talk = this.conversation(sessionId)
        const input = {
          userName: settings.userName,
          assistantName: settings.assistantName,
          today: formatDate(),
          title: current.title,
          dossierText: dossierToText(dossier),
          transcript: '',
        }
        const empty = concludePrompt(input)
        const room =
          (setup.numCtx - DOCUMENT_PREDICT - estimateTokens(empty.system) - estimateTokens(empty.user)) * CHARS_PER_TOKEN
        const prompt = concludePrompt({
          ...input,
          transcript: fitTranscript(talk.length ? talk : repo.listMessages(sessionId), Math.max(1500, room), settings.assistantName),
        })
        let content = ''
        for await (const chunk of this.d.models.chat({
          model: setup.model,
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
          think: thinkParam(setup.details, 'rapido'),
          options: { ...samplingFor(setup.details.family, false), num_ctx: setup.numCtx, num_predict: DOCUMENT_PREDICT },
          keepAlive: this.d.keepAlive,
          signal: ctrl.signal,
        })) {
          if (chunk.content) {
            content += chunk.content
            yield { type: 'content', text: chunk.content }
          }
        }
        if (content.trim()) document = repo.insertDocument(sessionId, content.trim())
      }

      const updated = repo.updateSession(sessionId, { status: 'concluida' }) as SessionRow
      this.d.events.emit({ type: 'session', session: publicSession(updated) })
      this.unlock(sessionId, ctrl)
      // O que a sessão revelou sobre a pessoa vira proposta para o perfil.
      if (session.kind === 'ideia') this.scheduleProfile(sessionId)
      yield { type: 'done', session: publicSession(updated), document }
    } catch (error) {
      const aborted = ctrl.signal.aborted || isAbortError(error)
      if (!aborted) this.d.log?.('falha ao encerrar', error)
      yield { type: 'error', message: aborted ? 'Encerramento interrompido.' : errorMessage(error) }
    } finally {
      this.unlock(sessionId, ctrl)
    }
  }

  refreshDossier(sessionId: string) {
    this.scheduleBackground(sessionId, { forceDossier: true })
  }
}
