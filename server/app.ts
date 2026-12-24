import type { Server, ServerWebSocket, WebSocketHandler } from 'bun'
import { mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join, normalize as normalizePath, sep } from 'node:path'
import { readRepeat } from '../shared/calendario'
import {
  DEPTH_CHOICES,
  CONTEXT_SIZES,
  DEFAULT_ASSISTANT_NAME,
  DOSSIER_SECTIONS,
  FREE_GESTURES,
  GESTURE_TIMES,
  HANDS_MODES,
  IMAGE_SIDE,
  IMAGE_SMALL_SIDE,
  LIMITS,
  ONLY_PHOTO,
  PATH_STATUSES,
  PROFILE_KINDS,
  QUICK_ACTION_LABELS,
  QUICK_ACTIONS,
  isOutside,
  PROVIDER_IDS,
  REMINDER_KINDS,
  SENSITIVITIES,
  VOICES,
  type AudioEvent,
  type CompanionSettings,
  type GestureSettings,
  type DossierEdit,
  type HardwareInfo,
  type InstalledModel,
  type ProfileData,
  type Project,
  type PullEvent,
  type Reminder,
  type ReminderList,
  type SessionDetail,
  type SessionStatus,
  type Settings,
  type CallClientMessage,
  type SpeedEvent,
  type VoiceInstallEvent,
  type VoiceSettings,
  type VoiceStatus,
  type SpeedReport,
  type SpeedResult,
  type StatusInfo,
  type TuneResult,
} from '../shared/types'
import { DEFAULT_PORT, type Config } from './config'
import { backupTo, openDatabase, validateBackupFile } from './db/database'
import { publicSession, Repo, type SessionRow } from './db/repo'
import { exportConversations, IMPORT_LIMIT_BYTES, importConversations, NOT_AN_EXPORT, parseConversationsFile } from './db/transfer'
import { Actions } from './desktop/acoes'
import { Companion, parseCompanionMessage } from './desktop/companheiro'
import { Confirmations } from './desktop/confirmacao'
import { Refusal, WindowsHands, type Hands } from './desktop/maos'
import { normalizeHotkey } from './desktop/teclas'
import { EventBus } from './events'
import {
  boolean,
  errorMessage,
  HttpError,
  integer,
  json,
  ndjson,
  oneOf,
  optionalText,
  readJson,
  Router,
  text,
} from './http'
import { fromCamera, IMAGE_UPLOAD_LIMIT, legible, parseImageUpload, type CameraPhoto } from './imagem'
import { applyEdit, DossierEditError, isDossierEmpty } from './jarvis/dossier'
import { Engine } from './jarvis/engine'
import { type About, readSentence } from './lembretes/ferramentas'
import { MAX_REMINDERS, Reminders } from './lembretes/lembretes'
import { asksForReminder } from './lembretes/pedido'
import { readWhen } from './lembretes/quando'
import { attachment, datasetJsonl, sessionMarkdown, slugify } from './jarvis/export'
import { apresentacaoAbertura, chatSystemPrompt, formatDate } from './jarvis/prompts'
import { detectMachine } from './llm/hardware'
import { systemKeys, type KeyStore } from './llm/chaves'
import { checkAddress, Outside, routeModels, type OutsideDeps } from './llm/fora'
import { isAbortError, ModelError, sees } from './llm/modelo'
import { Ollama } from './llm/ollama'
import { measureModel, recommend } from './llm/speed'
import { EXTRACTION_SAMPLING, EYES, pickTier, qualityRank, samplingFor, thinkParam, tierModels } from './llm/tiers'
import { checkRequest, createGuard, withSecurityHeaders } from './security'
import { AUDIO_UPLOAD_LIMIT, parseAudioUpload } from './voz/audio'
import { cleanPartial, findUv, installVoice } from './voz/instalar'
import { speakable } from './voz/fala'
import { inWords } from './voz/numeros'
import { Call } from './voz/ligacao'
import { VoiceService, voicePaths } from './voz/servico'

export interface CallSocketData {
  /** Veio do ícone da bandeja, e não da janela. */
  fromTray?: boolean
  companion?: Companion
  sessionId: string
  call: Call | null
}

export interface App {
  fetch(req: Request, server?: Server<CallSocketData>): Promise<Response | undefined>
  websocket: WebSocketHandler<CallSocketData>
  close(): void
  engine: Engine
}

/** PCM de 16 bits, mono, num arquivo WAV. */
export function wavFile(pcm: Uint8Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.byteLength)
  const v = new DataView(out.buffer)
  const ascii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[offset + i] = s.charCodeAt(i)
  }
  ascii(0, 'RIFF')
  v.setUint32(4, 36 + pcm.byteLength, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  ascii(36, 'data')
  v.setUint32(40, pcm.byteLength, true)
  out.set(pcm, 44)
  return out
}

const CALL_MESSAGES = new Set(['mudo', 'modo', 'apertar', 'tocando', 'tocou', 'interromper', 'camera', 'imagem', 'fim'])

/** Confere a forma de uma mensagem da tela na ligação antes de usá-la. */
export function parseCallMessage(raw: string): CallClientMessage | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object') return null
  const m = value as Record<string, unknown>
  if (typeof m.type !== 'string' || !CALL_MESSAGES.has(m.type)) return null
  if ((m.type === 'mudo' || m.type === 'camera') && typeof m.on !== 'boolean') return null
  if (m.type === 'imagem' && m.id !== null && (typeof m.id !== 'string' || m.id.length > 64)) return null
  if (m.type === 'modo' && m.modo !== 'maos-livres' && m.modo !== 'aperte') return null
  if (m.type === 'apertar' && typeof m.baixo !== 'boolean') return null
  if ((m.type === 'tocando' || m.type === 'tocou') && !Number.isInteger(m.id)) return null
  return m as unknown as CallClientMessage
}

type Log = (message: string, error?: unknown) => void

const GB = 1024 ** 3
const gb = (bytes: number) => Math.round((bytes / GB) * 10) / 10
/** Os áudios das conversas moram no banco, então a cópia de segurança pode crescer bastante. */
export const RESTORE_LIMIT = 2 * GB
/** Um áudio cujo trecho mais alto fica abaixo disto não tem ninguém falando. */
const SILENT_DB = -50
/** Um áudio ou uma foto que não virou mensagem em um dia não vai virar mais. */
const STALE_MS = 24 * 60 * 60_000
/** Ler o texto impresso de uma foto leva um décimo de segundo. Se passar disto, a foto segue sem ele. */
const READ_PHOTO_MS = 1500

/** Os já feitos que a tela mostra. */
const DONE_SHOWN = 20
const WHEN_MISSING = {
  quando: 'Não entendi quando. Tente "amanhã às 9" ou "daqui a 20 minutos".',
  hora: 'Falta a hora. Tente "amanhã às 9".',
  passou: 'Essa hora já passou.',
}

const defaultLog: Log = (message, error) => console.error(`[jarvis] ${message}`, error ?? '')

function parseEdit(body: Record<string, unknown>): DossierEdit {
  const op = oneOf(body.op, ['edit', 'add', 'remove', 'pin', 'status'] as const, 'op')
  if (op === 'status') {
    return {
      op,
      id: text(body.id, 'id', 64),
      status: oneOf(body.status, PATH_STATUSES, 'status'),
      reason: optionalText(body.reason, 'reason', LIMITS.dossierItem),
    }
  }
  const section = oneOf(body.section, DOSSIER_SECTIONS, 'section')
  switch (op) {
    case 'add':
      return { op, section, text: text(body.text, 'text', LIMITS.dossierItem) }
    case 'edit':
      return { op, section, id: text(body.id, 'id', 64), text: text(body.text, 'text', LIMITS.dossierItem) }
    case 'remove':
      return { op, section, id: text(body.id, 'id', 64) }
    case 'pin':
      return { op, section, id: text(body.id, 'id', 64), pinned: boolean(body.pinned, 'pinned') }
  }
}

export interface AppDeps {
  voice?: VoiceService
  hands?: Hands
  keys?: KeyStore
  outsideUrls?: OutsideDeps['baseUrls']
  /** O relógio dos lembretes, para os testes. */
  now?: () => Date
}

export function createApp(config: Config, log: Log = defaultLog, deps: AppDeps = {}): App {
  mkdirSync(config.dataDir, { recursive: true })
  const dbFile = join(config.dataDir, 'jarvis.db')
  const backupsDir = join(config.dataDir, 'backups')
  let db = openDatabase(dbFile, backupsDir)
  let repo = new Repo(db)
  const ollama = new Ollama(config.ollamaUrl)
  const outside = new Outside({
    // Um JARVIS de teste, em outra porta, não enxerga as chaves do de verdade.
    keys: deps.keys ?? systemKeys(config.port === DEFAULT_PORT ? 'JARVIS' : `JARVIS-${config.port}`),
    address: () => repo.getSettings().outsideAddress,
    baseUrls: deps.outsideUrls,
  })
  const events = new EventBus()
  const hands = deps.hands ?? new WindowsHands(config.programExe, log)
  const confirmations = new Confirmations(events)
  const reminders = new Reminders({ repo: () => repo, now: deps.now, log })
  /** Enquanto ele olha o que a pessoa mostra, os gestos dela não valem como ordem. */
  const still = <T>(run: () => Promise<T>): Promise<T> => companion?.still(run) ?? run()
  const actions: Actions = new Actions({
    hands,
    closed: config.closedFolders,
    fixed: config.fixedFolders,
    confirmations,
    settings: () => repo.getSettings(),
    camera: { live: () => activeCall?.call.showing ?? false, eyes: () => engine.eyes(), shoot: takePhoto },
    gestures: {
      watched: () => companion !== null,
      change: (next) => {
        repo.updateSettings({ gestures: { ...repo.getSettings().gestures, ...next } })
        companion?.refresh()
        events.emit({ type: 'status' })
      },
      still,
    },
    reminders,
    about: aboutReminder,
    portable: () => companion?.portable ?? false,
    log,
  })
  const engine: Engine = new Engine({
    repo: () => repo,
    models: routeModels(ollama, outside),
    actions,
    events,
    eyes: localEyes,
    keepAlive: config.keepAlive,
    dossierDelayMs: config.dossierDelayMs,
    log,
  })
  const guard = createGuard(config.port, config.devOrigins, ['/api/restore', '/api/audios', '/api/imagens'])
  const router = new Router()

  // As peças não mudam com o app aberto; a memória livre muda, e é relida a cada 10 min
  // ou quando a pessoa pede um teste novo.
  let hardwareCache: { at: number; info: HardwareInfo } | null = null
  async function hardware(fresh = false): Promise<HardwareInfo> {
    if (!fresh && hardwareCache && Date.now() - hardwareCache.at < 600_000) return hardwareCache.info
    const machine = await detectMachine()
    const info: HardwareInfo = { ...machine, tier: pickTier(machine.gpus, machine.ramGb) }
    hardwareCache = { at: Date.now(), info }
    return info
  }
  let speedRunning = false

  // Voz
  const voicePathsAll = voicePaths(config.voiceDir)
  const voice = deps.voice ?? new VoiceService(voicePathsAll, log)
  let installingVoice: AbortController | null = null
  let activeCall: { call: Call; ws: ServerWebSocket<CallSocketData> } | null = null
  let companion: Companion | null = null
  cleanPartial(voicePathsAll)
  repo.deleteStaleAudios(new Date(Date.now() - STALE_MS))
  repo.deleteStaleImages(new Date(Date.now() - STALE_MS))
  reminders.subscribe(() => events.emit({ type: 'reminders' }))
  reminders.start()

  // Lembretes

  /** Do que se falava quando a pessoa disse "me lembra disso". */
  function aboutReminder(sessionId: string): About {
    const session = repo.getSession(sessionId)
    const before = repo.listMessages(sessionId).findLast((m) => m.role === 'user' && !asksForReminder(m.content))
    return { sessionId: session?.kind === 'ideia' && !session.quick ? session.id : null, title: session?.title ?? '', before: before?.content ?? '' }
  }

  function requireReminder(id: string): Reminder {
    const reminder = reminders.get(id)
    if (!reminder) throw new HttpError(404, 'Esse lembrete não está mais marcado.')
    return reminder
  }

  // Fotos

  /** O modelo deste computador que vê fotos: o indicado para isso ou, sem ele, o melhor que houver. */
  async function localEyes(): Promise<string | null> {
    const rank = (name: string) => (name === EYES ? -1 : qualityRank(name))
    for (const { name } of (await ollama.tags()).toSorted((a, b) => rank(a.name) - rank(b.name))) {
      if (sees(await ollama.show(name))) return name
    }
    return null
  }

  /** Na ligação com a câmera aberta, a imagem é a que a pessoa está vendo na tela. Fora dela, a câmera abre só para a foto. */
  async function takePhoto(): Promise<string> {
    if (activeCall?.call.showing) {
      const shown = await activeCall.call.photo()
      if (shown && repo.hasPendingImage(shown)) return shown
      throw new Refusal('Não recebi a imagem da câmera. Tente de novo.')
    }
    const photo = fromCamera(await still(() => hands.ask<CameraPhoto>('foto', { lado: IMAGE_SIDE, menor: IMAGE_SMALL_SIDE })))
    if (!photo) throw new Refusal('A câmera devolveu uma imagem com defeito. Tente de novo.')
    return repo.insertImage(photo)
  }

  /** O texto impresso na foto, lido pelo próprio Windows. Sem ele, o modelo lê sozinho. */
  async function printedText(photo: Uint8Array): Promise<string> {
    if (!hands.ready) return ''
    const read = hands.ask<{ texto: string }>('texto-da-imagem', { imagem: Buffer.from(photo).toString('base64') }).then(
      (r) => legible(r.texto),
      () => '',
    )
    return Promise.race([read, Bun.sleep(READ_PHOTO_MS).then(() => '')])
  }

  function voiceStatus(): VoiceStatus {
    const info = voice.info()
    return {
      state: info.state,
      missing: voice.missing(),
      error: info.error,
      canInstall: findUv() !== null,
      installing: installingVoice !== null,
    }
  }

  function requireSession(id: string): SessionRow {
    const session = repo.getSession(id)
    if (!session) throw new HttpError(404, 'Sessão não encontrada.')
    return session
  }

  /** Conversa que nasceu e não guardou nada, como a de um áudio sem fala. */
  function isBlank(id: string): boolean {
    const session = repo.getSession(id)
    if (!session || session.kind !== 'ideia' || session.titleLocked || session.messageCount > 0) return false
    return isDossierEmpty(repo.getDossier(id).dossier) && !engine.isGenerating(id) && activeCall?.call.sessionId !== id
  }

  function requireProject(id: string): Project {
    const project = repo.getProject(id)
    if (!project) throw new HttpError(404, 'Projeto não encontrado.')
    return project
  }

  /** O projeto que veio no pedido: o id de um que existe, ou nenhum. */
  function projectIdFrom(value: unknown): string | null {
    if (value === null || value === undefined) return null
    return requireProject(text(value, 'projectId', 64)).id
  }

  function sessionDetail(id: string): SessionDetail {
    const session = requireSession(id)
    return {
      session: publicSession(session),
      messages: repo.listMessages(id),
      dossier: repo.getDossier(id).dossier,
      document: repo.latestDocument(id),
      generating: engine.isGenerating(id),
      backgroundBusy: engine.isBackgroundBusy(id),
      dossierUpdating: engine.isDossierUpdating(id),
    }
  }

  const emitProfile = () => events.emit({ type: 'profile', pending: repo.countProfile('proposto') })

  // Estado

  router.get('/api/health', () => json({ ok: true }))

  router.get('/api/status', async () => {
    const version = await ollama.version()
    const settings = repo.getSettings()
    let modelInstalled = false
    let thinking = false
    const eyes = await engine.eyes().catch(() => null)
    if (isOutside(settings.model)) {
      modelInstalled = await outside.isConnected(settings.model)
      thinking = true
    } else if (version && settings.model) {
      try {
        modelInstalled = (await ollama.tags()).some((t) => t.name === settings.model)
        if (modelInstalled) thinking = (await ollama.show(settings.model)).capabilities.includes('thinking')
      } catch {
        // o Ollama caiu no meio: o status mostra isso
      }
    }
    const status: StatusInfo = {
      ollama: { up: version !== null, version },
      settings,
      outside: isOutside(settings.model) ? Outside.nameOf(settings.model) : null,
      modelInstalled,
      thinking,
      eyes,
      eyesToGet: eyes ? null : EYES,
      pendingProfile: repo.countProfile('proposto'),
      voiceInstalled: voice.missing().length === 0,
      handsReady: hands.ready,
      companion: companion?.status() ?? null,
      confirmations: confirmations.list(),
    }
    return json(status)
  })

  // O sim ou o não da pessoa para algo que ele quer fazer no computador.
  router.post('/api/confirmacoes/:id', async (req, params) => {
    const body = await readJson(req)
    if (!confirmations.answer(params.id as string, boolean(body.sim, 'sim'), 'clique')) throw new HttpError(404, 'Essa pergunta já foi respondida ou venceu.')
    return json({ ok: true })
  })

  // Ligar junto com o Windows: quem muda é o programa da bandeja, que responde como ficou.
  router.post('/api/inicio', async (req) => {
    const body = await readJson(req)
    if (!companion) throw new HttpError(409, 'O ícone do JARVIS perto do relógio não está ligado. Abra o JARVIS pelo atalho e tente de novo.')
    companion.setStartup(boolean(body.on, 'on'))
    return json({ ok: true })
  })

  // Em Ajustes, a pessoa faz os gestos para ver se ele entende. Enquanto isso, nenhum faz nada.
  router.post('/api/gestos/experimentar', async (req) => {
    const body = await readJson(req)
    if (!companion) throw new HttpError(409, 'O ícone do JARVIS perto do relógio não está ligado. Abra o JARVIS pelo atalho e tente de novo.')
    companion.tryGestures(boolean(body.on, 'on'))
    return json({ ok: true })
  })

  // O que se escreve na tela inicial pode ser um pedido, e não o começo de uma conversa.
  router.post('/api/entender', async (req) => {
    const body = await readJson(req)
    const written = text(body.texto, 'texto', LIMITS.message)
    return json({ pedido: actions.isOrder(written) })
  })

  // A conversa dos pedidos rápidos. Nasce no primeiro uso.
  router.post('/api/rapida', async (req) => {
    await readJson(req)
    actions.prepare()
    return json(sessionDetail(repo.quickSession().id))
  })

  router.get('/api/hardware', async (_req, _params, url) => json(await hardware(url.searchParams.has('atualizar'))))

  router.get('/api/models', async () => {
    const models: InstalledModel[] = (await ollama.tags()).map((m) => ({
      name: m.name,
      sizeGb: gb(m.size),
      family: m.family,
      parameterSize: m.parameterSize,
      quantization: m.quantization,
    }))
    return json(models)
  })

  // Primeiro uso e ajustes

  router.post('/api/setup/pull', async (req) => {
    const body = await readJson(req)
    const model = text(body.model, 'model', 200)
    if (!tierModels().has(model)) throw new HttpError(400, 'Esse modelo não está na lista recomendada.')
    const ctrl = new AbortController()
    async function* progress(): AsyncGenerator<PullEvent> {
      try {
        for await (const p of ollama.pull(model, ctrl.signal)) {
          yield { type: 'progress', status: p.status, completed: p.completed, total: p.total }
        }
        yield { type: 'done' }
      } catch (error) {
        if (!isAbortError(error)) yield { type: 'error', message: errorMessage(error) }
      }
    }
    return ndjson(progress(), () => ctrl.abort())
  })

  router.post('/api/setup/tune', async (req) => {
    const body = await readJson(req)
    const model = text(body.model, 'model', 200)
    const installed = (await ollama.tags()).find((t) => t.name === model)
    if (!installed) throw new HttpError(400, 'Esse modelo não está instalado.')
    const hw = await hardware()
    const details = await ollama.show(model)
    let numCtx = Math.min(hw.tier.numCtx, details.contextLength ?? hw.tier.numCtx)
    const measuredAt = new Date().toISOString()
    let result: TuneResult = { model, numCtx, onGpu: 'nenhum', sizeGb: gb(installed.size), vramGb: 0, measuredAt }
    const dedicated = hw.gpus.some((g) => !g.integrated)
    // Carrega e mede quanto ficou na placa. Com placa dedicada, num modelo denso que
    // transbordou, reduz o contexto até caber; sem ela, uma medida basta.
    for (let attempt = 0; attempt < (dedicated ? 4 : 1); attempt++) {
      await ollama.load(model, numCtx, '10m')
      const running = (await ollama.ps()).find((m) => m.name === model)
      const size = running?.size ?? 0
      const vram = running?.sizeVram ?? 0
      const onGpu = size > 0 && vram >= size * 0.99 ? 'total' : vram > 0 ? 'parcial' : 'nenhum'
      result = { model, numCtx, onGpu, sizeGb: gb(size), vramGb: gb(vram), measuredAt }
      if (onGpu === 'total' || details.experts !== null || numCtx <= 8192) break
      await ollama.unload(model)
      numCtx = Math.max(8192, Math.floor(numCtx / 2))
    }
    repo.updateSettings({ model, localModel: model, numCtx: result.numCtx, tuned: result })
    events.emit({ type: 'status' })
    return json(result)
  })

  router.post('/api/setup/speed', async (req) => {
    const body = await readJson(req)
    if (speedRunning) throw new HttpError(409, 'O teste de velocidade já está rodando.')
    const installed = await ollama.tags()
    let names: string[]
    if (body.models !== undefined) {
      if (!Array.isArray(body.models) || body.models.length > 12) throw new HttpError(400, 'Campo inválido: models')
      names = body.models.map((m, i) => text(m, `models[${i}]`, 200))
      if (names.some((n) => !installed.some((t) => t.name === n))) throw new HttpError(400, 'Esse modelo não está instalado.')
    } else {
      // Os da tabela primeiro, do melhor para o mais simples; no máximo seis.
      names = installed
        .map((t) => t.name)
        .sort((a, b) => qualityRank(a) - qualityRank(b))
        .slice(0, 6)
    }
    if (!names.length) throw new HttpError(400, 'Nenhum modelo instalado para testar.')
    if (engine.anyGenerating()) throw new HttpError(409, 'Espere a resposta atual terminar para testar a velocidade.')
    const hw = await hardware(true)
    const settings = repo.getSettings()
    const system = chatSystemPrompt({
      kind: 'ideia',
      userName: settings.userName,
      assistantName: settings.assistantName,
      phase: 'ideia',
      profile: [],
      dossierText: '',
      today: formatDate(),
    })
    const memoryGb = hw.ramGb + Math.max(0, ...hw.gpus.filter((g) => !g.integrated).map((g) => g.vramGb))
    const ctrl = new AbortController()
    speedRunning = true
    async function* run(): AsyncGenerator<SpeedEvent> {
      const results: SpeedResult[] = []
      try {
        for (const [index, model] of names.entries()) {
          yield { type: 'start', model, index, total: names.length }
          const tag = installed.find((t) => t.name === model)
          const sizeGb = gb(tag?.size ?? 0)
          let result: SpeedResult
          if (sizeGb > memoryGb * 0.9) {
            result = {
              model,
              ok: false,
              error: 'Não cabe na memória deste computador.',
              sizeGb,
              gpuShare: 0,
              loadSeconds: null,
              firstWordSeconds: null,
              wordsPerSecond: null,
              readTokensPerSecond: null,
              goodForText: false,
              goodForVoice: false,
            }
          } else {
            const details = await ollama.show(model)
            result = await measureModel(ollama, {
              model,
              sizeGb,
              numCtx: Math.min(hw.tier.numCtx, details.contextLength ?? hw.tier.numCtx, 8192),
              system,
              think: thinkParam(details, 'rapido'),
              options: { ...samplingFor(details.family, false), ...EXTRACTION_SAMPLING },
              keepAlive: '2m',
              signal: ctrl.signal,
            })
            // Um modelo por vez na memória, para um não atrapalhar a medida do outro.
            await ollama.unload(model)
          }
          results.push(result)
          yield { type: 'result', result }
        }
        const choice = recommend(results, qualityRank)
        const report: SpeedReport = {
          measuredAt: new Date().toISOString(),
          results,
          recommended: choice.model,
          reason: choice.reason,
        }
        repo.updateSettings({ speed: report })
        yield { type: 'done', report }
      } catch (error) {
        if (!isAbortError(error)) yield { type: 'error', message: errorMessage(error) }
      } finally {
        speedRunning = false
      }
    }
    return ndjson(run(), () => ctrl.abort())
  })

  router.get('/api/voz', () => json(voiceStatus()))

  router.post('/api/voz/instalar', async (req) => {
    await readJson(req)
    if (installingVoice) throw new HttpError(409, 'A voz já está sendo instalada.')
    if (activeCall) throw new HttpError(409, 'Encerre a ligação antes de instalar a voz.')
    const ctrl = new AbortController()
    installingVoice = ctrl
    async function* run(): AsyncGenerator<VoiceInstallEvent> {
      try {
        voice.stop()
        yield* installVoice({
          paths: voicePathsAll,
          signal: ctrl.signal,
        })
        installingVoice = null
        yield { type: 'done', status: voiceStatus() }
      } catch (error) {
        if (!isAbortError(error)) yield { type: 'error', message: errorMessage(error) }
      } finally {
        if (installingVoice === ctrl) installingVoice = null
      }
    }
    return ndjson(run(), () => ctrl.abort())
  })

  let sampleCount = 0
  // A pessoa vai ligar: a voz começa a carregar antes do clique.
  router.post('/api/voz/preparar', async (req) => {
    const body = await readJson(req)
    if (!activeCall && !installingVoice && !voice.missing().length) {
      voice.acquire()
      voice.wake()
      // Para um áudio na conversa, basta o reconhecimento.
      void voice.start({ speak: body.falar !== false }).catch((error: unknown) => log('falha ao preparar a voz', error)).finally(() => voice.release())
    }
    return json({ ok: true })
  })

  router.post('/api/voz/amostra', async (req) => {
    const body = await readJson(req)
    const settings = repo.getSettings()
    const name = body.voz !== undefined ? oneOf(body.voz, VOICES, 'voz') : settings.voice.voice
    const speed = body.velocidade !== undefined ? Number(body.velocidade) : settings.voice.speed
    if (!Number.isFinite(speed) || speed < 0.8 || speed > 1.3) throw new HttpError(400, 'Velocidade da fala inválida.')
    if (activeCall) throw new HttpError(409, 'Durante a ligação, a amostra fica para depois.')
    if (voice.missing().length) throw new HttpError(409, 'A voz ainda não está instalada.')
    voice.acquire()
    try {
      await voice.start()
      const id = 1_000_000 + (sampleCount++ % 1000)
      const greeting = settings.userName ? `Oi, ${settings.userName}.` : 'Oi.'
      const text = `${greeting} Eu sou ${settings.assistantName}. Me conta a ideia e onde você quer chegar com ela.`
      const pcm = await new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => {
          off()
          reject(new HttpError(504, 'A voz demorou demais para responder.'))
        }, 60_000)
        const parts: Uint8Array[] = []
        const off = voice.subscribe((event) => {
          if (event.ev === 'audio' && event.id === id) {
            parts.push(event.pcm)
          } else if (event.ev === 'voz_fim' && event.id === id) {
            clearTimeout(timer)
            off()
            resolve(Buffer.concat(parts))
          } else if (event.ev === 'voz_erro' && event.id === id) {
            clearTimeout(timer)
            off()
            reject(new HttpError(500, event.mensagem))
          }
        })
        voice.send({ cmd: 'falar', id, texto: inWords(speakable(text)), voz: name, velocidade: speed })
      })
      return new Response(wavFile(pcm, 24_000), { headers: { 'content-type': 'audio/wav', 'cache-control': 'no-store' } })
    } finally {
      voice.release()
    }
  })

  router.get('/api/settings', () => json(repo.getSettings()))

  router.patch('/api/settings', async (req) => {
    const body = await readJson(req)
    const patch: Partial<Settings> = {}
    if (body.model !== undefined) {
      const model = text(body.model, 'model', 200)
      if (isOutside(model)) {
        if (!(await outside.has(model))) throw new HttpError(400, 'Esse modelo não está disponível na IA conectada.')
        const { model: current } = repo.getSettings()
        if (current && !isOutside(current)) patch.localModel = current
      } else {
        if (!(await ollama.tags()).some((t) => t.name === model)) throw new HttpError(400, 'Esse modelo não está instalado.')
        patch.localModel = model
      }
      patch.model = model
    }
    if (body.numCtx !== undefined) {
      const numCtx = integer(body.numCtx, 'numCtx')
      if (!(CONTEXT_SIZES as readonly number[]).includes(numCtx)) throw new HttpError(400, 'Tamanho de memória inválido.')
      patch.numCtx = numCtx
    }
    if (body.userName !== undefined) patch.userName = optionalText(body.userName, 'userName', LIMITS.userName)
    if (body.assistantName !== undefined) {
      // Vazio volta ao nome padrão; só letras, números, espaço e pontuação simples.
      const name = optionalText(body.assistantName, 'assistantName', LIMITS.assistantName)
      if (name && !/^[\p{L}\p{N}][\p{L}\p{N} .'’-]*$/u.test(name)) throw new HttpError(400, 'Use só letras, números e espaços no nome.')
      patch.assistantName = name || DEFAULT_ASSISTANT_NAME
    }
    if (body.setupDone !== undefined) patch.setupDone = boolean(body.setupDone, 'setupDone')
    if (body.voice !== undefined) {
      if (!body.voice || typeof body.voice !== 'object' || Array.isArray(body.voice)) throw new HttpError(400, 'Campo inválido: voice')
      const v = body.voice as Record<string, unknown>
      const next: VoiceSettings = { ...repo.getSettings().voice }
      if (v.voice !== undefined) next.voice = oneOf(v.voice, VOICES, 'voice.voice')
      if (v.speed !== undefined) {
        const speed = Number(v.speed)
        if (!Number.isFinite(speed) || speed < 0.8 || speed > 1.3) throw new HttpError(400, 'Velocidade da fala inválida.')
        next.speed = Math.round(speed * 100) / 100
      }
      if (v.mode !== undefined) next.mode = oneOf(v.mode, ['maos-livres', 'aperte'] as const, 'voice.mode')
      patch.voice = next
    }
    if (body.camera !== undefined) patch.camera = boolean(body.camera, 'camera')
    if (body.gestures !== undefined) {
      if (!body.gestures || typeof body.gestures !== 'object' || Array.isArray(body.gestures)) throw new HttpError(400, 'Campo inválido: gestures')
      const g = body.gestures as Record<string, unknown>
      const next: GestureSettings = { ...repo.getSettings().gestures }
      if (g.on !== undefined) next.on = boolean(g.on, 'gestures.on')
      if (g.when !== undefined) next.when = oneOf(g.when, GESTURE_TIMES, 'gestures.when')
      if (g.orders !== undefined) {
        if (!g.orders || typeof g.orders !== 'object' || Array.isArray(g.orders)) throw new HttpError(400, 'Campo inválido: gestures.orders')
        next.orders = { ...next.orders }
        for (const [name, order] of Object.entries(g.orders)) {
          const gesture = oneOf(name, FREE_GESTURES, 'gestures.orders')
          const text = optionalText(order, 'gestures.orders', LIMITS.gestureOrder)
          if (text) next.orders[gesture] = text
          else delete next.orders[gesture]
        }
      }
      patch.gestures = next
    }
    if (body.speakReminders !== undefined) patch.speakReminders = boolean(body.speakReminders, 'speakReminders')
    if (body.hands !== undefined) patch.hands = oneOf(body.hands, HANDS_MODES, 'hands')
    if (body.companion !== undefined) {
      if (!body.companion || typeof body.companion !== 'object' || Array.isArray(body.companion)) throw new HttpError(400, 'Campo inválido: companion')
      const c = body.companion as Record<string, unknown>
      const next: CompanionSettings = { ...repo.getSettings().companion }
      if (c.answerByName !== undefined) next.answerByName = boolean(c.answerByName, 'companion.answerByName')
      if (c.sensitivity !== undefined) next.sensitivity = oneOf(c.sensitivity, SENSITIVITIES, 'companion.sensitivity')
      if (c.hotkey !== undefined) {
        const typed = optionalText(c.hotkey, 'companion.hotkey', 40)
        const hotkey = typed ? normalizeHotkey(typed) : ''
        if (hotkey === null) throw new HttpError(400, 'Use Ctrl, Alt ou Win junto de outra tecla, como Ctrl+Alt+J.')
        next.hotkey = hotkey
      }
      patch.companion = next
    }
    const updated = repo.updateSettings(patch)
    if (patch.companion || patch.assistantName || patch.gestures || patch.hands) companion?.refresh()
    events.emit({ type: 'status' })
    return json(updated)
  })

  // IAs de fora. A chave entra aqui e vai direto para o cofre do Windows: nenhuma rota a devolve.

  router.get('/api/ias', async () => json(await outside.providers()))

  router.get('/api/ias/:ia/modelos', async (_req, params, url) => {
    const ia = oneOf(params.ia, PROVIDER_IDS, 'ia')
    return json(await outside.models(ia, url.searchParams.has('atualizar')))
  })

  router.post('/api/ias/:ia', async (req, params) => {
    const ia = oneOf(params.ia, PROVIDER_IDS, 'ia')
    const body = await readJson(req)
    const key = optionalText(body.key, 'key', 500)
    const address = ia === 'outra' ? checkAddress(text(body.address, 'address', 300)) : ''
    if (!key && ia !== 'outra') throw new HttpError(400, 'Cole a chave para conectar.')
    if (!/^[\x21-\x7e]*$/.test(key)) throw new HttpError(400, 'Essa chave tem um espaço ou um caractere estranho no meio. Copie e cole de novo.')
    const models = await outside.connect(ia, key, address).catch((error: unknown) => {
      // A pessoa já está em Ajustes, colando a chave.
      if (error instanceof Error) error.message = error.message.replace('Confira em Ajustes.', 'Confira se ela foi copiada inteira.')
      throw error
    })
    if (ia === 'outra') repo.updateSettings({ outsideAddress: address })
    events.emit({ type: 'status' })
    return json({ providers: await outside.providers(), models }, 201)
  })

  router.delete('/api/ias/:ia', async (_req, params) => {
    const ia = oneOf(params.ia, PROVIDER_IDS, 'ia')
    await outside.disconnect(ia)
    const { model, localModel } = repo.getSettings()
    // Sem a chave, a conversa volta para o modelo deste computador.
    repo.updateSettings({ ...(ia === 'outra' ? { outsideAddress: '' } : {}), ...(model?.startsWith(`@${ia}/`) ? { model: localModel } : {}) })
    events.emit({ type: 'status' })
    return json(await outside.providers())
  })

  // Sessões

  router.get('/api/sessions', (_req, _params, url) => {
    const query = url.searchParams.get('q')?.trim().slice(0, 100) || null
    return json(repo.listSessions(query).map(publicSession))
  })

  router.post('/api/sessions', async (req) => {
    const body = await readJson(req)
    const kind = oneOf(body.kind ?? 'ideia', ['ideia', 'apresentacao'] as const, 'kind')
    const session =
      kind === 'apresentacao'
        ? repo.createSession('apresentacao', 'Apresentação', true)
        : repo.createSession('ideia', '', false, projectIdFrom(body.projectId))
    if (kind === 'apresentacao') {
      repo.insertMessage({
        sessionId: session.id,
        role: 'assistant',
        content: apresentacaoAbertura(repo.getSettings().userName),
      })
    }
    events.emit({ type: 'sessions' })
    return json(sessionDetail(session.id), 201)
  })

  router.get('/api/sessions/:id', (_req, params) => json(sessionDetail(params.id as string)))

  router.patch('/api/sessions/:id', async (req, params) => {
    const id = params.id as string
    const session = requireSession(id)
    if (session.quick) throw new HttpError(400, 'Os pedidos rápidos ficam sempre no mesmo lugar.')
    const body = await readJson(req)
    if (body.projectId !== undefined) {
      const projectId = projectIdFrom(body.projectId)
      if (projectId && session.kind !== 'ideia') throw new HttpError(400, 'A apresentação fica fora dos projetos.')
      repo.setSessionProject(id, projectId)
    }
    const patch: { title?: string; titleLocked?: boolean; status?: SessionStatus } = {}
    if (body.title !== undefined) {
      patch.title = text(body.title, 'title', LIMITS.title)
      patch.titleLocked = true
    }
    if (body.status !== undefined) patch.status = oneOf(body.status, ['ativa', 'arquivada'] as const, 'status')
    const updated = repo.updateSession(id, patch) as SessionRow
    events.emit({ type: 'session', session: publicSession(updated) })
    return json(publicSession(updated))
  })

  router.delete('/api/sessions/:id', async (_req, params, url) => {
    const id = params.id as string
    // Ao sair da conversa, a tela pede para apagar só se ela ficou vazia.
    if (url.searchParams.has('vazia') && !isBlank(id)) return json({ ok: false })
    // Quem está falando com ela agora, na janela ou no cartão, desliga antes.
    if (repo.getSession(id)?.quick) await companion?.yield()
    if (activeCall?.call.sessionId === id) await activeCall.call.end()
    engine.stop(id)
    engine.cancelBackground(id)
    if (!repo.deleteSession(id)) throw new HttpError(404, 'Sessão não encontrada.')
    events.emit({ type: 'sessions' })
    return json({ ok: true })
  })

  // Projetos

  router.get('/api/projects', () => json(repo.listProjects()))

  router.post('/api/projects', async (req) => {
    const body = await readJson(req)
    const project = repo.createProject({
      name: text(body.name, 'name', LIMITS.projectName),
      notes: optionalText(body.notes, 'notes', LIMITS.projectNotes),
      share: body.share === undefined ? true : boolean(body.share, 'share'),
    })
    events.emit({ type: 'projects' })
    return json(project, 201)
  })

  router.patch('/api/projects/:id', async (req, params) => {
    const { id } = requireProject(params.id as string)
    const body = await readJson(req)
    const updated = repo.updateProject(id, {
      name: body.name === undefined ? undefined : text(body.name, 'name', LIMITS.projectName),
      notes: body.notes === undefined ? undefined : optionalText(body.notes, 'notes', LIMITS.projectNotes),
      share: body.share === undefined ? undefined : boolean(body.share, 'share'),
    })
    events.emit({ type: 'projects' })
    return json(updated)
  })

  router.delete('/api/projects/:id', (_req, params) => {
    if (!repo.deleteProject(params.id as string)) throw new HttpError(404, 'Projeto não encontrado.')
    events.emit({ type: 'projects' })
    events.emit({ type: 'sessions' })
    return json({ ok: true })
  })

  // Lembretes

  router.get('/api/lembretes', () => json({ open: reminders.list(), done: repo.listDoneReminders(DONE_SHOWN) } satisfies ReminderList))

  // O que ele entende da frase enquanto a pessoa escreve. Não marca nada.
  router.post('/api/lembretes/ler', async (req) => {
    const body = await readJson(req)
    return json(readSentence(text(body.phrase, 'phrase', LIMITS.reminder * 2), reminders.now(), repo.getSettings().assistantName).map((r) => r.draft))
  })

  router.post('/api/lembretes', async (req) => {
    const body = await readJson(req)
    if (reminders.list().length >= MAX_REMINDERS) throw new HttpError(409, 'São lembretes demais marcados. Apague alguns primeiro.')
    if (body.phrase === undefined) {
      // Desfazer: volta o que foi apagado, exatamente como era.
      const at = new Date(text(body.at, 'at', 40))
      if (Number.isNaN(at.getTime())) throw new HttpError(400, 'Data inválida.')
      const kind = oneOf(body.kind, REMINDER_KINDS, 'kind')
      const repeat = readRepeat(body.repeat)
      if (body.repeat && !repeat) throw new HttpError(400, 'Repetição inválida.')
      const sessionId = typeof body.sessionId === 'string' ? (repo.getSession(body.sessionId)?.id ?? null) : null
      return json([reminders.create({ kind, text: optionalText(body.text, 'text', LIMITS.reminder), at, repeat, sessionId }).reminder], 201)
    }
    const asked = readSentence(text(body.phrase, 'phrase', LIMITS.reminder * 2), reminders.now(), repo.getSettings().assistantName)
    const missing = asked.find(({ draft }) => draft.missing)?.draft.missing
    if (missing) throw new HttpError(400, WHEN_MISSING[missing])
    return json(asked.flatMap(({ draft, whens }) => whens.map((w) => reminders.create({ kind: draft.kind, text: draft.text, at: w.at, repeat: w.repeat, sessionId: null }).reminder)), 201)
  })

  router.patch('/api/lembretes/:id', async (req, params) => {
    const { id, kind } = requireReminder(params.id as string)
    const body = await readJson(req)
    const words = body.text === undefined ? undefined : optionalText(body.text, 'text', LIMITS.reminder)
    if (body.when === undefined) return json(reminders.change(id, { text: words }))
    const { whens, missing, rest } = readWhen(text(body.when, 'when', LIMITS.reminder), reminders.now(), { kind: kind === 'timer' ? 'timer' : 'lembrete' })
    const next = whens[0]
    if (next && rest) throw new HttpError(400, `Não entendi "${rest}". Aqui vai só a hora, como "amanhã às 9".`)
    if (missing || !next || rest) throw new HttpError(400, WHEN_MISSING[missing ?? 'quando'])
    if (whens.length > 1) throw new HttpError(400, 'Aqui cabe uma vez só. Para outra hora, marque outro lembrete.')
    return json(reminders.change(id, { text: words, at: next.at, repeat: next.repeat }))
  })

  router.post('/api/lembretes/:id/feito', async (req, params) => {
    await readJson(req)
    return json(reminders.done(requireReminder(params.id as string).id))
  })

  // "Feito" sem querer.
  router.post('/api/lembretes/:id/voltar', async (req, params) => {
    await readJson(req)
    const back = reminders.undo(params.id as string)
    if (!back) throw new HttpError(404, 'Não dá mais para desfazer.')
    return json(back)
  })

  router.post('/api/lembretes/:id/adiar', async (req, params) => {
    await readJson(req)
    return json(reminders.snoozeABit(requireReminder(params.id as string).id))
  })

  router.delete('/api/lembretes/:id', (_req, params) => {
    const removed = reminders.remove(params.id as string)
    if (!removed) throw new HttpError(404, 'Esse lembrete não está mais marcado.')
    return json(removed)
  })

  // Conversa

  router.post('/api/sessions/:id/messages', async (req, params) => {
    const body = await readJson(req, LIMITS.message * 4)
    const depth = oneOf(body.depth ?? 'auto', DEPTH_CHOICES, 'depth')
    const imageId = body.image === undefined ? undefined : text(body.image, 'image', 64)
    if (imageId && !repo.hasPendingImage(imageId)) throw new HttpError(404, 'Essa foto não está mais guardada. Escolha de novo.')
    if (body.audio !== undefined) {
      const audioId = text(body.audio, 'audio', 64)
      const transcript = repo.pendingTranscript(audioId)
      if (!transcript) throw new HttpError(404, 'Esse áudio não está mais guardado. Envie de novo.')
      const ctx = await engine.prepareReply(params.id as string, { mode: 'new', content: transcript, depth, audioId, imageId })
      return ndjson(engine.streamReply(ctx))
    }
    const action = body.action == null ? null : oneOf(body.action, QUICK_ACTIONS, 'action')
    const content = action
      ? QUICK_ACTION_LABELS[action]
      : imageId
        ? optionalText(body.content, 'content', LIMITS.message) || ONLY_PHOTO
        : text(body.content, 'content', LIMITS.message)
    const ctx = await engine.prepareReply(params.id as string, { mode: 'new', content, depth, action, imageId })
    return ndjson(engine.streamReply(ctx))
  })

  // O áudio é transcrito e guardado aqui; só vira mensagem depois, com o id devolvido.
  router.post('/api/audios', async (req) => {
    if (Number(req.headers.get('content-length') ?? '0') > AUDIO_UPLOAD_LIMIT) throw new HttpError(413, 'O arquivo de áudio é grande demais.')
    const upload = parseAudioUpload(new Uint8Array(await req.arrayBuffer()))
    if (activeCall) throw new HttpError(409, 'Durante a ligação, o áudio fica para depois.')
    if (voice.missing().length) throw new HttpError(409, 'A voz ainda não está instalada.')
    repo.deleteStaleAudios(new Date(Date.now() - STALE_MS))
    const ctrl = new AbortController()
    async function* run(): AsyncGenerator<AudioEvent> {
      voice.acquire()
      try {
        for await (const step of voice.transcribe(upload.pcm, ctrl.signal)) {
          if (step.text === null) {
            yield { type: 'progress', percent: Math.min(99, Math.round(step.done * 100)) }
            continue
          }
          const transcript = step.text.trim().slice(0, LIMITS.message)
          if (!transcript) {
            // Só os números que explicam a falha: nem o som nem uma palavra vão para o registro.
            const seconds = (upload.durationMs / 1000).toFixed(1)
            log(`áudio sem texto: ${seconds} s, ${step.voiced ?? '?'} s de voz, volume ${step.volume ?? '?'} dB, certeza de fala ${step.speech ?? '?'}`)
            throw new HttpError(422, (step.volume ?? 0) < SILENT_DB ? 'O áudio veio sem som. Confira o microfone e grave de novo.' : 'Ouvi o som, mas não entendi nenhuma palavra. Tente gravar de novo.')
          }
          const { mime, durationMs, peaks, file } = upload
          yield { type: 'done', audio: { id: repo.insertAudio({ mime, durationMs, peaks, transcript, data: file }), text: transcript } }
        }
      } catch (error) {
        if (ctrl.signal.aborted) return
        if (!(error instanceof HttpError)) log('falha ao transcrever o áudio', error)
        yield { type: 'error', message: error instanceof HttpError ? error.message : 'Não consegui transcrever esse áudio. Tente de novo.' }
      } finally {
        voice.release()
      }
    }
    return ndjson(run(), () => ctrl.abort())
  })

  router.get('/api/messages/:id/audio', (_req, params) => {
    const audio = repo.getAudio(params.id as string)
    if (!audio) throw new HttpError(404, 'Áudio não encontrado.')
    return new Response(new Uint8Array(audio.data), { headers: { 'content-type': audio.mime, 'cache-control': 'no-store' } })
  })

  // A foto é guardada aqui e, como o áudio, só vira mensagem depois, com o id devolvido.
  router.post('/api/imagens', async (req) => {
    if (Number(req.headers.get('content-length') ?? '0') > IMAGE_UPLOAD_LIMIT) throw new HttpError(413, 'A imagem é grande demais.')
    const upload = parseImageUpload(new Uint8Array(await req.arrayBuffer()))
    repo.deleteStaleImages(new Date(Date.now() - STALE_MS))
    return json({ id: repo.insertImage({ ...upload, written: await printedText(upload.data) }) })
  })

  router.delete('/api/imagens/:id', (_req, params) => {
    repo.deletePendingImage(params.id as string)
    return json({ ok: true })
  })

  router.get('/api/messages/:id/image', (_req, params, url) => {
    const image = repo.imageToSee(params.id as string, url.searchParams.has('pequena'))
    if (!image) throw new HttpError(404, 'Foto não encontrada.')
    return new Response(new Uint8Array(image.bytes), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } })
  })

  // A pessoa começou a digitar: o modelo já lê a conversa. Não espera nem falha à vista.
  router.post('/api/aquecer', async (req) => {
    const body = await readJson(req)
    const id = (value: unknown) => (typeof value === 'string' ? value : null)
    engine.readAhead(id(body.sessao), id(body.projeto), id(body.imagem))
    return json({ ok: true })
  })

  router.post('/api/sessions/:id/regenerate', async (req, params) => {
    const body = await readJson(req)
    const depth = oneOf(body.depth ?? 'auto', DEPTH_CHOICES, 'depth')
    const ctx = await engine.prepareReply(params.id as string, { mode: 'regenerate', depth })
    return ndjson(engine.streamReply(ctx))
  })

  router.post('/api/sessions/:id/edit-last', async (req, params) => {
    const body = await readJson(req, LIMITS.message * 4)
    const depth = oneOf(body.depth ?? 'auto', DEPTH_CHOICES, 'depth')
    const content = text(body.content, 'content', LIMITS.message)
    const ctx = await engine.prepareReply(params.id as string, { mode: 'edit-last', content, depth })
    return ndjson(engine.streamReply(ctx))
  })

  router.post('/api/sessions/:id/stop', (_req, params) => {
    engine.stop(params.id as string)
    return json({ ok: true })
  })

  router.patch('/api/messages/:id', async (req, params) => {
    const message = repo.getMessage(params.id as string)
    if (!message) throw new HttpError(404, 'Mensagem não encontrada.')
    if (message.role !== 'assistant') throw new HttpError(400, 'Só as respostas do assistente podem ser avaliadas.')
    const body = await readJson(req, LIMITS.message * 4)
    const patch: { rating?: -1 | 0 | 1; correction?: string | null } = {}
    if (body.rating !== undefined) {
      if (body.rating !== -1 && body.rating !== 0 && body.rating !== 1) throw new HttpError(400, 'Avaliação inválida.')
      patch.rating = body.rating
    }
    if (body.correction !== undefined) {
      patch.correction = optionalText(body.correction, 'correction', LIMITS.message) || null
    }
    return json(repo.updateMessage(message.id, patch))
  })

  // Dossiê

  router.get('/api/sessions/:id/dossier', (_req, params) => {
    requireSession(params.id as string)
    return json(repo.getDossier(params.id as string).dossier)
  })

  router.patch('/api/sessions/:id/dossier', async (req, params) => {
    const id = params.id as string
    requireSession(id)
    const edit = parseEdit(await readJson(req))
    const { dossier, throughSeq } = repo.getDossier(id)
    const next = applyEdit(dossier, edit)
    repo.saveDossier(id, next, throughSeq)
    events.emit({ type: 'dossier', sessionId: id, dossier: next })
    return json(next)
  })

  router.post('/api/sessions/:id/dossier/refresh', (_req, params) => {
    const session = requireSession(params.id as string)
    if (session.kind !== 'ideia') throw new HttpError(400, 'Esta sessão não tem dossiê.')
    if (engine.isGenerating(session.id)) throw new HttpError(409, 'Espere a resposta terminar.')
    engine.refreshDossier(session.id)
    return json({ ok: true })
  })

  // Encerramento e exportação

  router.post('/api/sessions/:id/conclude', async (_req, params) => {
    const ctx = await engine.prepareConclude(params.id as string)
    return ndjson(engine.streamConclude(ctx))
  })

  router.post('/api/sessions/:id/reopen', (_req, params) => {
    const id = params.id as string
    requireSession(id)
    const updated = repo.updateSession(id, { status: 'ativa' }) as SessionRow
    events.emit({ type: 'session', session: publicSession(updated) })
    return json(publicSession(updated))
  })

  router.get('/api/sessions/:id/export', (_req, params) => {
    const detail = sessionDetail(params.id as string)
    return new Response(sessionMarkdown(detail, repo.getSettings().assistantName), {
      headers: {
        'content-type': 'text/markdown; charset=utf-8',
        'content-disposition': attachment(`${slugify(detail.session.title || 'sessao')}.md`),
        'cache-control': 'no-store',
      },
    })
  })

  // Perfil

  router.get('/api/profile', () => {
    const data: ProfileData = { userName: repo.getSettings().userName, items: repo.listProfile() }
    return json(data)
  })

  router.post('/api/profile', async (req) => {
    const body = await readJson(req)
    const item = repo.insertProfileItem({
      kind: oneOf(body.kind, PROFILE_KINDS, 'kind'),
      text: text(body.text, 'text', LIMITS.profileItem),
      status: 'aprovado',
    })
    emitProfile()
    return json(item, 201)
  })

  router.patch('/api/profile/:id', async (req, params) => {
    const id = params.id as string
    if (!repo.getProfileItem(id)) throw new HttpError(404, 'Item não encontrado.')
    const body = await readJson(req)
    const updated = repo.updateProfileItem(id, {
      kind: body.kind === undefined ? undefined : oneOf(body.kind, PROFILE_KINDS, 'kind'),
      text: body.text === undefined ? undefined : text(body.text, 'text', LIMITS.profileItem),
      status: body.status === undefined ? undefined : oneOf(body.status, ['aprovado', 'descartado'] as const, 'status'),
    })
    emitProfile()
    return json(updated)
  })

  router.delete('/api/profile/:id', (_req, params) => {
    if (!repo.deleteProfileItem(params.id as string)) throw new HttpError(404, 'Item não encontrado.')
    emitProfile()
    return json({ ok: true })
  })

  // Eventos e dados

  router.get('/api/events', () => events.response())

  router.get('/api/backup', () => {
    const file = backupTo(db, backupsDir, 'jarvis')
    const name = file.split(/[\\/]/).pop() as string
    return new Response(Bun.file(file), {
      headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': attachment(name),
        'cache-control': 'no-store',
      },
    })
  })

  router.post('/api/restore', async (req) => {
    const declared = Number(req.headers.get('content-length') ?? '0')
    if (!declared) throw new HttpError(400, 'Arquivo vazio.')
    if (declared > RESTORE_LIMIT) throw new HttpError(413, 'Arquivo grande demais.')
    const temp = join(config.dataDir, `restaurar-${Date.now()}.db`)
    try {
      await Bun.write(temp, new Response(req.body))
      if (statSync(temp).size > RESTORE_LIMIT) throw new HttpError(413, 'Arquivo grande demais.')
      const problem = validateBackupFile(temp)
      if (problem) throw new HttpError(400, problem)
      engine.stopAll()
      backupTo(db, backupsDir, 'antes-da-restauracao')
      db.close()
      for (const suffix of ['-wal', '-shm']) rmSync(dbFile + suffix, { force: true })
      renameSync(temp, dbFile)
      db = openDatabase(dbFile, backupsDir)
      repo = new Repo(db)
      reminders.reload()
    } finally {
      rmSync(temp, { force: true })
    }
    events.emit({ type: 'restored' })
    return json({ ok: true })
  })

  // Conversas para outro JARVIS: ?session=<id> exporta uma; sem ele, todas.
  router.get('/api/export', (_req, _params, url) => {
    const sessionId = url.searchParams.get('session')
    const session = sessionId ? requireSession(sessionId) : undefined
    const file = exportConversations(repo, session)
    const stamp = formatDate().split('/').reverse().join('-')
    const name = session ? `conversa-${slugify(session.title || 'sem-titulo')}.json` : `conversas-jarvis-${stamp}.json`
    return new Response(JSON.stringify(file, null, 2), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': attachment(name),
        'cache-control': 'no-store',
      },
    })
  })

  router.post('/api/import', async (req) => {
    let body: Record<string, unknown>
    try {
      body = await readJson(req, IMPORT_LIMIT_BYTES)
    } catch (error) {
      // JSON quebrado: para quem escolheu o arquivo, é só um arquivo errado.
      if (error instanceof HttpError && error.status === 400) throw new HttpError(400, NOT_AN_EXPORT)
      throw error
    }
    const result = importConversations(repo, parseConversationsFile(body))
    if (result.imported || result.copies) {
      events.emit({ type: 'projects' })
      events.emit({ type: 'sessions' })
    }
    return json(result)
  })

  router.get('/api/dataset', () => {
    const stamp = formatDate().split('/').reverse().join('-')
    return new Response(datasetJsonl(repo), {
      headers: {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'content-disposition': attachment(`jarvis-treino-${stamp}.jsonl`),
        'cache-control': 'no-store',
      },
    })
  })

  // Interface

  async function serveStatic(pathname: string): Promise<Response> {
    let path: string
    try {
      path = decodeURIComponent(pathname)
    } catch {
      return json({ error: 'Endereço inválido' }, 400)
    }
    const root = normalizePath(config.distDir)
    const file = normalizePath(join(root, path))
    if (file.startsWith(root + sep) && !file.endsWith(`${sep}index.html`)) {
      try {
        if (statSync(file).isFile()) {
          const immutable = path.startsWith('/assets/')
          return new Response(Bun.file(file), {
            headers: { 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' },
          })
        }
      } catch {
        // não existe: cai para a página do app
      }
    }
    const index = Bun.file(join(root, 'index.html'))
    if (!(await index.exists())) {
      return new Response('A interface ainda não foi gerada. Rode: bun run build', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
    }
    return new Response(index, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } })
  }

  function errorResponse(error: unknown): Response {
    if (error instanceof HttpError) return json({ error: error.message }, error.status)
    if (error instanceof DossierEditError) return json({ error: error.message }, 400)
    if (error instanceof ModelError) return json({ error: error.userMessage }, error.unavailable ? 503 : 502)
    log('erro inesperado', error)
    return json({ error: 'Algo deu errado. Tente de novo.' }, 500)
  }

  /** A ligação abre um WebSocket: mesma checagem de endereço e origem das rotas que mudam dados. */
  function upgradeCall(req: Request, url: URL, server: Server<CallSocketData> | undefined): Response | undefined {
    const fail = (status: number, error: string) => withSecurityHeaders(json({ error }, status))
    const origin = req.headers.get('origin')
    if (!origin || !guard.origins.has(origin)) return fail(403, 'Origem não permitida')
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return fail(426, 'A ligação precisa de WebSocket.')
    const sessionId = url.searchParams.get('sessao') ?? ''
    const session = repo.getSession(sessionId)
    if (!session) return fail(404, 'Sessão não encontrada.')
    if (session.status === 'concluida') return fail(409, 'Esta sessão foi encerrada. Reabra para continuar.')
    if (voice.missing().length) return fail(409, 'A voz ainda não está instalada.')
    if (!server) return fail(400, 'Ligação indisponível.')
    return server.upgrade(req, { data: { sessionId, call: null } }) ? undefined : fail(400, 'Não consegui abrir a ligação.')
  }

  /** O programa da bandeja: fica ligado o tempo todo, com o mesmo cuidado de endereço e origem. */
  function upgradeCompanion(req: Request, server: Server<CallSocketData> | undefined): Response | undefined {
    const fail = (status: number, error: string) => withSecurityHeaders(json({ error }, status))
    const origin = req.headers.get('origin')
    if (!origin || !guard.origins.has(origin)) return fail(403, 'Origem não permitida')
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket' || !server) return fail(426, 'O programa precisa de WebSocket.')
    return server.upgrade(req, { data: { sessionId: '', call: null, fromTray: true } }) ? undefined : fail(400, 'Não consegui abrir a conexão.')
  }

  function openCompanion(ws: ServerWebSocket<CallSocketData>) {
    void companion?.end()
    const mine = new Companion({
      engine,
      repo: () => repo,
      events,
      confirmations,
      voice,
      reminders,
      prepare: () => actions.prepare(),
      busy: () => activeCall !== null || installingVoice !== null,
      windowCall: () => activeCall?.call ?? null,
      handsOn: () => actions.on,
      quietly: (order, sessionId) => actions.quietly(order, sessionId),
      send: (message) => {
        ws.send(JSON.stringify(message))
      },
      sendAudio: (bytes) => {
        ws.sendBinary(bytes)
      },
      log,
    })
    ws.data.companion = mine
    companion = mine
    events.emit({ type: 'status' })
  }

  const websocket: WebSocketHandler<CallSocketData> = {
    maxPayloadLength: 1024 * 1024,
    idleTimeout: 120,
    open(ws) {
      if (ws.data.fromTray) {
        openCompanion(ws)
        return
      }
      if (activeCall) {
        const previous = activeCall
        activeCall = null
        previous.ws.send(JSON.stringify({ type: 'erro', mensagem: 'A ligação continuou em outra janela.' }))
        previous.ws.close(4000, 'outra janela')
        void previous.call.end()
      }
      const call = new Call({
        sessionId: ws.data.sessionId,
        engine,
        repo: () => repo,
        events,
        confirmations,
        voice,
        send: (message) => {
          ws.send(JSON.stringify(message))
          if (message.type === 'estado') companion?.sense()
        },
        sendAudio: (bytes) => {
          ws.sendBinary(bytes)
        },
        log,
      })
      ws.data.call = call
      activeCall = { call, ws }
      const start = () => call.start(repo.getSettings().voice.mode)
      // O microfone é um só: se a bandeja estava ouvindo, ela sai antes.
      if (companion) void companion.yield().then(start)
      else void start()
    },
    message(ws, message) {
      const { call, companion: tray } = ws.data
      if (tray) {
        if (typeof message === 'string') {
          const parsed = parseCompanionMessage(message)
          if (parsed) tray.onMessage(parsed)
        } else {
          tray.onAudio(new Uint8Array(message.buffer, message.byteOffset, message.byteLength))
        }
        return
      }
      if (!call) return
      if (typeof message === 'string') {
        const parsed = parseCallMessage(message)
        if (parsed) call.onClient(parsed)
      } else {
        call.onAudio(new Uint8Array(message.buffer, message.byteOffset, message.byteLength))
      }
    },
    close(ws) {
      const { call, companion: tray } = ws.data
      if (tray) {
        if (companion === tray) companion = null
        void tray.end()
        events.emit({ type: 'status' })
        return
      }
      if (!call) return
      const mine = activeCall?.call === call
      if (mine) activeCall = null
      void call.end().then(() => {
        if (mine) companion?.refresh()
      })
    },
  }

  async function fetch(req: Request, server?: Server<CallSocketData>): Promise<Response | undefined> {
    const denied = checkRequest(req, guard)
    if (denied) return withSecurityHeaders(json({ error: denied.message }, denied.status))
    const url = new URL(req.url)
    if (url.pathname === '/api/ligacao') return upgradeCall(req, url, server)
    if (url.pathname === '/api/companheiro') return upgradeCompanion(req, server)
    try {
      if (url.pathname.startsWith('/api/')) {
        const match = router.match(req.method, url.pathname)
        if (match === null) return withSecurityHeaders(json({ error: 'Não encontrado' }, 404))
        if (match === 'method') return withSecurityHeaders(json({ error: 'Método não permitido' }, 405))
        return withSecurityHeaders(await match.handler(req, match.params, url))
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return withSecurityHeaders(json({ error: 'Método não permitido' }, 405))
      }
      return withSecurityHeaders(await serveStatic(url.pathname))
    } catch (error) {
      return withSecurityHeaders(errorResponse(error))
    }
  }

  return {
    fetch,
    websocket,
    engine,
    close() {
      reminders.stop()
      void activeCall?.call.end()
      void companion?.end()
      voice.stop()
      engine.stopAll()
      confirmations.close()
      hands.stop()
      events.close()
      db.close()
    },
  }
}
