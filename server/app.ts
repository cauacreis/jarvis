import type { Server, ServerWebSocket, WebSocketHandler } from 'bun'
import { mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join, normalize as normalizePath, sep } from 'node:path'
import {
  DEPTH_CHOICES,
  CONTEXT_SIZES,
  DEFAULT_ASSISTANT_NAME,
  DOSSIER_SECTIONS,
  LIMITS,
  PATH_STATUSES,
  PROFILE_KINDS,
  QUICK_ACTION_LABELS,
  QUICK_ACTIONS,
  VOICES,
  type AudioEvent,
  type DossierEdit,
  type HardwareInfo,
  type InstalledModel,
  type ProfileData,
  type Project,
  type PullEvent,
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
import type { Config } from './config'
import { backupTo, openDatabase, validateBackupFile } from './db/database'
import { publicSession, Repo, type SessionRow } from './db/repo'
import { exportConversations, IMPORT_LIMIT_BYTES, importConversations, NOT_AN_EXPORT, parseConversationsFile } from './db/transfer'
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
import { applyEdit, DossierEditError, isDossierEmpty } from './jarvis/dossier'
import { Engine } from './jarvis/engine'
import { attachment, datasetJsonl, sessionMarkdown, slugify } from './jarvis/export'
import { apresentacaoAbertura, chatSystemPrompt, formatDate } from './jarvis/prompts'
import { detectMachine } from './llm/hardware'
import { isAbortError, Ollama, OllamaError } from './llm/ollama'
import { measureModel, recommend } from './llm/speed'
import { EXTRACTION_SAMPLING, pickTier, qualityRank, samplingFor, thinkParam, tierModels } from './llm/tiers'
import { checkRequest, createGuard, withSecurityHeaders } from './security'
import { AUDIO_UPLOAD_LIMIT, parseAudioUpload } from './voz/audio'
import { cleanPartial, findUv, installVoice } from './voz/instalar'
import { speakable } from './voz/fala'
import { Call } from './voz/ligacao'
import { VoiceService, voicePaths } from './voz/servico'

export interface CallSocketData {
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

const CALL_MESSAGES = new Set(['mudo', 'modo', 'apertar', 'tocando', 'tocou', 'interromper', 'fim'])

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
  if (m.type === 'mudo' && typeof m.on !== 'boolean') return null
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
/** Um áudio transcrito que não virou mensagem em um dia não vai virar mais. */
const STALE_AUDIO_MS = 24 * 60 * 60_000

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

export function createApp(config: Config, log: Log = defaultLog, deps: { voice?: VoiceService } = {}): App {
  mkdirSync(config.dataDir, { recursive: true })
  const dbFile = join(config.dataDir, 'jarvis.db')
  const backupsDir = join(config.dataDir, 'backups')
  let db = openDatabase(dbFile, backupsDir)
  let repo = new Repo(db)
  const ollama = new Ollama(config.ollamaUrl)
  const events = new EventBus()
  const engine = new Engine({ repo: () => repo, ollama, events, keepAlive: config.keepAlive, dossierDelayMs: config.dossierDelayMs, log })
  const guard = createGuard(config.port, config.devOrigins, ['/api/restore', '/api/audios'])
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
  cleanPartial(voicePathsAll)
  repo.deleteStaleAudios(new Date(Date.now() - STALE_AUDIO_MS))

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
    if (version && settings.model) {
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
      modelInstalled,
      thinking,
      pendingProfile: repo.countProfile('proposto'),
      voiceInstalled: voice.missing().length === 0,
    }
    return json(status)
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
    repo.updateSettings({ model, numCtx: result.numCtx, tuned: result })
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
        voice.send({ cmd: 'falar', id, texto: speakable(text), voz: name, velocidade: speed })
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
      if (!(await ollama.tags()).some((t) => t.name === model)) throw new HttpError(400, 'Esse modelo não está instalado.')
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
    return json(repo.updateSettings(patch))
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

  router.delete('/api/sessions/:id', (_req, params, url) => {
    const id = params.id as string
    // Ao sair da conversa, a tela pede para apagar só se ela ficou vazia.
    if (url.searchParams.has('vazia') && !isBlank(id)) return json({ ok: false })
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

  // Conversa

  router.post('/api/sessions/:id/messages', async (req, params) => {
    const body = await readJson(req, LIMITS.message * 4)
    const depth = oneOf(body.depth ?? 'auto', DEPTH_CHOICES, 'depth')
    if (body.audio !== undefined) {
      const audioId = text(body.audio, 'audio', 64)
      const transcript = repo.pendingTranscript(audioId)
      if (!transcript) throw new HttpError(404, 'Esse áudio não está mais guardado. Envie de novo.')
      const ctx = await engine.prepareReply(params.id as string, { mode: 'new', content: transcript, depth, audioId })
      return ndjson(engine.streamReply(ctx))
    }
    const action = body.action == null ? null : oneOf(body.action, QUICK_ACTIONS, 'action')
    const content = action ? QUICK_ACTION_LABELS[action] : text(body.content, 'content', LIMITS.message)
    const ctx = await engine.prepareReply(params.id as string, { mode: 'new', content, depth, action })
    return ndjson(engine.streamReply(ctx))
  })

  // O áudio é transcrito e guardado aqui; só vira mensagem depois, com o id devolvido.
  router.post('/api/audios', async (req) => {
    if (Number(req.headers.get('content-length') ?? '0') > AUDIO_UPLOAD_LIMIT) throw new HttpError(413, 'O arquivo de áudio é grande demais.')
    const upload = parseAudioUpload(new Uint8Array(await req.arrayBuffer()))
    if (activeCall) throw new HttpError(409, 'Durante a ligação, o áudio fica para depois.')
    if (voice.missing().length) throw new HttpError(409, 'A voz ainda não está instalada.')
    repo.deleteStaleAudios(new Date(Date.now() - STALE_AUDIO_MS))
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
          if (!transcript) throw new HttpError(422, 'Não ouvi nenhuma fala nesse áudio.')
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

  // A pessoa começou a digitar: o modelo já lê a conversa. Não espera nem falha à vista.
  router.post('/api/aquecer', async (req) => {
    const body = await readJson(req)
    engine.readAhead(typeof body.sessao === 'string' ? body.sessao : null, typeof body.projeto === 'string' ? body.projeto : null)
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
    if (error instanceof OllamaError) return json({ error: error.userMessage }, error.unavailable ? 503 : 502)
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

  const websocket: WebSocketHandler<CallSocketData> = {
    maxPayloadLength: 1024 * 1024,
    idleTimeout: 120,
    open(ws) {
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
        voice,
        send: (message) => {
          ws.send(JSON.stringify(message))
        },
        sendAudio: (bytes) => {
          ws.sendBinary(bytes)
        },
        log,
      })
      ws.data.call = call
      activeCall = { call, ws }
      void call.start(repo.getSettings().voice.mode)
    },
    message(ws, message) {
      const call = ws.data.call
      if (!call) return
      if (typeof message === 'string') {
        const parsed = parseCallMessage(message)
        if (parsed) call.onClient(parsed)
      } else {
        call.onAudio(new Uint8Array(message.buffer, message.byteOffset, message.byteLength))
      }
    },
    close(ws) {
      const call = ws.data.call
      if (!call) return
      if (activeCall?.call === call) activeCall = null
      void call.end()
    },
  }

  async function fetch(req: Request, server?: Server<CallSocketData>): Promise<Response | undefined> {
    const denied = checkRequest(req, guard)
    if (denied) return withSecurityHeaders(json({ error: denied.message }, denied.status))
    const url = new URL(req.url)
    if (url.pathname === '/api/ligacao') return upgradeCall(req, url, server)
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
      void activeCall?.call.end()
      voice.stop()
      engine.stopAll()
      events.close()
      db.close()
    },
  }
}
