import {
  DEFAULT_ASSISTANT_NAME,
  LIMITS,
  LIST_SECTIONS,
  PATH_STATUSES,
  PATH_STATUS_LABELS,
  PHASES,
  PHASE_LABELS,
  SECTION_LABELS,
  isPhase,
  type Dossier,
  type DossierEdit,
  type DossierItem,
  type Message,
  type PathItem,
  type PathStatus,
  type Phase,
} from '../../shared/types'

const MAX_ITEMS = 15
const MAX_REMOVED = 200
const newId = () => Bun.randomUUIDv7()

export class DossierEditError extends Error {}

export function emptyDossier(): Dossier {
  return {
    title: '',
    phase: 'ideia',
    idea: null,
    destination: null,
    facts: [],
    assumptions: [],
    openQuestions: [],
    paths: [],
    decisions: [],
    nextSteps: [],
    removed: [],
  }
}

/** Chave para comparar textos: sem acento, caixa ou pontuação. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function asItem(value: unknown): DossierItem | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<DossierItem>
  if (typeof v.id !== 'string' || typeof v.text !== 'string') return null
  return {
    id: v.id,
    text: v.text,
    source: typeof v.source === 'number' ? v.source : null,
    pinned: v.pinned === true,
    edited: v.edited === true,
  }
}

function asPath(value: unknown): PathItem | null {
  const item = asItem(value)
  if (!item) return null
  const v = value as Partial<PathItem>
  return {
    ...item,
    status: (PATH_STATUSES as readonly string[]).includes(v.status ?? '') ? (v.status as PathStatus) : 'em-analise',
    reason: typeof v.reason === 'string' ? v.reason : '',
  }
}

/** Lê um dossiê guardado, preenchendo o que faltar (bancos antigos, dados corrompidos). */
export function normalizeDossierShape(raw: unknown): Dossier {
  if (!raw || typeof raw !== 'object') return emptyDossier()
  const o = raw as Record<string, unknown>
  const list = (v: unknown) => (Array.isArray(v) ? v.map(asItem).filter((i): i is DossierItem => i !== null) : [])
  return {
    title: typeof o.title === 'string' ? o.title : '',
    phase: isPhase(o.phase) ? o.phase : 'ideia',
    idea: asItem(o.idea),
    destination: asItem(o.destination),
    facts: list(o.facts),
    assumptions: list(o.assumptions),
    openQuestions: list(o.openQuestions),
    paths: Array.isArray(o.paths) ? o.paths.map(asPath).filter((p): p is PathItem => p !== null) : [],
    decisions: list(o.decisions),
    nextSteps: list(o.nextSteps),
    removed: Array.isArray(o.removed) ? o.removed.filter((r): r is string => typeof r === 'string') : [],
  }
}

export function isDossierEmpty(d: Dossier): boolean {
  return !d.idea && !d.destination && LIST_SECTIONS.every((s) => d[s].length === 0)
}

// Extração pelo modelo: o esquema usa chaves em português, a língua da conversa.

const itemSchema = {
  type: 'object',
  properties: { texto: { type: 'string' }, fala: { type: 'integer' } },
  required: ['texto', 'fala'],
}
const listSchema = { type: 'array', items: itemSchema }

export const DOSSIER_SCHEMA = {
  type: 'object',
  properties: {
    titulo: { type: 'string' },
    etapa: { type: 'string', enum: [...PHASES] },
    ideia: itemSchema,
    destino: itemSchema,
    fatos: listSchema,
    premissas: listSchema,
    perguntas: listSchema,
    caminhos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          texto: { type: 'string' },
          fala: { type: 'integer' },
          status: { type: 'string', enum: [...PATH_STATUSES] },
          motivo: { type: 'string' },
        },
        required: ['texto', 'fala', 'status', 'motivo'],
      },
    },
    decisoes: listSchema,
    proximosPassos: listSchema,
  },
  required: [
    'titulo',
    'etapa',
    'ideia',
    'destino',
    'fatos',
    'premissas',
    'perguntas',
    'caminhos',
    'decisoes',
    'proximosPassos',
  ],
}

export interface RawItem {
  text: string
  source: number | null
}
export interface RawPath extends RawItem {
  status: PathStatus
  reason: string
}
export interface Extracted {
  title: string
  phase: Phase | null
  idea: RawItem | null
  destination: RawItem | null
  facts: RawItem[]
  assumptions: RawItem[]
  openQuestions: RawItem[]
  paths: RawPath[]
  decisions: RawItem[]
  nextSteps: RawItem[]
}

const clean = (text: string, max: number = LIMITS.dossierItem) => text.replace(/\s+/g, ' ').trim().slice(0, max)

// O modelo pequeno preenche a seção vazia com "Nenhuma", copia uma fala inteira e chama de
// caminho o ato de pensar.

const NOTHING =
  /^(?:nenhum[ao]?(?: (?:decisao|informacao|definid[ao]|decidid[ao]|caminho|passo|pergunta|premissa|fato))?(?: ainda)?|nada(?: (?:decidido|definido|ainda))*|vazio|n a|(?:ainda )?nao (?:ha|houve|se aplica|decidir|definid[ao]|decidid[ao]|informad[ao])(?: ainda)?)$/
const NOT_A_PATH = /^(?:analisar|avaliar|pensar|refletir|estudar|definir|decidir|continuar|aprofundar)(?: (?:mais|melhor|ainda|a ideia|o plano|as opcoes))*$/
const ASKS_PERSON = /^perguntar (?:a[os]?|para [oa]) (?:usuari[oa]|pessoa)\b/
/** "O usuário quer abrir uma loja" é dito dela mesma: "Quer abrir uma loja". */
const ABOUT_PERSON = /^(?:o usuário|a usuária|a pessoa)\s+(?!que\s|respons|cert|cont)/iu
const LINE_START = /^(?:\[?fala \d+\]?:?\s*)?(?:pessoa:\s*)?/iu

function tidy(raw: string, assistantName: string): string {
  const line = clean(raw).replace(LINE_START, '')
  if (line.toLowerCase().startsWith(`${assistantName.toLowerCase()}:`) || NOTHING.test(normalize(line))) return ''
  const text = line.replace(ABOUT_PERSON, '')
  return text === line ? text : text.charAt(0).toUpperCase() + text.slice(1)
}

export function parseExtraction(raw: string, maxSeq: number, assistantName = DEFAULT_ASSISTANT_NAME): Extracted | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const o = parsed as Record<string, unknown>

  const item = (value: unknown): RawItem | null => {
    if (!value || typeof value !== 'object') return null
    const v = value as Record<string, unknown>
    const text = typeof v.texto === 'string' ? tidy(v.texto, assistantName) : ''
    if (!text) return null
    const fala = v.fala
    const source = typeof fala === 'number' && Number.isInteger(fala) && fala >= 1 && fala <= maxSeq ? fala : null
    return { text, source }
  }
  const list = <T extends RawItem>(value: unknown, make: (v: unknown) => T | null): T[] => {
    if (!Array.isArray(value)) return []
    const seen = new Set<string>()
    const out: T[] = []
    for (const entry of value) {
      const made = make(entry)
      if (!made) continue
      const key = normalize(made.text)
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(made)
      if (out.length >= MAX_ITEMS) break
    }
    return out
  }
  const path = (value: unknown): RawPath | null => {
    const base = item(value)
    if (!base || NOT_A_PATH.test(normalize(base.text))) return null
    const v = value as Record<string, unknown>
    const status = (PATH_STATUSES as readonly string[]).includes(String(v.status))
      ? (v.status as PathStatus)
      : 'em-analise'
    return { ...base, status, reason: typeof v.motivo === 'string' ? clean(v.motivo) : '' }
  }

  return {
    title: typeof o.titulo === 'string' ? clean(o.titulo, 80) : '',
    phase: isPhase(o.etapa) ? o.etapa : null,
    idea: item(o.ideia),
    destination: item(o.destino),
    facts: list(o.fatos, item),
    assumptions: list(o.premissas, item),
    openQuestions: list(o.perguntas, item),
    paths: list(o.caminhos, path),
    decisions: list(o.decisoes, item),
    nextSteps: list(o.proximosPassos, item).filter((s) => !ASKS_PERSON.test(normalize(s.text))),
  }
}

const FUNCTION_WORDS = new Set(
  'para por com sem que uma uns umas dos das nos nas pelo pela mais mas como isso esse essa este esta seu sua meu minha ele ela ser ter tem ate nao sim sobre entre quando onde muito pessoa quer deseja'.split(' '),
)
/** O começo das palavras que dizem algo: "começar" e "começando" contam como a mesma. */
function stems(text: string): Set<string> {
  const words = normalize(text).split(' ')
  return new Set(words.filter((w) => (w.length > 2 && !FUNCTION_WORDS.has(w)) || /\d/.test(w)).map((w) => w.slice(0, 5)))
}

/** Em 14 conversas de teste com um modelo pequeno, o inventado ficou em até 0,15 e o dito pela pessoa, em 0,31 ou mais. */
const MIN_SHARED_WORDS = 0.2

function shares(text: string, said: string): boolean {
  const known = stems(said)
  const words = [...stems(text)]
  return !words.length || words.filter((w) => known.has(w)).length / words.length >= MIN_SHARED_WORDS
}

/** Palavras de quem fala do cenário final, e não só da ideia. */
const GOAL =
  /\b(?:objetivos?|metas?|sonh\w+|destino|cenario|futuro|final|sucesso|alcanc\w+|cheg\w+|ganh\w+|fatur\w+|lucr\w+|viver d\w+|larg\w+|sair d\w+|daqui a|em (?:\d+|um|dois|tres|seis|doze) (?:mes|meses|ano|anos|semanas)|por (?:mes|semana|ano|dia)|ate (?:o |a )?(?:fim|ano|\d+)|ano que vem|quero (?:ser|ter|que))\b/
const NO_ANSWER = /^(?:(?:ainda|bom|ah|entao|olha|eu) )*(?:nao sei|sei la|nao pensei|nao decidi)\b/

type Heard = Pick<Message, 'seq' | 'role' | 'content'> & Partial<Pick<Message, 'image'>> & { written?: string }

/** A pessoa já contou aonde quer chegar, por conta própria ou respondendo a quem perguntou? */
function toldGoal(messages: Heard[]): { asked: boolean; told: boolean } {
  let asked = false
  let told = false
  messages.forEach((m, i) => {
    if (m.role !== 'user') return
    const before = messages[i - 1]
    const question = before?.role === 'assistant' && before.content.includes('?') && GOAL.test(normalize(before.content))
    asked ||= question
    told ||= GOAL.test(normalize(m.content)) || (question && !/\?\s*$/.test(m.content) && !NO_ANSWER.test(normalize(m.content)))
  })
  return { asked, told }
}

export interface Doubt {
  /** O modelo é pequeno: preenche o destino logo na primeira fala, enfeitando a própria ideia. */
  small: boolean
  /** O dossiê já tem um destino. */
  known: boolean
}

/**
 * Tira da leitura o que a pessoa não disse. Fato precisa vir de uma fala dela; se veio com uma
 * foto, precisa usar o que ela escreveu ou o que está escrito na foto, porque a descrição é do
 * modelo. Destino precisa também usar palavras dela, ou da fala do assistente que ela respondeu.
 */
export function keepWhatPersonSaid(extracted: Extracted, messages: Heard[], doubt: Doubt = { small: false, known: false }): Extracted {
  const said = messages.filter((m) => m.role === 'user')
  const facts = extracted.facts.filter((f) => {
    const from = said.find((m) => m.seq === f.source)
    return !!from && (!from.image || shares(f.text, `${from.content} ${from.written ?? ''}`))
  })
  let { destination, phase } = extracted
  if (destination) {
    const { source } = destination
    const answered = source !== null && said.some((m) => m.seq === source) ? messages.findLast((m) => m.seq < source && m.role === 'assistant') : null
    if (!shares(destination.text, [...said, ...(answered ? [answered] : [])].map((m) => m.content).join(' '))) destination = null
  }
  if (doubt.small && !doubt.known) {
    const goal = toldGoal(messages)
    if (!goal.told) destination = null
    // Sem isto, a conversa pulava a pergunta mais importante: aonde a pessoa quer chegar.
    if (!goal.told && !goal.asked && phase && PHASES.indexOf(phase) > PHASES.indexOf('destino')) phase = 'destino'
  }
  return { ...extracted, facts, destination, phase }
}

const LEADS = [
  /^(?:ol[áa]|oi|ei|claro|certo|bom|ok)(?:,? \p{L}+)?[,!.]+\s*/iu,
  /^(?:(?:nossa|uau|opa|ah|eita|legal|bacana|que \p{L}+)[,!.…]+\s*)+/iu,
  /^olha(?:ndo)?(?: só| aí| isso| pela câmera)?[,:!.…]*\s+/iu,
  /^está escrito:?\s*/iu,
  /^(?:isso|isto|ess[ae]s?|est[ae]s?|el[ae]s?|aqui)\s+/iu,
  /^(?:a )?(?:foto|imagem)\s+/iu,
  /^(?:é|são|parecem?(?: ser)?|mostra|tem|há|aparecem?)\s+/iu,
  /^(?:uma?s?|uns|os?|as?)\s+/iu,
]

/** "Não consigo identificar" não dá nome a nada. */
const UNSURE = /^(?:não|sim|talvez|desculp|infelizmente|acho|nenhum)/iu

/** O nome de uma conversa que começou por uma foto: "É uma guitarra elétrica, com…" vira "Guitarra elétrica". */
export function nameFromPhoto(answer: string): string {
  let text = answer.replace(/[*_`>#"“”]+/g, '').trim()
  for (const lead of LEADS) text = text.replace(lead, '')
  const first = (text.split(/[,.;!?\n(]| (?:com|que|feit\p{L}+|sobre|dizendo|em cima) /iu)[0] ?? '').trim()
  const short = first.length > 40 ? first.slice(0, 41).replace(/\s+\S*$/, '') : first
  return short.length < 4 || UNSURE.test(short) ? '' : short.charAt(0).toUpperCase() + short.slice(1)
}

/** O que a própria pessoa disse, escreveu ou fixou; o resto veio do próprio assistente. */
export function isFromPerson(item: DossierItem, personSeqs: Set<number>): boolean {
  return item.edited || item.pinned || (item.source !== null && personSeqs.has(item.source))
}

/**
 * Junta o que o modelo extraiu com o dossiê atual. O que a pessoa fixou ou editou
 * nunca é sobrescrito, o que ela apagou ou corrigiu não volta, e itens iguais mantêm o id.
 */
export function mergeDossier(prev: Dossier, next: Extracted): Dossier {
  const removed = new Set(prev.removed)

  const single = (old: DossierItem | null, raw: RawItem | null): DossierItem | null => {
    if (old && (old.pinned || old.edited)) return old
    if (!raw || removed.has(normalize(raw.text))) return old
    if (old && normalize(old.text) === normalize(raw.text)) return { ...old, source: old.source ?? raw.source }
    return { id: newId(), text: raw.text, source: raw.source, pinned: false, edited: false }
  }

  const merge = <T extends DossierItem, R extends RawItem>(old: T[], raw: R[], make: (r: R, reuse?: T) => T): T[] => {
    const kept = old.filter((i) => i.pinned || i.edited)
    const taken = new Set(kept.map((i) => normalize(i.text)))
    const byKey = new Map(old.map((i) => [normalize(i.text), i] as const))
    const out = [...kept]
    for (const r of raw) {
      const key = normalize(r.text)
      if (!key || taken.has(key) || removed.has(key)) continue
      taken.add(key)
      out.push(make(r, byKey.get(key)))
    }
    return out.slice(0, MAX_ITEMS)
  }

  const plain = (r: RawItem, reuse?: DossierItem): DossierItem => ({
    id: reuse?.id ?? newId(),
    text: r.text,
    source: r.source ?? reuse?.source ?? null,
    pinned: false,
    edited: false,
  })

  return {
    title: next.title || prev.title,
    phase: next.phase ?? prev.phase,
    idea: single(prev.idea, next.idea),
    destination: single(prev.destination, next.destination),
    facts: merge(prev.facts, next.facts, plain),
    assumptions: merge(prev.assumptions, next.assumptions, plain),
    openQuestions: merge(prev.openQuestions, next.openQuestions, plain),
    paths: merge(prev.paths, next.paths, (r: RawPath, reuse?: PathItem) => ({
      ...plain(r, reuse),
      status: r.status,
      reason: r.reason,
    })),
    decisions: merge(prev.decisions, next.decisions, plain),
    nextSteps: merge(prev.nextSteps, next.nextSteps, plain),
    removed: prev.removed,
  }
}

function remember(removed: string[], text: string): string[] {
  const key = normalize(text)
  if (!key || removed.includes(key)) return removed
  return [...removed, key].slice(-MAX_REMOVED)
}

/** Edição feita pela pessoa no painel. Itens editados à mão ficam protegidos. */
/** Ao corrigir um item, o texto antigo entra na lista do que não deve voltar. */
function replaced(removed: string[], oldText: string, newText: string): string[] {
  return normalize(oldText) === normalize(newText) ? removed : remember(removed, oldText)
}

export function applyEdit(dossier: Dossier, edit: DossierEdit): Dossier {
  const next = structuredClone(dossier)

  if (edit.op === 'status') {
    const path = next.paths.find((p) => p.id === edit.id)
    if (!path) throw new DossierEditError('Item não encontrado.')
    path.status = edit.status
    path.reason = edit.reason
    path.edited = true
    return next
  }

  const section = edit.section
  if (section === 'idea' || section === 'destination') {
    const current = next[section]
    if (edit.op === 'add' || edit.op === 'edit') {
      // O texto corrigido não pode voltar na próxima extração.
      if (current) next.removed = replaced(next.removed, current.text, edit.text)
      next[section] = {
        id: current?.id ?? newId(),
        text: edit.text,
        source: current?.source ?? null,
        pinned: current?.pinned ?? false,
        edited: true,
      }
    } else if (edit.op === 'remove') {
      if (current) next.removed = remember(next.removed, current.text)
      next[section] = null
    } else {
      if (!current) throw new DossierEditError('Item não encontrado.')
      current.pinned = edit.pinned
    }
    return next
  }

  const list = next[section] as DossierItem[]
  const find = (id: string) => {
    const found = list.find((i) => i.id === id)
    if (!found) throw new DossierEditError('Item não encontrado.')
    return found
  }
  switch (edit.op) {
    case 'add': {
      if (list.length >= MAX_ITEMS * 2) throw new DossierEditError('Essa seção já tem itens demais.')
      const item: DossierItem = { id: newId(), text: edit.text, source: null, pinned: false, edited: true }
      list.push(section === 'paths' ? ({ ...item, status: 'em-analise', reason: '' } as PathItem) : item)
      break
    }
    case 'edit': {
      const item = find(edit.id)
      next.removed = replaced(next.removed, item.text, edit.text)
      item.text = edit.text
      item.edited = true
      break
    }
    case 'remove': {
      const index = list.findIndex((i) => i.id === edit.id)
      if (index < 0) throw new DossierEditError('Item não encontrado.')
      next.removed = remember(next.removed, (list[index] as DossierItem).text)
      list.splice(index, 1)
      break
    }
    case 'pin':
      find(edit.id).pinned = edit.pinned
      break
  }
  return next
}

/** O dossiê em texto, para os prompts. */
export function dossierToText(d: Dossier): string {
  if (isDossierEmpty(d)) return ''
  const mark = (i: DossierItem) => (i.source ? ` [fala ${i.source}]` : '')
  const lines: string[] = []
  if (d.title) lines.push(`Título: ${d.title}`)
  lines.push(`Etapa: ${PHASE_LABELS[d.phase]}`)
  if (d.idea) lines.push(`${SECTION_LABELS.idea}: ${d.idea.text}${mark(d.idea)}`)
  if (d.destination) lines.push(`${SECTION_LABELS.destination}: ${d.destination.text}${mark(d.destination)}`)
  for (const section of LIST_SECTIONS) {
    const items = d[section]
    if (!items.length) continue
    lines.push(`${SECTION_LABELS[section]}:`)
    for (const item of items) {
      if (section === 'paths') {
        const p = item as PathItem
        const status = `${PATH_STATUS_LABELS[p.status]}${p.reason ? `: ${p.reason}` : ''}`
        lines.push(`- ${p.text} (${status})${mark(p)}`)
      } else {
        lines.push(`- ${item.text}${mark(item)}`)
      }
    }
  }
  return lines.join('\n')
}
