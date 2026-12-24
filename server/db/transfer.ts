// Exportar e importar conversas entre um JARVIS e outro. Diferente da cópia de
// segurança, a importação junta: nada do que já existe aqui é apagado ou trocado.
// O arquivo vem de fora, então cada campo é conferido antes de qualquer gravação,
// e a gravação acontece numa transação só: ou entra tudo, ou nada.

import { createHash } from 'node:crypto'
import {
  ACTION_STATES,
  CONVERSATIONS_FORMAT,
  CONVERSATIONS_VERSION,
  LIMITS,
  PHASES,
  QUICK_ACTIONS,
  type ActionRecord,
  type ConversationsFile,
  type ExportedMessage,
  type ExportedSession,
  type ImportResult,
  type Message,
  type MessageImage,
} from '../../shared/types'
import { HttpError } from '../http'
import { checkImage, MAX_SMALL } from '../imagem'
import { normalizeDossierShape } from '../jarvis/dossier'
import { foldForSearch, newId, type Repo, type SessionRow } from './repo'

export const IMPORT_LIMIT_BYTES = 100 * 1024 * 1024
export const NOT_AN_EXPORT = 'Este arquivo não é uma exportação de conversas do JARVIS.'

const MAX_SESSIONS = 5_000
const MAX_MESSAGES = 10_000
const MAX_CONTENT = 200_000
const MAX_THINKING = 500_000
const MAX_DOCUMENTS = 100
const MAX_DOCUMENT = 1_000_000
const MAX_DOSSIER = 2_000_000
const MAX_MODEL = 200
const MAX_ACTIONS = 100
const MAX_WRITTEN = 5_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COPY_SUFFIX = ' (importada)'

// Exportar

/** A foto viaja na versão pequena: a que o modelo lê aqui, e que deixa o arquivo leve. */
function exportImage(repo: Repo, m: Message): ExportedMessage['image'] {
  const seen = m.image && repo.imageToSee(m.id, true)
  return seen ? { ...(m.image as MessageImage), written: seen.written, data: Buffer.from(seen.bytes).toString('base64') } : null
}

function exportSession(repo: Repo, s: SessionRow): ExportedSession {
  const { dossier, throughSeq } = repo.getDossier(s.id)
  const project = s.projectId ? repo.getProject(s.projectId) : null
  return {
    id: s.id,
    project: project && { id: project.id, name: project.name, notes: project.notes, share: project.share },
    kind: s.kind,
    title: s.title,
    titleLocked: s.titleLocked,
    status: s.status,
    phase: s.phase,
    profileSeq: s.profileSeq,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    messages: repo.listMessages(s.id).map((m) => ({
      seq: m.seq,
      role: m.role,
      content: m.content,
      thinking: m.thinking,
      depth: m.depth,
      action: m.action,
      model: m.model,
      promptTokens: m.promptTokens,
      outputTokens: m.outputTokens,
      durationMs: m.durationMs,
      interrupted: m.interrupted,
      via: m.via,
      actions: m.actions,
      rating: m.rating,
      correction: m.correction,
      createdAt: m.createdAt,
      image: exportImage(repo, m),
    })),
    dossier,
    dossierThroughSeq: throughSeq,
    documents: repo.listDocuments(s.id).map((d) => ({ content: d.content, createdAt: d.createdAt })),
  }
}

/** Uma conversa, ou todas as que têm alguma fala. */
export function exportConversations(repo: Repo, session?: SessionRow): ConversationsFile {
  const rows = session ? [session] : repo.listAllSessions().filter((s) => s.messageCount > 0)
  return {
    format: CONVERSATIONS_FORMAT,
    version: CONVERSATIONS_VERSION,
    exportedAt: new Date().toISOString(),
    sessions: rows.map((s) => exportSession(repo, s)),
  }
}

// Conferir o arquivo

type Obj = Record<string, unknown>

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const defect = (where: string) => new HttpError(400, `O arquivo está com defeito: ${where}.`)

function oneOf<T extends string>(value: unknown, options: readonly T[]): T | null {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : null
}

function date(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

function optionalText(value: unknown, max: number, where: string): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || value.length > max) throw defect(where)
  return value
}

function parseActions(raw: unknown, where: string): ActionRecord[] | null {
  if (raw === null || raw === undefined) return null
  if (!Array.isArray(raw) || raw.length > MAX_ACTIONS) throw defect(where)
  return raw.map((a: unknown) => {
    const title = isObject(a) ? optionalText(a.title, 300, where) : null
    if (!isObject(a) || !title) throw defect(where)
    const state = oneOf(a.state, ACTION_STATES)
    return {
      id: newId(),
      title,
      // O que ficou no meio do caminho não vai terminar aqui.
      state: state && state !== 'fazendo' ? state : 'falhou',
      detail: optionalText(a.detail, 2000, where) ?? '',
      read: a.read === true,
    }
  })
}

/** O tamanho que vale é o da imagem que veio, e não o que o arquivo diz. */
function parseImage(raw: unknown, where: string): ExportedMessage['image'] {
  if (raw === undefined || raw === null) return null
  if (!isObject(raw) || typeof raw.data !== 'string' || raw.data.length > MAX_SMALL * 1.4) throw defect(where)
  const bytes = new Uint8Array(Buffer.from(raw.data, 'base64'))
  const size = checkImage(bytes, bytes)
  if (!size) throw defect(where)
  return { ...size, camera: raw.camera === true, written: optionalText(raw.written, MAX_WRITTEN, where) ?? '', data: raw.data }
}

function parseMessage(raw: unknown, where: string): ExportedMessage {
  if (!isObject(raw)) throw defect(where)
  const field = (name: string) => `${where}, campo ${name}`
  const seq = count(raw.seq)
  if (!seq) throw defect(field('seq'))
  const role = oneOf(raw.role, ['user', 'assistant'] as const)
  if (!role) throw defect(field('role'))
  if (typeof raw.content !== 'string' || raw.content.length > MAX_CONTENT) throw defect(field('content'))
  const createdAt = date(raw.createdAt)
  if (!createdAt) throw defect(field('createdAt'))
  const rating = raw.rating === 1 || raw.rating === -1 ? raw.rating : 0
  return {
    seq,
    role,
    content: raw.content,
    thinking: optionalText(raw.thinking, MAX_THINKING, field('thinking')),
    depth: oneOf(raw.depth, ['rapido', 'profundo'] as const),
    action: oneOf(raw.action, QUICK_ACTIONS),
    model: optionalText(raw.model, MAX_MODEL, field('model')),
    promptTokens: count(raw.promptTokens),
    outputTokens: count(raw.outputTokens),
    durationMs: count(raw.durationMs),
    interrupted: raw.interrupted === true,
    via: oneOf(raw.via, ['texto', 'voz'] as const) ?? 'texto',
    actions: parseActions(raw.actions, field('actions')),
    rating,
    correction: optionalText(raw.correction, LIMITS.message, field('correction')),
    createdAt,
    image: role === 'user' ? parseImage(raw.image, field('image')) : null,
  }
}

/** Arquivos de antes dos projetos não têm esse campo: a conversa entra solta. */
function parseProject(raw: unknown, where: string): ExportedSession['project'] {
  if (raw === undefined || raw === null) return null
  if (!isObject(raw)) throw defect(where)
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (!name || name.length > LIMITS.projectName) throw defect(`${where}, campo name`)
  return {
    id: typeof raw.id === 'string' && UUID.test(raw.id) ? raw.id.toLowerCase() : newId(),
    name,
    notes: optionalText(raw.notes, LIMITS.projectNotes, `${where}, campo notes`) ?? '',
    share: raw.share !== false,
  }
}

function parseSession(raw: unknown, n: number): ExportedSession {
  const where = `conversa ${n}`
  if (!isObject(raw)) throw defect(where)
  const field = (name: string) => `${where}, campo ${name}`

  const kind = oneOf(raw.kind, ['ideia', 'apresentacao'] as const)
  if (!kind) throw defect(field('kind'))
  const status = oneOf(raw.status, ['ativa', 'arquivada', 'concluida'] as const)
  if (!status) throw defect(field('status'))
  const createdAt = date(raw.createdAt)
  if (!createdAt) throw defect(field('createdAt'))
  if (!Array.isArray(raw.messages) || raw.messages.length > MAX_MESSAGES) throw defect(field('messages'))

  const messages = raw.messages.map((m, i) => parseMessage(m, `${where}, fala ${i + 1}`))
  messages.forEach((m, i) => {
    const previous = messages[i - 1]
    if (previous && m.seq <= previous.seq) throw defect(`${where}, as falas estão fora de ordem`)
  })
  const lastSeq = messages.at(-1)?.seq ?? 0

  const dossier = normalizeDossierShape(raw.dossier)
  if (JSON.stringify(dossier).length > MAX_DOSSIER) throw defect(field('dossier'))

  if (raw.documents !== undefined && (!Array.isArray(raw.documents) || raw.documents.length > MAX_DOCUMENTS)) {
    throw defect(field('documents'))
  }
  const documents = (raw.documents ?? []).map((d: unknown, i: number) => {
    const at = `${where}, documento ${i + 1}`
    if (!isObject(d) || typeof d.content !== 'string' || d.content.length > MAX_DOCUMENT) throw defect(at)
    const docDate = date(d.createdAt)
    if (!docDate) throw defect(`${at}, campo createdAt`)
    return { content: d.content, createdAt: docDate }
  })

  return {
    // Um id fora do formato ganha outro: ele aparece no endereço da conversa.
    id: typeof raw.id === 'string' && UUID.test(raw.id) ? raw.id.toLowerCase() : newId(),
    project: kind === 'ideia' ? parseProject(raw.project, field('project')) : null,
    kind,
    title: typeof raw.title === 'string' ? raw.title.trim().slice(0, LIMITS.title) : '',
    titleLocked: raw.titleLocked === true,
    status,
    phase: oneOf(raw.phase, PHASES) ?? 'ideia',
    profileSeq: Math.min(count(raw.profileSeq) ?? 0, lastSeq),
    createdAt,
    updatedAt: date(raw.updatedAt) ?? createdAt,
    messages,
    dossier,
    dossierThroughSeq: Math.min(count(raw.dossierThroughSeq) ?? 0, lastSeq),
    documents,
  }
}

export function parseConversationsFile(raw: unknown): ExportedSession[] {
  if (!isObject(raw) || raw.format !== CONVERSATIONS_FORMAT) throw new HttpError(400, NOT_AN_EXPORT)
  if (raw.version !== CONVERSATIONS_VERSION) {
    const newer = typeof raw.version === 'number' && raw.version > CONVERSATIONS_VERSION
    throw new HttpError(400, newer ? 'Este arquivo veio de um JARVIS mais novo. Atualize este JARVIS e importe de novo.' : NOT_AN_EXPORT)
  }
  if (!Array.isArray(raw.sessions)) throw new HttpError(400, NOT_AN_EXPORT)
  if (raw.sessions.length > MAX_SESSIONS) throw new HttpError(413, 'O arquivo tem conversas demais.')
  return raw.sessions.map((s, i) => parseSession(s, i + 1))
}

// Importar

/** O que identifica uma conversa: as falas, na ordem. Dossiê e documento derivam delas. */
function fingerprint(messages: Pick<ExportedMessage, 'seq' | 'role' | 'content'>[]): string {
  const hash = createHash('sha256')
  for (const m of messages) hash.update(`${m.seq}\u0000${m.role}\u0000${m.content}\u0001`)
  return hash.digest('hex')
}

/** O mesmo projeto daqui, pelo id ou pelo nome; se não houver, ele é criado. O daqui não muda. */
function projectFor(repo: Repo, project: ExportedSession['project']): string | null {
  if (!project) return null
  const name = foldForSearch(project.name)
  const known = repo.getProject(project.id) ?? repo.listProjects().find((p) => foldForSearch(p.name) === name)
  return (known ?? repo.createProject(project, project.id)).id
}

function copyTitle(title: string): string {
  return `${(title || 'Conversa').slice(0, LIMITS.title - COPY_SUFFIX.length)}${COPY_SUFFIX}`
}

/**
 * Junta as conversas às que já existem. Igual a uma daqui: fica de fora. Mesmo id
 * com outro conteúdo: entra como cópia, e a daqui não muda.
 */
export function importConversations(repo: Repo, sessions: ExportedSession[]): ImportResult {
  const result: ImportResult = { imported: 0, copies: 0, skipped: 0 }
  repo.db.transaction(() => {
    for (const s of sessions) {
      if (s.messages.length === 0) {
        result.skipped++
        continue
      }
      const print = fingerprint(s.messages)
      const twin = repo.sessionIdsWithMessageCount(s.messages.length).some((id) => fingerprint(repo.listMessages(id)) === print)
      if (twin) {
        result.skipped++
      } else if (repo.getSession(s.id)) {
        repo.insertExportedSession(s, newId(), copyTitle(s.title), projectFor(repo, s.project))
        result.copies++
      } else {
        repo.insertExportedSession(s, s.id, s.title, projectFor(repo, s.project))
        result.imported++
      }
    }
  })()
  return result
}
