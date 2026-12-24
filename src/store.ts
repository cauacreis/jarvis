import { computed, reactive } from 'vue'
import { inFront } from '@shared/calendario'
import {
  DEPTH_CHOICES,
  DEFAULT_ASSISTANT_NAME,
  ONLY_PHOTO,
  QUICK_ACTION_LABELS,
  type ActionRecord,
  type ChatEvent,
  type ConcludeEvent,
  type Depth,
  type DepthChoice,
  type Dossier,
  type DossierEdit,
  type Message,
  type ProfileData,
  type ProfileItem,
  type ProfileKind,
  type Project,
  type QuickAction,
  type ReminderList,
  type ServerEvent,
  type Session,
  type SessionDetail,
  type SessionStatus,
  type Settings,
  type StatusInfo,
} from '@shared/types'
import { api, streamNdjson } from './api'
import { recording, rememberAudio, uploadClip, type Clip } from './audio'
import { rememberPhoto, type Photo } from './camera'
import { errorText, toast, ui } from './ui'

/** Uma resposta ou um encerramento chegando aos poucos. */
export interface StreamState {
  kind: 'reply' | 'conclude'
  assistantSeq: number | null
  thinking: string
  content: string
  status: string | null
  /** A reação de quem vai pensar antes de responder. */
  notice: string | null
  /** O que ele está fazendo no computador. */
  actions: ActionRecord[]
  startedAt: number
  error: string | null
}

function newStream(kind: StreamState['kind'], assistantSeq: number | null = null): StreamState {
  return {
    kind,
    assistantSeq,
    thinking: '',
    content: '',
    status: kind === 'conclude' ? 'Preparando' : null,
    notice: null,
    actions: [],
    startedAt: Date.now(),
    error: null,
  }
}

function putAction(live: StreamState, action: ActionRecord) {
  const index = live.actions.findIndex((a) => a.id === action.id)
  if (index >= 0) live.actions[index] = action
  else live.actions.push(action)
}

export type DossierState = 'atualizando' | 'pronto' | 'erro'

export const store = reactive({
  status: null as StatusInfo | null,
  sessions: [] as Session[],
  sessionsLoaded: false,
  projects: [] as Project[],
  details: {} as Record<string, SessionDetail>,
  streams: {} as Record<string, StreamState>,
  dossierState: {} as Record<string, DossierState>,
  /** Sessões respondendo por outra janela. */
  elsewhere: {} as Record<string, boolean>,
  /** Sessão com uma ligação aberta nesta janela: a resposta chega pela ligação. */
  inCall: null as string | null,
  /** Texto ainda não enviado de cada caixa de mensagem. */
  drafts: {} as Record<string, string>,
  /** Áudio gravado ou escolhido, ainda não enviado, de cada caixa de mensagem. */
  clips: {} as Record<string, Clip>,
  /** Foto tirada ou escolhida, ainda não enviada, de cada caixa de mensagem. */
  photos: {} as Record<string, Photo>,
  /** Sessões em que um áudio enviado está sendo transcrito. */
  sending: {} as Record<string, { messageId: string; percent: number }>,
  profile: null as ProfileData | null,
  reminders: { open: [], done: [] } as ReminderList,
  remindersLoaded: false,
})

export function isBusy(sessionId: string): boolean {
  const stream = store.streams[sessionId]
  return (!!stream && !stream.error) || !!store.sending[sessionId] || !!store.elsewhere[sessionId]
}

export function canChat(): boolean {
  const { status } = store
  // Uma IA de fora responde mesmo com o Ollama fechado.
  return !!status?.settings.model && status.modelInstalled && (status.ollama.up || !!status.outside)
}

// Estado geral

export async function loadStatus() {
  store.status = await api.get<StatusInfo>('/api/status')
}

export async function loadSessions() {
  store.sessions = await api.get<Session[]>('/api/sessions')
  store.sessionsLoaded = true
}

export async function loadSession(id: string): Promise<SessionDetail> {
  const detail = await api.get<SessionDetail>(`/api/sessions/${id}`)
  // O áudio que ainda está sendo transcrito só existe na tela: não some numa recarga.
  const sending = store.details[id]?.messages.find((m) => m.id === store.sending[id]?.messageId)
  if (sending) detail.messages.push(sending)
  store.details[id] = detail
  store.elsewhere[id] = detail.generating && !store.streams[id]
  if (detail.dossierUpdating) store.dossierState[id] = 'atualizando'
  else if (store.dossierState[id] === 'atualizando') store.dossierState[id] = 'pronto'
  return detail
}

// Projetos

export async function loadProjects() {
  store.projects = await api.get<Project[]>('/api/projects')
}

export function projectById(id: string): Project | null {
  return store.projects.find((p) => p.id === id) ?? null
}

type ProjectData = Pick<Project, 'name' | 'notes' | 'share'>

export async function createProject(data: ProjectData): Promise<Project> {
  const project = await api.post<Project>('/api/projects', data)
  await loadProjects()
  return project
}

export async function updateProject(id: string, data: Partial<ProjectData>) {
  await api.patch<Project>(`/api/projects/${id}`, data)
  await loadProjects()
}

export async function deleteProject(id: string) {
  await api.delete(`/api/projects/${id}`)
  await Promise.all([loadProjects(), loadSessions()])
}

export async function moveSession(id: string, projectId: string | null) {
  upsertSession(await api.patch<Session>(`/api/sessions/${id}`, { projectId }))
}

/** Existe uma só, que nasce no primeiro uso. */
export async function openQuick(): Promise<string> {
  const detail = await api.post<SessionDetail>('/api/rapida')
  store.details[detail.session.id] = detail
  upsertSession(detail.session)
  return detail.session.id
}

/** É um pedido para o computador, como "abre o Spotify"? Então não precisa virar uma conversa. */
export async function isOrderText(text: string): Promise<boolean> {
  if (text.length > 200) return false
  return (await api.post<{ pedido: boolean }>('/api/entender', { texto: text })).pedido
}

export async function answerConfirm(id: string, yes: boolean) {
  try {
    await api.post(`/api/confirmacoes/${id}`, { sim: yes })
  } finally {
    // Respondida aqui ou vencida: de um jeito ou de outro, sai da tela.
    dropConfirm(id)
  }
}

function dropConfirm(id: string) {
  if (store.status) store.status.confirmations = store.status.confirmations.filter((c) => c.id !== id)
}

export function sessionTitle(session: Session): string {
  return session.title || (session.kind === 'apresentacao' ? 'Apresentação' : 'Nova sessão')
}

function upsertSession(session: Session) {
  const index = store.sessions.findIndex((s) => s.id === session.id)
  if (index >= 0) store.sessions[index] = session
  else store.sessions.unshift(session)
  store.sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const detail = store.details[session.id]
  if (detail) detail.session = session
}

function upsertMessage(sessionId: string, message: Message) {
  const detail = store.details[sessionId]
  if (!detail) return
  const index = detail.messages.findIndex((m) => m.id === message.id || m.seq === message.seq)
  if (index >= 0) detail.messages[index] = message
  else {
    detail.messages.push(message)
    detail.messages.sort((a, b) => a.seq - b.seq)
  }
}

function removeMessage(sessionId: string, id: string) {
  const detail = store.details[sessionId]
  if (detail) detail.messages = detail.messages.filter((m) => m.id !== id)
}

// Sessões

export async function createSession(kind: 'ideia' | 'apresentacao' = 'ideia', projectId: string | null = null): Promise<SessionDetail> {
  const detail = await api.post<SessionDetail>('/api/sessions', { kind, projectId })
  store.details[detail.session.id] = detail
  upsertSession(detail.session)
  return detail
}

export async function renameSession(id: string, title: string) {
  upsertSession(await api.patch<Session>(`/api/sessions/${id}`, { title }))
}

export async function setSessionStatus(id: string, status: Extract<SessionStatus, 'ativa' | 'arquivada'>) {
  upsertSession(await api.patch<Session>(`/api/sessions/${id}`, { status }))
}

export async function reopenSession(id: string) {
  upsertSession(await api.post<Session>(`/api/sessions/${id}/reopen`))
}

function forgetSession(id: string) {
  store.sessions = store.sessions.filter((s) => s.id !== id)
  delete store.details[id]
  delete store.streams[id]
  delete store.drafts[id]
  delete store.clips[id]
  store.photos[id]?.drop()
  delete store.photos[id]
}

export async function deleteSession(id: string) {
  await api.delete(`/api/sessions/${id}`)
  forgetSession(id)
}

/** Ao sair de uma conversa em que nada ficou, como a de um áudio sem fala, ela some da lista. */
export async function dropIfBlank(id: string) {
  const detail = store.details[id]
  if (!detail || detail.messages.length || detail.session.kind !== 'ideia' || isBusy(id)) return
  if (store.clips[id] || store.photos[id] || store.drafts[id]?.trim() || recording.key === id) return
  const { ok } = await api.delete<{ ok: boolean }>(`/api/sessions/${id}?vazia=1`)
  if (ok) forgetSession(id)
}

// Conversa

function blankMessage(sessionId: string, seq: number, content: string, depth: Depth, action: QuickAction | null, photo: Photo | null = null): Message {
  const id = `local-${Date.now()}`
  if (photo) rememberPhoto(id, photo.url)
  return {
    id,
    sessionId,
    seq,
    role: 'user',
    content,
    thinking: null,
    depth,
    action,
    model: null,
    promptTokens: null,
    outputTokens: null,
    durationMs: null,
    interrupted: false,
    via: 'texto',
    actions: null,
    audio: null,
    image: photo && { width: photo.width, height: photo.height, camera: photo.camera },
    rating: 0,
    correction: null,
    createdAt: new Date().toISOString(),
  }
}

/** Aplica um evento da resposta que chega pela ligação, como numa resposta digitada. */
export function applyLiveChat(sessionId: string, event: ChatEvent) {
  if (event.type === 'start') {
    store.streams[sessionId] = newStream('reply', event.assistantSeq)
    store.elsewhere[sessionId] = false
    if (event.userMessage) upsertMessage(sessionId, event.userMessage)
    return
  }
  const live = store.streams[sessionId]
  if (!live) return
  switch (event.type) {
    case 'thinking':
      live.thinking += event.text
      break
    case 'content':
      live.content += event.text
      break
    case 'action':
      putAction(live, event.action)
      break
    case 'image':
      upsertMessage(sessionId, event.message)
      break
    case 'done':
      upsertMessage(sessionId, event.message)
      delete store.streams[sessionId]
      reloadSessionsSoon()
      break
    case 'error':
    case 'stopped':
      delete store.streams[sessionId]
      break
  }
}

interface Local {
  messageId?: string
  draft?: string
  clip?: Clip
  photo?: Photo | null
}

async function runReply(sessionId: string, path: string, body: object, local: Local) {
  const current = store.streams[sessionId]
  if (current && !current.error) return
  store.streams[sessionId] = newStream('reply')
  const live = store.streams[sessionId] as StreamState
  let started = false
  let saved = false
  try {
    // Quase sempre a foto já chegou lá: o envio dela começa quando é tirada.
    const image = local.photo ? { image: await local.photo.send() } : {}
    for await (const event of streamNdjson<ChatEvent>(path, { ...body, ...image })) {
      switch (event.type) {
        case 'start':
          started = true
          if (local.messageId) removeMessage(sessionId, local.messageId)
          if (local.clip && event.userMessage) rememberAudio(event.userMessage.id, local.clip.url)
          if (local.photo && event.userMessage) rememberPhoto(event.userMessage.id, local.photo.url)
          if (event.userMessage) upsertMessage(sessionId, event.userMessage)
          live.assistantSeq = event.assistantSeq
          live.notice = event.notice
          break
        case 'thinking':
          live.thinking += event.text
          break
        case 'content':
          live.content += event.text
          break
        case 'action':
          putAction(live, event.action)
          break
        case 'image':
          upsertMessage(sessionId, event.message)
          break
        case 'done':
          upsertMessage(sessionId, event.message)
          saved = true
          break
        case 'error':
          live.error = event.message
          break
      }
    }
  } catch (error) {
    live.error = errorText(error)
  }

  if (!started) {
    // O pedido nem começou: desfaz o que a tela adiantou e devolve o texto à caixa.
    delete store.streams[sessionId]
    if (local.messageId) removeMessage(sessionId, local.messageId)
    if (local.draft && !store.drafts[sessionId]) store.drafts[sessionId] = local.draft
    if (local.clip) store.clips[sessionId] = local.clip
    if (local.photo) store.photos[sessionId] = local.photo
    toast(live.error ?? 'Não consegui enviar. Tente de novo.', 'erro')
    void loadSession(sessionId).catch(() => {})
    return
  }
  if (saved && live.error) toast(live.error, 'erro')
  if (saved || !live.error) delete store.streams[sessionId]
  void loadSessions().catch(() => {})
}

export function sendMessage(sessionId: string, input: { content?: string; action?: QuickAction; depth: DepthChoice; photo?: Photo | null }) {
  const detail = store.details[sessionId]
  const photo = input.photo ?? null
  const content = input.action ? QUICK_ACTION_LABELS[input.action] : (input.content ?? '')
  let messageId: string | undefined
  if (detail) {
    const shown = content || (photo ? ONLY_PHOTO : '')
    const message = blankMessage(sessionId, (detail.messages.at(-1)?.seq ?? 0) + 1, shown, input.depth === 'auto' ? 'rapido' : input.depth, input.action ?? null, photo)
    detail.messages.push(message)
    messageId = message.id
  }
  return runReply(
    sessionId,
    `/api/sessions/${sessionId}/messages`,
    input.action ? { action: input.action, depth: input.depth } : { content, depth: input.depth },
    { messageId, draft: input.action ? undefined : content, photo },
  )
}

const uploads = new Map<string, AbortController>()

/** Um áudio vira mensagem em dois passos: primeiro é transcrito, depois segue como qualquer outra. */
export async function sendClip(sessionId: string, clip: Clip, depth: DepthChoice, photo: Photo | null = null) {
  const detail = store.details[sessionId]
  const giveBack = () => {
    store.clips[sessionId] = clip
    if (photo) store.photos[sessionId] = photo
  }
  if (!detail || isBusy(sessionId)) {
    giveBack()
    return
  }
  delete store.clips[sessionId]
  const message = blankMessage(sessionId, (detail.messages.at(-1)?.seq ?? 0) + 1, clip.uploaded?.text ?? '', depth === 'auto' ? 'rapido' : depth, null, photo)
  message.audio = { durationMs: clip.durationMs, peaks: clip.peaks }
  rememberAudio(message.id, clip.url)
  detail.messages.push(message)

  if (!clip.uploaded) {
    const ctrl = new AbortController()
    uploads.set(sessionId, ctrl)
    store.sending[sessionId] = { messageId: message.id, percent: 0 }
    const sending = store.sending[sessionId]
    try {
      clip.uploaded = await uploadClip(clip, (percent) => (sending.percent = percent), ctrl.signal)
      const shown = store.details[sessionId]?.messages.find((m) => m.id === message.id)
      if (shown) shown.content = clip.uploaded.text
    } catch (error) {
      // Nada se perde: o áudio volta para a caixa, pronto para tentar de novo.
      removeMessage(sessionId, message.id)
      giveBack()
      if (!ctrl.signal.aborted) toast(errorText(error), 'erro')
      return
    } finally {
      uploads.delete(sessionId)
      delete store.sending[sessionId]
    }
  }
  await runReply(sessionId, `/api/sessions/${sessionId}/messages`, { audio: clip.uploaded.id, depth }, { messageId: message.id, clip, photo })
}

export function regenerate(sessionId: string, depth: DepthChoice) {
  const detail = store.details[sessionId]
  const lastUser = detail?.messages.findLast((m) => m.role === 'user')
  if (detail && lastUser) detail.messages = detail.messages.filter((m) => m.seq <= lastUser.seq)
  return runReply(sessionId, `/api/sessions/${sessionId}/regenerate`, { depth }, {})
}

export function editLast(sessionId: string, content: string, depth: DepthChoice) {
  const detail = store.details[sessionId]
  const lastUser = detail?.messages.findLast((m) => m.role === 'user')
  if (detail && lastUser) {
    detail.messages = detail.messages.filter((m) => m.seq <= lastUser.seq)
    lastUser.content = content
    lastUser.action = null
  }
  return runReply(sessionId, `/api/sessions/${sessionId}/edit-last`, { content, depth }, { draft: content })
}

export async function stopReply(sessionId: string) {
  const upload = uploads.get(sessionId)
  if (upload) {
    upload.abort()
    return
  }
  try {
    await api.post(`/api/sessions/${sessionId}/stop`)
  } catch (error) {
    toast(errorText(error), 'erro')
  }
}

export function dismissStreamError(sessionId: string) {
  if (store.streams[sessionId]?.error) delete store.streams[sessionId]
}

export async function concludeSession(sessionId: string): Promise<boolean> {
  const current = store.streams[sessionId]
  if (current && !current.error) return false
  store.streams[sessionId] = newStream('conclude')
  const live = store.streams[sessionId] as StreamState
  let done = false
  try {
    for await (const event of streamNdjson<ConcludeEvent>(`/api/sessions/${sessionId}/conclude`, {})) {
      if (event.type === 'status') live.status = event.text
      else if (event.type === 'content') live.content += event.text
      else if (event.type === 'error') live.error = event.message
      else if (event.type === 'done') {
        upsertSession(event.session)
        const detail = store.details[sessionId]
        if (detail) detail.document = event.document
        done = true
      }
    }
  } catch (error) {
    live.error = errorText(error)
  }
  delete store.streams[sessionId]
  if (!done) toast(live.error ?? 'Não consegui encerrar a sessão.', 'erro')
  return done
}

export async function rateMessage(sessionId: string, messageId: string, patch: { rating?: -1 | 0 | 1; correction?: string | null }) {
  const message = await api.patch<Message>(`/api/messages/${messageId}`, patch)
  upsertMessage(sessionId, message)
}

// Dossiê

export async function editDossier(sessionId: string, edit: DossierEdit) {
  const dossier = await api.patch<Dossier>(`/api/sessions/${sessionId}/dossier`, edit)
  const detail = store.details[sessionId]
  if (detail) detail.dossier = dossier
}

export async function refreshDossier(sessionId: string) {
  store.dossierState[sessionId] = 'atualizando'
  try {
    await api.post(`/api/sessions/${sessionId}/dossier/refresh`)
  } catch (error) {
    store.dossierState[sessionId] = 'pronto'
    throw error
  }
}

// Perfil

export async function loadProfile() {
  store.profile = await api.get<ProfileData>('/api/profile')
}

function putProfileItem(item: ProfileItem) {
  if (!store.profile) return
  const index = store.profile.items.findIndex((i) => i.id === item.id)
  if (index >= 0) store.profile.items[index] = item
  else store.profile.items.push(item)
}

export async function updateProfileItem(
  id: string,
  patch: { kind?: ProfileKind; text?: string; status?: 'aprovado' | 'descartado' },
) {
  putProfileItem(await api.patch<ProfileItem>(`/api/profile/${id}`, patch))
}

export async function addProfileItem(kind: ProfileKind, text: string) {
  putProfileItem(await api.post<ProfileItem>('/api/profile', { kind, text }))
}

export async function deleteProfileItem(id: string) {
  await api.delete(`/api/profile/${id}`)
  if (store.profile) store.profile.items = store.profile.items.filter((i) => i.id !== id)
}

// Lembretes

export async function loadReminders() {
  store.reminders = await api.get<ReminderList>('/api/lembretes')
  store.remindersLoaded = true
}

/** O que já chegou na hora e espera uma resposta, na mesma ordem do cartão perto do relógio. */
export const waitingReminders = computed(() => inFront(store.reminders.open, new Date()))

// Ajustes

type Editable = 'model' | 'numCtx' | 'userName' | 'assistantName' | 'setupDone' | 'voice' | 'hands' | 'camera' | 'speakReminders'
export async function saveSettings(patch: Partial<Pick<Settings, Editable>> & { companion?: Partial<Settings['companion']>; gestures?: Partial<Settings['gestures']> }) {
  const settings = await api.patch<Settings>('/api/settings', patch)
  if (store.status) store.status.settings = settings
  if (store.profile) store.profile.userName = settings.userName
  if (patch.model !== undefined) await loadStatus()
  return settings
}

// Eventos do servidor

let source: EventSource | null = null
let sessionsTimer: ReturnType<typeof setTimeout> | null = null

function reloadSessionsSoon() {
  if (sessionsTimer) clearTimeout(sessionsTimer)
  sessionsTimer = setTimeout(() => void loadSessions().catch(() => {}), 300)
}

let statusTimer: ReturnType<typeof setTimeout> | null = null

function reloadStatusSoon() {
  if (statusTimer) clearTimeout(statusTimer)
  statusTimer = setTimeout(() => void loadStatus().catch(() => {}), 150)
}

function handle(event: ServerEvent) {
  switch (event.type) {
    case 'sessions':
      reloadSessionsSoon()
      break
    case 'projects':
      void loadProjects().catch(() => {})
      break
    case 'session':
      upsertSession(event.session)
      break
    case 'generating': {
      const ours = store.streams[event.sessionId]
      if ((ours && !ours.error) || store.inCall === event.sessionId) break
      store.elsewhere[event.sessionId] = event.on
      if (!event.on && store.details[event.sessionId]) void loadSession(event.sessionId).catch(() => {})
      break
    }
    case 'message': {
      // A mensagem que está chegando em stream entra pelo próprio stream.
      const live = store.streams[event.sessionId]
      if (!live || live.assistantSeq !== event.message.seq) upsertMessage(event.sessionId, event.message)
      reloadSessionsSoon()
      break
    }
    case 'message-removed':
      removeMessage(event.sessionId, event.messageId)
      break
    case 'dossier': {
      const detail = store.details[event.sessionId]
      if (detail) detail.dossier = event.dossier
      break
    }
    case 'dossier-status':
      store.dossierState[event.sessionId] = event.state
      break
    case 'profile':
      if (store.status) store.status.pendingProfile = event.pending
      if (store.profile) void loadProfile().catch(() => {})
      break
    case 'confirm':
      dropConfirm(event.request.id)
      store.status?.confirmations.push(event.request)
      break
    case 'confirm-done':
      dropConfirm(event.id)
      break
    case 'status':
      reloadStatusSoon()
      break
    case 'reminders':
      void loadReminders().catch(() => {})
      break
    case 'gesture':
      ui.gesture = { name: event.gesture }
      break
    case 'go':
      ui.goTo = event.path
      break
    case 'restored':
      window.location.reload()
      break
  }
}

async function resync() {
  await Promise.allSettled([loadStatus(), loadProjects(), loadSessions(), loadReminders(), ...Object.keys(store.details).map((id) => loadSession(id))])
}

export function connectEvents() {
  if (source) return
  let opened = false
  source = new EventSource('/api/events')
  source.onopen = () => {
    // Depois de uma queda (o servidor reiniciou), busca tudo de novo.
    if (opened) void resync()
    opened = true
  }
  source.onmessage = (message: MessageEvent<string>) => {
    try {
      handle(JSON.parse(message.data) as ServerEvent)
    } catch {
      // evento ilegível: ignora
    }
  }
}

/** A profundidade escolhida na caixa de mensagem; sem modo de pensar no modelo, não há o que escolher. */
export function preferredDepth(): DepthChoice {
  if (!store.status?.thinking) return 'auto'
  try {
    const saved = localStorage.getItem('jarvis-profundidade')
    return DEPTH_CHOICES.find((d) => d === saved) ?? 'auto'
  } catch {
    return 'auto'
  }
}

const READ_AHEAD_EVERY_MS = 20_000
let lastReadAhead = { key: '', at: 0 }

/** A pessoa vai escrever: o modelo já lê a conversa, e a foto que ela escolheu, e a resposta começa bem antes. */
export function readAhead(sessionId: string | null, projectId: string | null = null, imageId: string | null = null) {
  if (!canChat() || store.inCall || (sessionId && isBusy(sessionId))) return
  const key = `${sessionId}/${projectId}/${imageId}`
  if (lastReadAhead.key === key && Date.now() - lastReadAhead.at < READ_AHEAD_EVERY_MS) return
  lastReadAhead = { key, at: Date.now() }
  void api.post('/api/aquecer', { sessao: sessionId, projeto: projectId, imagem: imageId }).catch(() => {})
}

/** Como o assistente se chama: escolhido no primeiro uso e em Ajustes. */
export const assistantName = computed(() => store.status?.settings.assistantName || DEFAULT_ASSISTANT_NAME)
