import type { Database } from 'bun:sqlite'
import {
  DEFAULT_ASSISTANT_NAME,
  VOICES,
  type AudioMime,
  type ConsensusDocument,
  type Depth,
  type Dossier,
  type ExportedSession,
  type Message,
  type MessageAudio,
  type MessageVia,
  type Phase,
  type Project,
  type ProfileItem,
  type ProfileKind,
  type ProfileStatus,
  type QuickAction,
  type Session,
  type SessionKind,
  type SessionStatus,
  type Settings,
} from '../../shared/types'
import { emptyDossier, normalizeDossierShape } from '../jarvis/dossier'

type Row = Record<string, unknown>

export const newId = () => Bun.randomUUIDv7()

/** Tira acentos e caixa, do mesmo jeito que foldSql faz dentro do SQLite. */
export function foldForSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

// O SQLite só põe em minúscula as letras sem acento; o resto vira replace().
const ACCENTS: [string, string][] = [
  ['á', 'a'], ['à', 'a'], ['â', 'a'], ['ã', 'a'], ['ä', 'a'],
  ['é', 'e'], ['è', 'e'], ['ê', 'e'], ['ë', 'e'],
  ['í', 'i'], ['ì', 'i'], ['î', 'i'], ['ï', 'i'],
  ['ó', 'o'], ['ò', 'o'], ['ô', 'o'], ['õ', 'o'], ['ö', 'o'],
  ['ú', 'u'], ['ù', 'u'], ['û', 'u'], ['ü', 'u'],
  ['ç', 'c'], ['ñ', 'n'],
]

function foldSql(column: string): string {
  let sql = `lower(${column})`
  for (const [from, to] of ACCENTS) {
    sql = `replace(${sql}, '${from}', '${to}')`
    sql = `replace(${sql}, '${from.toUpperCase()}', '${to}')`
  }
  return sql
}

type Value = string | number | null

/** Monta "coluna = ?" só com os campos presentes no patch. */
function assignments(fields: [column: string, value: Value | undefined][]): { sql: string; values: Value[] } {
  const present = fields.filter((field): field is [string, Value] => field[1] !== undefined)
  return { sql: present.map(([column]) => `${column} = ?`).join(', '), values: present.map(([, value]) => value) }
}
const now = () => new Date().toISOString()

export const DEFAULT_SETTINGS: Settings = {
  model: null,
  numCtx: 8192,
  userName: '',
  assistantName: DEFAULT_ASSISTANT_NAME,
  speed: null,
  voice: { voice: 'javert', speed: 1, mode: 'maos-livres' },
  setupDone: false,
  tuned: null,
}

/** Sessão com os campos internos que a interface não recebe. */
export interface SessionRow extends Session {
  profileSeq: number
}

const SESSION_COLUMNS = `s.id, s.project_id, s.kind, s.title, s.title_locked, s.status, s.phase, s.profile_seq, s.created_at, s.updated_at,
  (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count`

function toSession(r: Row): SessionRow {
  return {
    id: r.id as string,
    projectId: (r.project_id as string | null) ?? null,
    kind: r.kind as SessionKind,
    title: r.title as string,
    titleLocked: r.title_locked === 1,
    status: r.status as SessionStatus,
    phase: r.phase as Phase,
    profileSeq: Number(r.profile_seq ?? 0),
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    messageCount: Number(r.message_count ?? 0),
  }
}

function toProject(r: Row): Project {
  return {
    id: r.id as string,
    name: r.name as string,
    notes: r.notes as string,
    share: r.share === 1,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  }
}

export function publicSession(s: SessionRow): Session {
  const { profileSeq: _ignored, ...rest } = s
  return rest
}

/** As mensagens com os dados do áudio, sem o som, que é grande e só vai para quem toca. */
const MESSAGES = `SELECT m.*, a.duration_ms AS audio_ms, a.peaks AS audio_peaks
  FROM messages m LEFT JOIN audios a ON a.message_id = m.id`

function toAudio(r: Row): MessageAudio | null {
  if (typeof r.audio_ms !== 'number') return null
  return { durationMs: r.audio_ms, peaks: String(r.audio_peaks ?? '').split(',').filter(Boolean).map(Number) }
}

function toMessage(r: Row): Message {
  return {
    id: r.id as string,
    sessionId: r.session_id as string,
    seq: Number(r.seq),
    role: r.role as Message['role'],
    content: r.content as string,
    thinking: (r.thinking as string | null) ?? null,
    depth: (r.depth as Depth | null) ?? null,
    action: (r.action as QuickAction | null) ?? null,
    model: (r.model as string | null) ?? null,
    promptTokens: (r.prompt_tokens as number | null) ?? null,
    outputTokens: (r.output_tokens as number | null) ?? null,
    durationMs: (r.duration_ms as number | null) ?? null,
    interrupted: r.interrupted === 1,
    via: (r.via as MessageVia | null) ?? 'texto',
    audio: toAudio(r),
    rating: Number(r.rating) as Message['rating'],
    correction: (r.correction as string | null) ?? null,
    createdAt: r.created_at as string,
  }
}

function toDocument(r: Row): ConsensusDocument {
  return {
    id: r.id as string,
    sessionId: r.session_id as string,
    content: r.content as string,
    createdAt: r.created_at as string,
  }
}

function toProfileItem(r: Row): ProfileItem {
  return {
    id: r.id as string,
    kind: r.kind as ProfileKind,
    text: r.text as string,
    status: r.status as ProfileStatus,
    sourceSessionId: (r.source_session_id as string | null) ?? null,
    sourceSeq: (r.source_seq as number | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  }
}

export interface NewMessage {
  sessionId: string
  role: Message['role']
  content: string
  thinking?: string | null
  depth?: Depth | null
  action?: QuickAction | null
  model?: string | null
  promptTokens?: number | null
  outputTokens?: number | null
  durationMs?: number | null
  interrupted?: boolean
  via?: MessageVia
}

export class Repo {
  constructor(readonly db: Database) {}

  // Ajustes

  getSettings(): Settings {
    const settings: Settings = { ...DEFAULT_SETTINGS }
    const rows = this.db.query('SELECT key, value FROM settings').all() as { key: string; value: string }[]
    for (const row of rows) {
      if (!(row.key in settings)) continue
      try {
        const value = JSON.parse(row.value) as unknown
        const fallback = (DEFAULT_SETTINGS as unknown as Record<string, unknown>)[row.key]
        // Ajuste em objeto (a voz, por exemplo) ganha os campos novos que o padrão tiver.
        const merged =
          fallback && typeof fallback === 'object' && !Array.isArray(fallback) && value && typeof value === 'object'
            ? { ...fallback, ...value }
            : value
        ;(settings as unknown as Record<string, unknown>)[row.key] = merged
      } catch {
        // valor corrompido: fica o padrão
      }
    }
    // Voz de uma versão antiga, que não existe mais, vira a padrão.
    const { voice, speed, mode } = settings.voice
    settings.voice = { voice: VOICES.includes(voice) ? voice : DEFAULT_SETTINGS.voice.voice, speed, mode }
    return settings
  }

  updateSettings(patch: Partial<Settings>): Settings {
    const statement = this.db.query(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    )
    this.db.transaction(() => {
      for (const [key, value] of Object.entries(patch)) {
        if (key in DEFAULT_SETTINGS && value !== undefined) statement.run(key, JSON.stringify(value))
      }
    })()
    return this.getSettings()
  }

  // Sessões

  listSessions(query: string | null): SessionRow[] {
    // Busca sem acento e sem caixa: "decisao" acha "Decisão".
    const folded = query ? foldForSearch(query) : ''
    const like = folded ? `%${folded.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null
    const rows = this.db
      .query(
        `SELECT ${SESSION_COLUMNS} FROM sessions s
         WHERE ?1 IS NULL
            OR ${foldSql('s.title')} LIKE ?1 ESCAPE '\\'
            OR EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id AND ${foldSql('m.content')} LIKE ?1 ESCAPE '\\')
         ORDER BY s.updated_at DESC
         LIMIT 500`,
      )
      .all(like) as Row[]
    return rows.map(toSession)
  }

  /** Todas as sessões, da mais antiga para a mais nova, sem o limite da lista da tela. */
  listAllSessions(): SessionRow[] {
    return (this.db.query(`SELECT ${SESSION_COLUMNS} FROM sessions s ORDER BY s.created_at`).all() as Row[]).map(toSession)
  }

  sessionIdsWithMessageCount(count: number): string[] {
    const rows = this.db
      .query('SELECT s.id FROM sessions s WHERE (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) = ?')
      .all(count) as { id: string }[]
    return rows.map((r) => r.id)
  }

  /** Grava uma conversa vinda de um arquivo exportado, com as falas na mesma numeração. */
  insertExportedSession(s: ExportedSession, id: string, title: string, projectId: string | null) {
    this.db
      .query(
        `INSERT INTO sessions (id, project_id, kind, title, title_locked, status, phase, profile_seq, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, projectId, s.kind, title, s.titleLocked ? 1 : 0, s.status, s.phase, s.profileSeq, s.createdAt, s.updatedAt)
    const message = this.db.query(
      `INSERT INTO messages (id, session_id, seq, role, content, thinking, depth, action, model,
         prompt_tokens, output_tokens, duration_ms, interrupted, rating, correction, via, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const m of s.messages) {
      message.run(
        newId(),
        id,
        m.seq,
        m.role,
        m.content,
        m.thinking,
        m.depth,
        m.action,
        m.model,
        m.promptTokens,
        m.outputTokens,
        m.durationMs,
        m.interrupted ? 1 : 0,
        m.rating,
        m.correction,
        m.via,
        m.createdAt,
      )
    }
    this.saveDossier(id, s.dossier, s.dossierThroughSeq)
    const document = this.db.query("INSERT INTO documents (id, session_id, kind, content, created_at) VALUES (?, ?, 'consenso', ?, ?)")
    for (const d of s.documents) document.run(newId(), id, d.content, d.createdAt)
  }

  getSession(id: string): SessionRow | null {
    const row = this.db.query(`SELECT ${SESSION_COLUMNS} FROM sessions s WHERE s.id = ?`).get(id) as Row | null
    return row ? toSession(row) : null
  }

  createSession(kind: SessionKind, title = '', titleLocked = false, projectId: string | null = null): SessionRow {
    const id = newId()
    const at = now()
    this.db
      .query(
        'INSERT INTO sessions (id, project_id, kind, title, title_locked, status, phase, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, projectId, kind, title, titleLocked ? 1 : 0, 'ativa', 'ideia', at, at)
    return this.getSession(id) as SessionRow
  }

  updateSession(
    id: string,
    patch: { title?: string; titleLocked?: boolean; status?: SessionStatus; phase?: Phase; profileSeq?: number },
  ): SessionRow | null {
    const { sql, values } = assignments([
      ['title', patch.title],
      ['title_locked', patch.titleLocked === undefined ? undefined : patch.titleLocked ? 1 : 0],
      ['status', patch.status],
      ['phase', patch.phase],
      ['profile_seq', patch.profileSeq],
    ])
    if (sql) this.db.query(`UPDATE sessions SET ${sql}, updated_at = ? WHERE id = ?`).run(...values, now(), id)
    return this.getSession(id)
  }

  /** Muda de projeto sem mexer na ordem das sessões: guardar não é conversar. */
  setSessionProject(id: string, projectId: string | null): SessionRow | null {
    this.db.query('UPDATE sessions SET project_id = ? WHERE id = ?').run(projectId, id)
    return this.getSession(id)
  }

  touchSession(id: string) {
    this.db.query('UPDATE sessions SET updated_at = ? WHERE id = ?').run(now(), id)
  }

  /** Marca até onde o perfil já leu, sem mexer na ordem das sessões. */
  setProfileSeq(id: string, seq: number) {
    this.db.query('UPDATE sessions SET profile_seq = ? WHERE id = ?').run(seq, id)
  }

  /** Atualiza a etapa e o título sugeridos pelo dossiê, sem mexer na ordem das sessões. */
  setPhaseAndTitle(id: string, phase: Phase, title: string | null) {
    if (title === null) this.db.query('UPDATE sessions SET phase = ? WHERE id = ?').run(phase, id)
    else this.db.query('UPDATE sessions SET phase = ?, title = ? WHERE id = ?').run(phase, title, id)
  }

  deleteSession(id: string): boolean {
    return this.db.query('DELETE FROM sessions WHERE id = ?').run(id).changes > 0
  }

  // Projetos

  /** Em ordem alfabética: a lista não muda de lugar enquanto a pessoa trabalha. */
  listProjects(): Project[] {
    return (this.db.query('SELECT * FROM projects').all() as Row[])
      .map(toProject)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true }) || a.id.localeCompare(b.id))
  }

  getProject(id: string): Project | null {
    const row = this.db.query('SELECT * FROM projects WHERE id = ?').get(id) as Row | null
    return row ? toProject(row) : null
  }

  createProject(p: Pick<Project, 'name' | 'notes' | 'share'>, id = newId()): Project {
    const at = now()
    this.db
      .query('INSERT INTO projects (id, name, notes, share, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, p.name, p.notes, p.share ? 1 : 0, at, at)
    return this.getProject(id) as Project
  }

  updateProject(id: string, patch: Partial<Pick<Project, 'name' | 'notes' | 'share'>>): Project | null {
    const { sql, values } = assignments([
      ['name', patch.name],
      ['notes', patch.notes],
      ['share', patch.share === undefined ? undefined : patch.share ? 1 : 0],
    ])
    if (sql) this.db.query(`UPDATE projects SET ${sql}, updated_at = ? WHERE id = ?`).run(...values, now(), id)
    return this.getProject(id)
  }

  /** As conversas do projeto continuam, fora de qualquer projeto. */
  deleteProject(id: string): boolean {
    return this.db.query('DELETE FROM projects WHERE id = ?').run(id).changes > 0
  }

  /** O dossiê das outras conversas do projeto, da mais recente para a mais antiga. */
  listProjectDossiers(projectId: string, exceptSessionId: string): { title: string; dossier: Dossier; personSeqs: Set<number> }[] {
    const rows = this.db
      .query(
        `SELECT s.id, s.title FROM sessions s
         WHERE s.project_id = ? AND s.id != ? AND s.kind = 'ideia' AND s.status != 'arquivada'
         ORDER BY s.updated_at DESC LIMIT 12`,
      )
      .all(projectId, exceptSessionId) as { id: string; title: string }[]
    const spoken = this.db.query("SELECT seq FROM messages WHERE session_id = ? AND role = 'user'")
    return rows.map((r) => ({
      title: r.title,
      dossier: this.getDossier(r.id).dossier,
      personSeqs: new Set((spoken.all(r.id) as { seq: number }[]).map((m) => m.seq)),
    }))
  }

  // Mensagens

  listMessages(sessionId: string): Message[] {
    return (this.db.query(`${MESSAGES} WHERE m.session_id = ? ORDER BY m.seq`).all(sessionId) as Row[]).map(toMessage)
  }

  getMessage(id: string): Message | null {
    const row = this.db.query(`${MESSAGES} WHERE m.id = ?`).get(id) as Row | null
    return row ? toMessage(row) : null
  }

  // Áudios: entram já transcritos, sem mensagem, e passam a ser dela no envio.

  insertAudio(a: { mime: AudioMime; durationMs: number; peaks: number[]; transcript: string; data: Uint8Array }): string {
    const id = newId()
    this.db
      .query('INSERT INTO audios (id, mime, duration_ms, peaks, transcript, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, a.mime, a.durationMs, a.peaks.join(','), a.transcript, now(), a.data)
    return id
  }

  /** A transcrição de um áudio que ainda não virou mensagem. */
  pendingTranscript(audioId: string): string | null {
    const row = this.db.query('SELECT transcript FROM audios WHERE id = ? AND message_id IS NULL').get(audioId) as {
      transcript: string
    } | null
    return row?.transcript ?? null
  }

  attachAudio(audioId: string, messageId: string) {
    this.db.query('UPDATE audios SET message_id = ? WHERE id = ? AND message_id IS NULL').run(messageId, audioId)
  }

  getAudio(messageId: string): { mime: string; data: Uint8Array } | null {
    return this.db.query('SELECT mime, data FROM audios WHERE message_id = ?').get(messageId) as { mime: string; data: Uint8Array } | null
  }

  /** Áudios transcritos que nunca viraram mensagem: a pessoa desistiu ou fechou o app. */
  deleteStaleAudios(before: Date) {
    this.db.query('DELETE FROM audios WHERE message_id IS NULL AND created_at < ?').run(before.toISOString())
  }

  nextSeq(sessionId: string): number {
    const row = this.db
      .query('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM messages WHERE session_id = ?')
      .get(sessionId) as { n: number }
    return row.n
  }

  insertMessage(m: NewMessage): Message {
    const id = newId()
    this.db
      .query(
        `INSERT INTO messages (id, session_id, seq, role, content, thinking, depth, action, model,
           prompt_tokens, output_tokens, duration_ms, interrupted, via, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        m.sessionId,
        this.nextSeq(m.sessionId),
        m.role,
        m.content,
        m.thinking ?? null,
        m.depth ?? null,
        m.action ?? null,
        m.model ?? null,
        m.promptTokens ?? null,
        m.outputTokens ?? null,
        m.durationMs ?? null,
        m.interrupted ? 1 : 0,
        m.via ?? 'texto',
        now(),
      )
    this.touchSession(m.sessionId)
    return this.getMessage(id) as Message
  }

  updateMessage(
    id: string,
    patch: {
      content?: string
      depth?: Depth
      action?: QuickAction | null
      rating?: -1 | 0 | 1
      correction?: string | null
      interrupted?: boolean
    },
  ): Message | null {
    const { sql, values } = assignments([
      ['content', patch.content],
      ['interrupted', patch.interrupted === undefined ? undefined : patch.interrupted ? 1 : 0],
      ['depth', patch.depth],
      ['action', patch.action],
      ['rating', patch.rating],
      ['correction', patch.correction],
    ])
    if (sql) this.db.query(`UPDATE messages SET ${sql} WHERE id = ?`).run(...values, id)
    return this.getMessage(id)
  }

  deleteMessage(id: string) {
    this.db.query('DELETE FROM messages WHERE id = ?').run(id)
  }

  /** Apaga as falas depois de `seq` e faz o dossiê e o perfil relerem a partir dali. */
  truncateAfter(sessionId: string, seq: number) {
    this.db.transaction(() => {
      this.db.query('DELETE FROM messages WHERE session_id = ? AND seq > ?').run(sessionId, seq)
      this.db
        .query('UPDATE dossiers SET through_seq = MIN(through_seq, ?) WHERE session_id = ?')
        .run(Math.max(0, seq - 1), sessionId)
      this.db
        .query('UPDATE sessions SET profile_seq = MIN(profile_seq, ?) WHERE id = ?')
        .run(Math.max(0, seq - 1), sessionId)
    })()
  }

  countUserMessagesAfter(sessionId: string, seq: number): number {
    const row = this.db
      .query("SELECT COUNT(*) AS n FROM messages WHERE session_id = ? AND role = 'user' AND seq > ?")
      .get(sessionId, seq) as { n: number }
    return row.n
  }

  // Dossiê

  getDossier(sessionId: string): { dossier: Dossier; throughSeq: number } {
    const row = this.db.query('SELECT data, through_seq FROM dossiers WHERE session_id = ?').get(sessionId) as {
      data: string
      through_seq: number
    } | null
    if (!row) return { dossier: emptyDossier(), throughSeq: 0 }
    try {
      return { dossier: normalizeDossierShape(JSON.parse(row.data)), throughSeq: row.through_seq }
    } catch {
      return { dossier: emptyDossier(), throughSeq: 0 }
    }
  }

  saveDossier(sessionId: string, dossier: Dossier, throughSeq: number) {
    this.db
      .query(
        `INSERT INTO dossiers (session_id, data, through_seq, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (session_id) DO UPDATE SET data = excluded.data, through_seq = excluded.through_seq, updated_at = excluded.updated_at`,
      )
      .run(sessionId, JSON.stringify(dossier), throughSeq, now())
  }

  // Perfil

  listProfile(includeDiscarded = false): ProfileItem[] {
    const sql = includeDiscarded
      ? 'SELECT * FROM profile_items ORDER BY created_at'
      : "SELECT * FROM profile_items WHERE status != 'descartado' ORDER BY created_at"
    return (this.db.query(sql).all() as Row[]).map(toProfileItem)
  }

  getProfileItem(id: string): ProfileItem | null {
    const row = this.db.query('SELECT * FROM profile_items WHERE id = ?').get(id) as Row | null
    return row ? toProfileItem(row) : null
  }

  insertProfileItem(item: {
    kind: ProfileKind
    text: string
    status: ProfileStatus
    sourceSessionId?: string | null
    sourceSeq?: number | null
  }): ProfileItem {
    const id = newId()
    const at = now()
    this.db
      .query(
        'INSERT INTO profile_items (id, kind, text, status, source_session_id, source_seq, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, item.kind, item.text, item.status, item.sourceSessionId ?? null, item.sourceSeq ?? null, at, at)
    return this.getProfileItem(id) as ProfileItem
  }

  updateProfileItem(
    id: string,
    patch: { kind?: ProfileKind; text?: string; status?: ProfileStatus },
  ): ProfileItem | null {
    const { sql, values } = assignments([
      ['kind', patch.kind],
      ['text', patch.text],
      ['status', patch.status],
    ])
    if (sql) this.db.query(`UPDATE profile_items SET ${sql}, updated_at = ? WHERE id = ?`).run(...values, now(), id)
    return this.getProfileItem(id)
  }

  deleteProfileItem(id: string): boolean {
    return this.db.query('DELETE FROM profile_items WHERE id = ?').run(id).changes > 0
  }

  countProfile(status: ProfileStatus): number {
    const row = this.db.query('SELECT COUNT(*) AS n FROM profile_items WHERE status = ?').get(status) as { n: number }
    return row.n
  }

  // Documentos de consenso

  latestDocument(sessionId: string): ConsensusDocument | null {
    const row = this.db
      .query(
        "SELECT id, session_id, content, created_at FROM documents WHERE session_id = ? AND kind = 'consenso' ORDER BY created_at DESC LIMIT 1",
      )
      .get(sessionId) as Row | null
    return row ? toDocument(row) : null
  }

  listDocuments(sessionId: string): ConsensusDocument[] {
    const rows = this.db
      .query("SELECT id, session_id, content, created_at FROM documents WHERE session_id = ? AND kind = 'consenso' ORDER BY created_at")
      .all(sessionId) as Row[]
    return rows.map(toDocument)
  }

  insertDocument(sessionId: string, content: string): ConsensusDocument {
    const id = newId()
    this.db
      .query("INSERT INTO documents (id, session_id, kind, content, created_at) VALUES (?, ?, 'consenso', ?, ?)")
      .run(id, sessionId, content, now())
    return this.latestDocument(sessionId) as ConsensusDocument
  }
}
