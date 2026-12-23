import type { ChatEvent, ConcludeEvent, ConsensusDocument, Depth, DepthChoice, Dossier, Message, QuickAction } from '../../shared/types'
import { publicSession, type Repo, type SessionRow } from '../db/repo'
import type { EventBus } from '../events'
import { errorMessage, HttpError } from '../http'
import { isAbortError, type ChatMessage, type ModelDetails, type Ollama } from '../llm/ollama'
import { EXTRACTION_SAMPLING, samplingFor, thinkParam } from '../llm/tiers'
import { DOSSIER_SCHEMA, dossierToText, isFromPerson, keepWhatPersonSaid, mergeDossier, normalize, parseExtraction } from './dossier'
import {
  chatSystemPrompt,
  concludePrompt,
  dossierPrompt,
  expandUserContent,
  fitTranscript,
  formatDate,
  INTERRUPTED_NOTE,
  parseProfileProposals,
  PROFILE_SCHEMA,
  profilePrompt,
  type ProjectContext,
} from './prompts'
import { canThink, isSlow, needsThought, paceReminder, resolveDepth, textNotice } from './ritmo'
import { buildWindow, CHARS_PER_TOKEN, estimateTokens } from './window'

export interface EngineDeps {
  repo: () => Repo
  ollama: Ollama
  events: EventBus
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
  setup: ModelSetup
  depth: Depth
  userMessage: Message | null
  ctrl: AbortController
  voice: boolean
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
  profileSeq: 0,
  createdAt: '',
  updatedAt: '',
  messageCount: 0,
}
const EXTRACTION_PREDICT = 2048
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

/**
 * O motor da conversa: uma resposta por vez em cada sessão e, depois de cada
 * resposta, a atualização do dossiê e do perfil em segundo plano. Uma mensagem
 * nova cancela o segundo plano, para a resposta não esperar na fila do Ollama.
 */
export class Engine {
  private generating = new Map<string, AbortController>()
  /** Onde a pessoa está: a última conversa em que ela começou a escrever ou mandou algo; sem sessão, uma nova. */
  private focus: { sessionId: string | null; projectId: string | null } | null = null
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

  private async modelSetup(): Promise<ModelSetup> {
    const settings = this.d.repo().getSettings()
    if (!settings.model) throw new HttpError(409, 'Escolha um modelo em Ajustes antes de conversar.')
    const details = await this.d.ollama.show(settings.model)
    const numCtx = details.contextLength ? Math.min(settings.numCtx, details.contextLength) : settings.numCtx
    return { model: settings.model, numCtx, details }
  }

  private lock(sessionId: string): AbortController {
    if (this.generating.has(sessionId)) {
      throw new HttpError(409, `${this.d.repo().getSettings().assistantName} ainda está respondendo nesta sessão.`)
    }
    const ctrl = new AbortController()
    this.generating.set(sessionId, ctrl)
    this.focus = { sessionId, projectId: null }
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
      const setup = await this.modelSetup()
      this.cancelBackground(sessionId)
      this.settle(sessionId)
      // A leitura antecipada desta conversa continua: é o começo da própria resposta.
      if (this.warming && this.warming.sessionId !== sessionId) this.warming.ctrl.abort()
      const messages = repo.listMessages(sessionId)
      const asked = input.mode === 'regenerate' ? messages.findLast((m) => m.role === 'user') : null
      const elaborate = needsThought(input.content ?? asked?.content ?? '', input.action ?? asked?.action ?? null)
      const depth = resolveDepth(input.depth, elaborate, !!thinkParam(setup.details, 'profundo') && canThink(repo.getSettings(), !!input.voice))
      let userMessage: Message | null = null
      if (input.mode === 'new') {
        userMessage = repo.insertMessage({
          sessionId,
          role: 'user',
          content: input.content ?? '',
          depth,
          action: input.action ?? null,
          via: input.voice ? 'voz' : 'texto',
        })
        if (input.audioId) {
          repo.attachAudio(input.audioId, userMessage.id)
          userMessage = repo.getMessage(userMessage.id)
        }
      } else if (input.mode === 'regenerate') {
        const last = messages.at(-1)
        const target = last?.role === 'assistant' ? messages.at(-2) : last
        if (!target || target.role !== 'user') throw new HttpError(409, 'Não há resposta para refazer.')
        repo.truncateAfter(sessionId, target.seq)
      } else {
        const lastUser = messages.findLast((m) => m.role === 'user')
        if (!lastUser) throw new HttpError(409, 'Não há mensagem para editar.')
        repo.truncateAfter(sessionId, lastUser.seq)
        userMessage = repo.updateMessage(lastUser.id, { content: input.content ?? '', depth, action: null })
      }
      return {
        sessionId,
        setup,
        depth,
        userMessage,
        ctrl,
        voice: input.voice ?? false,
        elaborate: elaborate || depth === 'profundo',
      }
    } catch (error) {
      this.unlock(sessionId, ctrl)
      throw error
    }
  }

  async *streamReply(ctx: ReplyContext): AsyncGenerator<ChatEvent> {
    const { sessionId, setup, depth, ctrl } = ctx
    const repo = this.d.repo()
    const started = performance.now()
    let content = ''
    let thinking = ''
    let stats = { promptTokens: null as number | null, outputTokens: null as number | null, doneReason: null as string | null }

    const save = (interrupted: boolean, text = content) => {
      const message = repo.insertMessage({
        sessionId,
        role: 'assistant',
        content: text.trim(),
        thinking: thinking.trim() || null,
        depth,
        model: setup.model,
        promptTokens: stats.promptTokens,
        outputTokens: stats.outputTokens,
        durationMs: Math.round(performance.now() - started),
        interrupted,
        via: ctx.voice ? 'voz' : 'texto',
      })
      this.d.events.emit({ type: 'message', sessionId, message })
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
      const request = this.buildChat(session, setup, depth, ctx.voice, ctx.elaborate)
      this.warm = null
      const previous = sameStart(repo.listMessages(sessionId).findLast((m) => m.role === 'assistant')?.content ?? '')
      for (let retried = false; ; retried = true) {
        // Enquanto o começo for igual ao da resposta anterior, nada é mostrado nem falado.
        let held = ''
        let holding = !retried && previous.length >= REPEAT_CHARS
        let repeated = false
        const attempt = new AbortController()
        for await (const chunk of this.d.ollama.chat({
          ...request,
          model: setup.model,
          keepAlive: this.d.keepAlive,
          signal: AbortSignal.any([ctrl.signal, attempt.signal]),
        })) {
          if (chunk.thinking) {
            thinking += chunk.thinking
            yield { type: 'thinking', text: chunk.thinking }
          }
          if (chunk.content) {
            held += chunk.content
            const start = sameStart(held)
            holding = holding && previous.startsWith(start)
            if (holding && start.length >= REPEAT_CHARS) {
              repeated = true
              break
            }
            if (!holding) {
              content += held
              yield { type: 'content', text: held }
              held = ''
            }
          }
          if (chunk.done) {
            stats = { promptTokens: chunk.promptEvalCount, outputTokens: chunk.evalCount, doneReason: chunk.doneReason }
          }
        }
        if (!repeated) {
          if (held) {
            content += held
            yield { type: 'content', text: held }
          }
          break
        }
        attempt.abort()
        thinking = ''
        // Pedir "não repita" não adianta: ele lê o pedido em voz alta. Sem ver a resposta
        // anterior, não tem o que copiar.
        const copied = request.messages.findLastIndex((m) => m.role === 'assistant')
        if (copied >= 0) request.messages.splice(copied, 1)
      }
      if (!content.trim()) {
        yield {
          type: 'error',
          message: thinking
            ? 'O modelo pensou mas não chegou a responder. Tente de novo ou use o modo Rápido.'
            : 'O modelo não respondeu. Tente de novo.',
        }
        return
      }
      yield { type: 'done', message: save(stats.doneReason === 'length') }
    } catch (error) {
      const aborted = ctrl.signal.aborted || isAbortError(error)
      if (!aborted) this.d.log?.('falha na resposta', error)
      const kept = aborted && ctx.keepOnAbort ? ctx.keepOnAbort() : { text: content, interrupted: true }
      if (kept.text.trim()) yield { type: 'done', message: save(kept.interrupted, kept.text) }
      if (!aborted) yield { type: 'error', message: errorMessage(error) }
      else if (!kept.text.trim()) yield { type: 'stopped' }
    } finally {
      this.unlock(sessionId, ctrl)
    }
  }

  private buildChat(session: SessionRow, setup: ModelSetup, depth: Depth, voice = false, elaborate = false) {
    const repo = this.d.repo()
    const settings = repo.getSettings()
    const { dossier } = repo.getDossier(session.id)
    const system = chatSystemPrompt({
      kind: session.kind,
      userName: settings.userName,
      assistantName: settings.assistantName,
      phase: dossier.phase,
      profile: repo.listProfile().filter((p) => p.status === 'aprovado'),
      dossierText: session.kind === 'ideia' ? dossierToText(dossier) : '',
      project: session.kind === 'ideia' ? this.projectContext(session) : null,
      today: formatDate(),
      voice,
    })
    // Fala cortada na ligação: a nota vai na fala seguinte da pessoa. Na resposta
    // cortada, o modelo pequeno copiava a marca e a lia em voz alta.
    const stored = repo.listMessages(session.id)
    const history: ChatMessage[] = stored.map((m, i) => {
      if (m.role !== 'user') return { role: m.role, content: m.content }
      const before = stored[i - 1]
      const cut = before?.role === 'assistant' && before.via === 'voz' && before.interrupted
      const asked = cut ? `${INTERRUPTED_NOTE} ${expandUserContent(m)}` : expandUserContent(m)
      // Modelo pequeno esquece a regra do começo do prompt, então ela vai junto de cada
      // fala. Em todas, e sempre igual: assim o Ollama reaproveita a leitura da conversa.
      const reminder = paceReminder(i === stored.length - 1 ? { ...m, depth } : m)
      return { role: m.role, content: reminder ? `${asked}\n\n${reminder}` : asked }
    })
    const think = thinkParam(setup.details, depth)
    const thinkingOn = think !== undefined && think !== false
    const thinkingRoom = thinkingOn ? NUM_PREDICT.profundo - NUM_PREDICT.rapido : 0
    const numPredict = voice ? VOICE_PREDICT[elaborate ? 'elaborada' : 'curta'] + thinkingRoom : NUM_PREDICT[depth]
    const reserve = Math.min(numPredict, Math.floor(setup.numCtx / 2))
    const { messages } = buildWindow(system, history, setup.numCtx, reserve)
    return {
      messages,
      think,
      options: { ...samplingFor(setup.details.family, thinkingOn), num_ctx: setup.numCtx, num_predict: numPredict },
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
  async warmup(sessionId: string | null, voice = false, projectId: string | null = null): Promise<void> {
    const session = sessionId ? this.d.repo().getSession(sessionId) : { ...BLANK_SESSION, projectId }
    if (!session || session.status === 'concluida' || this.generating.size) return
    const setup = await this.modelSetup()
    const request = this.buildChat(session, setup, 'rapido', voice)
    const key = `${setup.model}:${setup.numCtx}:${Bun.hash(JSON.stringify(request.messages))}`
    if (this.warm === key || this.generating.size) return
    if (this.warming?.key === key) return this.warming.done
    this.warming?.ctrl.abort()
    const ctrl = new AbortController()
    const read = async () => {
      for await (const _chunk of this.d.ollama.chat({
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

  /** A pessoa começou a digitar: a conversa é lida agora, e não depois do envio. */
  readAhead(sessionId: string | null, projectId: string | null = null) {
    this.focus = { sessionId, projectId }
    if (this.generating.size || this.inCall.size) return
    if (sessionId && this.background.has(sessionId)) {
      // Com placa de vídeo o dossiê termina logo, e a conversa é relida em seguida.
      if (!isSlow(this.d.repo().getSettings())) return
      this.postpone(sessionId)
    }
    this.makeRoom(sessionId)
    void this.warmup(sessionId, false, projectId).catch((error: unknown) => {
      if (!isAbortError(error)) this.d.log?.('falha ao adiantar a leitura', error)
    })
  }

  /** Relê a conversa em que a pessoa está, que pode não ser a que acabou de ter resposta. */
  private async warmFocus() {
    if (this.focus) await this.warmup(this.focus.sessionId, false, this.focus.projectId)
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
    if (!session) return
    // Computador lento: o dossiê usa o mesmo modelo, e depois dele a conversa inteira precisa
    // ser relida. Então a conversa fica lida logo após a resposta, e o dossiê espera uma pausa.
    if (!forceDossier && this.d.dossierDelayMs && isSlow(repo.getSettings())) {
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

  async updateDossier(sessionId: string, signal: AbortSignal, force = false) {
    const repo = this.d.repo()
    const { dossier, throughSeq } = repo.getDossier(sessionId)
    const messages = repo.listMessages(sessionId)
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
    let extracted = parseExtraction((await this.d.ollama.chatText(request)).content, lastSeq)
    if (!extracted && !signal.aborted) extracted = parseExtraction((await this.d.ollama.chatText(request)).content, lastSeq)
    if (signal.aborted) return 'pronto'
    if (!extracted) return 'erro'
    // Relê o dossiê: a pessoa pode ter editado algo enquanto o modelo trabalhava.
    const merged = mergeDossier(repo.getDossier(sessionId).dossier, keepWhatPersonSaid(extracted, messages))
    repo.saveDossier(sessionId, merged, lastSeq)
    const session = repo.getSession(sessionId)
    if (session) {
      // O título nasce da primeira extração e depois fica: mudar a cada resposta confunde a lista.
      const title = !session.titleLocked && !session.title && merged.title ? merged.title : null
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
    const messages = repo.listMessages(sessionId)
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
    const { content } = await this.d.ollama.chatText({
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
          transcript: fitTranscript(repo.listMessages(sessionId), Math.max(1500, room), settings.assistantName),
        })
        let content = ''
        for await (const chunk of this.d.ollama.chat({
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
