import { addDays, atTime, daysBetween, HOUR, MINUTE, minutesOf, nextTime, ringsAt, sayAt, sayClock, sayDay, sayDuration, sayMoment, sayRepeat } from '../../shared/calendario'
import { LIMITS, REMINDER_KINDS, type Reminder, type ReminderDraft, type ReminderKind } from '../../shared/types'
import type { Args, Context, Done, Plan, Tool } from '../desktop/catalogo'
import { Refusal } from '../desktop/maos'
import { fold, likeness, SURE, wordsOf } from '../desktop/texto'
import { MAX_REMINDERS, nextRing, type Reminders, SNOOZE } from './lembretes'
import { ACTS, type Act, AT_REST, corrected, type Pending, reminderSteps } from './pedido'
import { readWhen, type Reading, type When } from './quando'

// Marcar, ver, adiar, mudar e cancelar. Servem à regra, que lê a frase sozinha, e ao modelo, que
// só escolhe a ferramenta: a data vai do jeito que a pessoa disse, e quem faz a conta é quando.ts.

/** O que uma conversa lembra entre um pedido de lembrete e a fala seguinte. */
export interface ReminderMemory {
  pending: Pending | null
  /** O que acabou de ser marcado: "às 10", dito em seguida, muda esses. */
  made: string[]
  /** Os que ele acabou de mostrar: "apaga todos" é sobre esses. */
  shown: string[]
}
export const newReminderMemory = (): ReminderMemory => ({ pending: null, made: [], shown: [] })

/** De onde veio o pedido: "me lembra disso" precisa saber do que se falava. */
export interface About {
  /** A conversa sobre uma ideia, para o lembrete levar de volta a ela. */
  sessionId: string | null
  title: string
  /** O que a pessoa tinha dito antes. */
  before: string
}

/** Longe assim, a pessoa pode desligar o computador antes de o alarme tocar. */
const FAR = HOUR
/** Quantos ele diz de uma vez: mais que isso, falado, ninguém guarda. */
const TOLD = 8

const str = (a: Args, name: string) => (typeof a[name] === 'string' ? (a[name] as string).trim() : '')
const field = (description: string, more: object = {}) => ({ type: 'string', description, ...more })
const said = (r: Pick<Reminder, 'text' | 'kind'>) => r.text || (r.kind === 'lembrete' ? 'aviso' : r.kind)
const many = (kind: ReminderKind | null, n: number) => (kind === 'alarme' ? (n === 1 ? 'alarme' : 'alarmes') : kind === 'timer' ? (n === 1 ? 'timer' : 'timers') : n === 1 ? 'lembrete' : 'lembretes')
const list = (items: string[]) => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`)

const kindIn = (a: Args): ReminderKind | null => REMINDER_KINDS.find((k) => k === fold(str(a, 'tipo'))) ?? null

/** Um modelo às vezes manda a data no formato de máquina, em vez de como a pessoa disse. */
function read(quando: string, now: Date, kind: ReminderKind, base?: Date): Reading {
  const iso = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?/.exec(quando)
  if (!iso) return readWhen(quando, now, { kind, base })
  const [, y, m, d, h = '09', min = '00'] = iso
  return readWhen(`${d}/${m}/${y} às ${h}:${min}`, now, { kind })
}

/** Um modelo pequeno chama de timer o que tem hora certa, e de alarme o que é uma contagem. */
function settle(quando: string, now: Date, asked: ReminderKind): { kind: ReminderKind; reading: Reading } {
  let kind = asked
  let reading = read(quando, now, kind)
  if (kind === 'timer' && reading.after === null && reading.whens.length) kind = 'alarme'
  if (kind === 'alarme' && reading.after !== null && reading.after <= 6 * HOUR) kind = 'timer'
  if (kind === 'alarme' && reading.missing) reading = read(quando, now, kind)
  return { kind, reading }
}

/** Uma frase escrita na tela de lembretes, que pode pedir mais de um. Ali tudo é lembrete, mesmo sem dizer "me lembra". */
export function readSentence(said: string, now: Date, assistantName: string): { draft: ReminderDraft; whens: When[] }[] {
  const s = { ...AT_REST, quick: true, only: true, assistantName, now } as const
  const steps = [said, `me lembra de ${said}`].map((t) => reminderSteps(t, s)).find((all) => all?.every((step) => step.tool === 'criar_lembrete' && !step.args.oferecer))
  return (steps ?? [{ args: { texto: said } }]).map(({ args }) => {
    const { kind, reading } = settle(str(args, 'quando'), now, kindIn(args) ?? 'lembrete')
    const whens = reading.whens.slice(0, MOST)
    const text = clean(dated(str(args, 'texto'), reading))
    return { draft: { kind, text, at: whens.map((w) => w.at.toISOString()), repeat: whens[0]?.repeat ?? null, guessed: whens[0]?.guessed ?? false, missing: reading.missing }, whens }
  })
}

/** "Reunião às 15h, 10 minutos antes": quando ele avisar, o que a pessoa precisa saber é a hora dela. */
function dated(text: string, r: Reading): string {
  const first = r.whens[0]
  if (!text || !first || !r.lead || r.borrowed || !(r.clock || r.days)) return text
  const at = new Date(first.at.getTime() + r.lead)
  // Em "antes do dia 30, às 9", o 9 é do aviso, e não do prazo.
  const until = /(?<!\p{L})antes d[aeo]/u.test(fold(r.used))
  const when = [first.repeat || !daysBetween(first.at, at) ? '' : `dia ${at.getDate()}`, r.clock && !until ? sayAt(minutesOf(at)) : ''].filter(Boolean).join(' ')
  return when ? `${text}, ${when}` : text
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, LIMITS.reminder)
/** "Às 8, às 12 e às 20" são três. Muito mais que isso é engano de leitura. */
const MOST = 10

const answer = (say: string, result?: string): Plan => ({ title: '', risk: 'leve', run: async () => ({ say, ...(result ? { result } : {}) }) })

/** Pergunta, e guarda o que já sabe para juntar à resposta. */
function ask(c: Context, pending: Pending, say: string): Plan {
  return {
    title: '',
    risk: 'leve',
    run: async () => {
      c.memory.reminder.pending = pending
      return { say, result: `Ainda não foi feito. Pergunte à pessoa: ${say}` }
    },
  }
}

const WHAT_AND_WHEN = 'De quê, e quando? Pode ser "pagar a luz amanhã às 9".'
const QUESTIONS: Record<ReminderKind, string> = {
  lembrete: 'Quando? Pode ser "amanhã às 9" ou "daqui a 20 minutos".',
  alarme: 'Para que horas?',
  timer: 'De quanto tempo?',
}

/** Falta dizer quando, ou só a hora, ou a hora já foi. */
function askWhen(c: Context, kind: ReminderKind, text: string, r: Reading, change: Extract<Pending, { ask: 'quando' }>['change'] = null): Plan {
  const pending = { ask: 'quando' as const, kind, text, used: '', suggest: '', change }
  if (r.missing === 'hora') return ask(c, { ...pending, used: r.used }, 'A que horas?')
  if (r.missing === 'passou') {
    // "Hoje às 10h", dito às 14h: amanhã no mesmo horário é o palpite, e um "sim" aceita.
    const clock = readWhen(r.used.replace(/hoje/i, 'amanhã'), c.reminders.now(), { kind })
    const next = clock.whens[0]
    if (!next) return ask(c, pending, 'Essa hora já passou. Para quando então?')
    return ask(c, { ...pending, suggest: r.used.replace(/hoje/i, 'amanhã') }, `Essa hora já passou. Pode ser ${sayMoment(next.at, c.reminders.now())}?`)
  }
  return ask(c, pending, kind === 'lembrete' && !text && !change ? WHAT_AND_WHEN : QUESTIONS[kind])
}

/** "Hoje às 15h e às 18h", e não "hoje às 15h e hoje às 18h". */
function together(moments: string[]): string {
  const cut = (m: string) => m.search(/\s(?:às|à|ao)\s/)
  return list(moments.map((m, i) => (i && m.slice(0, cut(m)) === (moments[i - 1] as string).slice(0, cut(moments[i - 1] as string)) ? m.slice(cut(m) + 1) : m)))
}

/** Como ele confirma o que marcou: sempre com o dia e a hora que entendeu. */
export function announce(kind: ReminderKind, text: string, whens: When[], after: number | null, now: Date, portable: boolean, warned = false): string {
  const first = whens[0] as When
  const about = text ? `: ${text}` : ''
  if (kind === 'timer') return `Timer de ${sayDuration(after ?? first.at.getTime() - now.getTime())}${about}. Toca ${sayMoment(first.at, now).replace(/^hoje /, '')}.`
  const awake = kind === 'alarme' && !warned && first.at.getTime() - now.getTime() > FAR ? ` O computador precisa ficar ligado${portable ? ', com a tampa aberta' : ''}.` : ''
  if (first.repeat) {
    const how = sayRepeat(first.repeat)
    const next = first.repeat.type === 'intervalo' ? sayMoment(first.at, now) : sayDay(first.at, now)
    const start = kind === 'alarme' ? `Alarme ${how}${about}. O próximo toca ${next}.` : `Anotado: ${how}${text ? `, ${text}` : ''}. O primeiro é ${next}.`
    return `${start}${awake}`
  }
  const moments = together(whens.map((w) => sayMoment(w.at, now)))
  const start = kind === 'alarme' ? `Alarme para ${moments}${about}.` : text ? `Anotado para ${moments}${about}.` : `Te aviso ${moments}.`
  const guess = first.guessed ? ' Escolhi a hora; se preferir outra, é só dizer.' : ''
  return `${start}${guess}${awake}`
}

/** Uma linha da lista, do jeito que ele diria. */
export function describe(r: Reminder, now: Date): string {
  const at = nextRing(r) ?? ringsAt(r)
  const left = at.getTime() - now.getTime()
  if (r.kind === 'timer' && left > 0) return `faltam ${sayDuration(left)}${r.text ? `: ${r.text}` : ''}`.replace(/^faltam (?=1 )/, 'falta ')
  const when = r.repeat ? (r.repeat.type === 'intervalo' ? `${sayRepeat(r.repeat)}, o próximo ${sayMoment(at, now)}` : sayRepeat(r.repeat)) : sayMoment(at, now)
  const waiting = r.rangAt && !r.repeat ? ' (já avisei)' : r.snoozedTo && r.repeat ? `, adiado para ${sayMoment(ringsAt(r), now)}` : ''
  return `${when}${waiting}: ${said(r)}`
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

// Achar de qual ela está falando

const ORDINALS = ['primeir', 'segund', 'terceir', 'quart', 'quint']

/** Ele avisa nesse dia? O que se repete conta por todas as vezes. */
function onDay(r: Reminder, day: Date): boolean {
  if (daysBetween(day, ringsAt(r)) === 0) return true
  if (!r.repeat || atTime(addDays(day, 1), 0) <= ringsAt(r)) return false
  const before = new Date(atTime(day, 0).getTime() - 1)
  return before >= new Date(r.dueAt) && daysBetween(day, nextTime(r.repeat, new Date(r.dueAt), before)) === 0
}

const HALF_DAY = 12 * 60
const OF_HOUR = /(?<!\p{L})(?:[dn]?[oa]s?|de)\s+(?=(?:\d{1,2}|uma|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)(?![\p{L}\d/]))/giu

/** Palavras que não dizem qual é: "comprar o pão" e "comprar pão" são o mesmo assunto. */
const SMALL = /(?<![\p{L}\d])(?:[dn]?[oa]s?|de|n?uma?|em|e|que|pr[ao]s?|para|com|sobre|eu|tenho|ess[ea]s?|aquel[ea]s?|isso|ele|ela|mesmo|ai|la|chamad[oa])(?![\p{L}\d])/gu
const subject = (text: string) => fold(text).replace(SMALL, ' ').replace(/\s+/g, ' ').trim()

/** Como a pessoa disse qual é: pelo dia ou pela hora, e pelo que sobra, o assunto. */
function pointed(which: string, now: Date): { r: Reading; words: string } {
  // "O das 7", "o de sete": falando de qual é, isso é uma hora.
  const r = readWhen(which.replace(OF_HOUR, 'às '), now, { kind: 'lembrete' })
  return { r, words: subject(r.used ? r.rest : which) }
}

/** Os lembretes de que a pessoa falou: "da luz", "das 7", "de amanhã", "o primeiro". `least` é o quanto o assunto precisa combinar. */
export function matching(all: Reminder[], which: string, now: Date, least = 50): Reminder[] {
  const nth = /^(?:o |a )?(?:(primeir|segund|terceir|quart|quint)[oa]|(ultim)[oa])$/.exec(fold(which).trim())
  if (nth) {
    const at = nth[2] ? all.length - 1 : ORDINALS.indexOf(nth[1] as string)
    return all[at] ? [all[at]] : []
  }
  const { r, words } = pointed(which, now)
  let found = all
  const at = r.whens[0]?.at
  if (r.clock && at) {
    // "O das 7" serve para as 7h e para as 19h; se há os dois, é o das 7h.
    const said = r.either ? minutesOf(at) % HALF_DAY : minutesOf(at)
    const exact = found.filter((x) => minutesOf(ringsAt(x)) === said)
    found = exact.length || !r.either ? exact : found.filter((x) => minutesOf(ringsAt(x)) % HALF_DAY === said)
  }
  if (r.day) {
    const day = at ?? now
    found = found.filter((x) => onDay(x, day))
  }
  if (!words) return found
  const scored = found.map((x) => {
    const text = subject(x.text) || fold(x.text)
    return { x, score: Math.max(likeness(words, text), text.includes(words) ? SURE : 0) }
  })
  const best = Math.max(0, ...scored.map((s) => s.score))
  return best < least ? [] : scored.filter((s) => s.score >= best - 8).map((s) => s.x)
}

/** Há algo marcado com esse assunto, ou nesse dia ou hora? Aqui só vale o que combina de verdade. */
export function isMarked(which: string, reminders: Reminders, bySubject = false): boolean {
  const now = reminders.now()
  const { r, words } = pointed(which, now)
  return (!!words || (!bySubject && !!r.used)) && matching(reminders.list(), which, now, SURE).length > 0
}

export const isTiming = (reminders: Reminders) => reminders.upcoming().some((r) => r.kind === 'timer')

/** A resposta a "Qual deles?" aponta mesmo para um deles? */
export function fits(a: Args, reminders: Reminders): boolean {
  const ids = a.ids as string[]
  return a.todos === true || matching(reminders.list().filter((r) => ids.includes(r.id)), str(a, 'qual'), reminders.now()).length > 0
}

const tell = (items: Reminder[], now: Date) => items.map((r) => `- ${capital(describe(r, now))}`).join('\n')

function show(items: Reminder[], a: Args, c: Context): Done {
  const now = c.reminders.now()
  const which = str(a, 'qual')
  const kind = kindIn(a)
  const word = many(kind, 2)
  const pool = kind ? items.filter((r) => r.kind === kind) : items
  const found = a.proximo ? pool.slice(0, 1) : which ? matching(pool, which, now) : pool
  c.memory.reminder.shown = found.map((r) => r.id)
  const day = which ? readWhen(which, now, { kind: 'lembrete' }) : null
  const when = day?.day && day.whens[0] ? sayDay(day.whens[0].at, now) : ''
  if (!found.length) {
    if (when) return { say: a.agenda ? `Nenhum lembrete para ${when}. A sua agenda eu ainda não vejo.` : `Nada marcado para ${when}.` }
    if (which && pool.length) return { say: `Não achei esse. O que está marcado:\n${tell(pool.slice(0, TOLD), now)}` }
    return { say: `Você não tem ${kind ? many(kind, 1) : 'lembrete'} marcado.` }
  }
  const only = found[0] as Reminder
  if (found.length === 1) return { say: `${capital(describe(only, now))}.` }
  const more = found.length - TOLD
  return {
    say: `${when ? `Para ${when}, são` : 'São'} ${found.length} ${kind ? word : 'marcados'}:\n${tell(found.slice(0, TOLD), now)}${more > 0 ? `\n\nE mais ${more}, em Lembretes.` : ''}`,
    result: tell(found, now),
  }
}

/** Junta a parte nova da data com a antiga: "às 10" muda a hora, "na sexta" muda o dia. */
function moved(r: Reminder, reading: Reading, now: Date): When | null {
  const next = reading.whens[0]
  if (!next) return null
  const old = ringsAt(r)
  if (next.repeat) return next
  if (reading.clock && !reading.day) {
    const said = minutesOf(next.at)
    // "Às 10", no lugar de "às 9h", continua sendo de manhã.
    const other = (said + HALF_DAY) % (2 * HALF_DAY)
    const minutes = reading.either && Math.abs(other - minutesOf(old)) < Math.abs(said - minutesOf(old)) ? other : said
    if (r.repeat && r.repeat.type !== 'intervalo') {
      const repeat = { ...r.repeat, times: [minutes] }
      return { at: nextTime(repeat, now, now), repeat, guessed: false }
    }
    const at = atTime(old, minutes)
    return at > now ? { at, repeat: r.repeat, guessed: false } : next
  }
  if (reading.day && !reading.clock) return { at: atTime(next.at, minutesOf(old)), repeat: null, guessed: false }
  return next
}

type Chosen = { found: Reminder[]; plan?: undefined } | { found?: undefined; plan: Plan }

/** Qual deles? Quando não dá para saber, pergunta e guarda o que ia fazer. */
function pick(a: Args, c: Context, act: Act): Chosen {
  const { reminders, memory } = c
  const now = reminders.now()
  const kind = kindIn(a)
  const ids = Array.isArray(a.ids) ? (a.ids as string[]) : null
  const all = reminders.list().filter((r) => (!ids || ids.includes(r.id)) && (!a.mostrados || memory.reminder.shown.includes(r.id)))
  if (a.ultimo) {
    const last = all.filter((r) => memory.reminder.made.includes(r.id))
    return last.length ? { found: last } : { plan: answer('Esse eu não achei mais.') }
  }
  let pool = kind ? all.filter((r) => r.kind === kind) : all
  // "Cancela o lembrete das 7", quando o das 7 é um alarme.
  if (!pool.length && (str(a, 'qual') || kind === 'lembrete')) pool = all
  if (!pool.length) return { plan: answer(`Você não tem ${kind ? many(kind, 1) : 'lembrete'} marcado.`) }
  if (a.todos) return { found: pool }
  if (ids && !str(a, 'qual')) return { found: pool }
  let found = str(a, 'qual') ? matching(pool, str(a, 'qual'), now) : pool
  if (!str(a, 'qual') && found.length > 1) {
    // Sem dizer qual: o que está tocando ou, sem ele, o que acabou de ser marcado.
    const ringing = reminders.calling().filter((r) => found.includes(r))
    const made = found.filter((r) => memory.reminder.made.includes(r.id))
    found = ringing.length ? ringing.slice(0, 1) : made.length ? made : found
  }
  if (found.length === 1) return { found }
  const options = (found.length ? found : pool).slice(0, TOLD)
  if (!found.length && pool.length === 1 && !str(a, 'qual')) return { found: pool }
  const intro = found.length ? 'Qual deles?' : a.escolhendo ? 'Não entendi qual. Diga pelo assunto ou pela hora:' : 'Não achei esse. Seria algum destes?'
  return { plan: ask(c, { ask: 'qual', act, when: str(a, 'quando'), ids: options.map((r) => r.id) }, `${intro}\n${tell(options, now)}`) }
}

const only = (r: Reminder[]) => r[0] as Reminder

async function manage(args: Args, c: Context): Promise<Plan> {
  const { reminders, memory } = c
  const now = reminders.now()
  let a = args
  if (c.said !== undefined && str(a, 'quando')) {
    const { quando, sure } = heard(str(a, 'quando'), c.said, now, 'lembrete')
    a = { ...a, quando: sure ? quando : '' }
  }
  const act = str(a, 'fazer') as Act | 'desistir'
  if (act === 'desistir') return answer('Tudo bem.')
  if (!ACTS.includes(act)) throw new Refusal('Diga se é para ver, cancelar, adiar ou mudar o lembrete.')
  if (act === 'listar') return { title: '', risk: 'leve', run: async () => show(reminders.list(), a, c) }

  if (act === 'feito' && !str(a, 'qual')) {
    // "Para", com três coisas tocando, cala todas; "feito" responde à que está no cartão.
    const kind = kindIn(a)
    const ringing = reminders.calling().filter((r) => !kind || r.kind === kind)
    const loud = ringing.filter((r) => r.kind !== 'lembrete')
    const mine = loud.length ? loud : ringing.slice(0, 1)
    if (mine.length) return finish(mine, c)
  }
  const { found, plan } = pick(a, c, act)
  if (plan) return plan
  const r = only(found)

  if (act === 'feito') return finish(found, c)
  if (act === 'cancelar') {
    const all = found.length > 1
    return {
      ...(all ? {} : { target: said(r) }),
      title: all ? `Cancelar ${found.length} ${many(kindIn(a), found.length)}` : `Cancelar o ${r.kind}`,
      // Um modelo pequeno troca "já resolvi" por "cancela", e um que se repete sumiria para sempre.
      risk: all || (c.said !== undefined && r.repeat) ? 'confirma' : 'livre',
      ask: { question: `Cancelar ${found.length} ${many(kindIn(a), found.length)}?`, details: found.map((x) => capital(describe(x, now))), yes: 'Cancelar todos' },
      run: async () => {
        for (const x of found) reminders.remove(x.id)
        memory.reminder.made = []
        return { say: all ? `Cancelei ${found.length === 2 ? 'os dois' : `os ${found.length}`}.` : `Cancelado: ${said(r)}, ${r.repeat ? sayRepeat(r.repeat) : sayMoment(ringsAt(r), now)}.`, detail: all ? '' : said(r) }
      },
    }
  }

  const quando = str(a, 'quando')
  if (act === 'adiar') {
    const reading = quando ? read(quando, now, 'timer') : null
    const change = { id: r.id, act }
    if (reading?.missing) return askWhen(c, r.kind, r.text, reading, change)
    // Sem dizer quanto, uns minutos servem para o que está tocando, e não para a reunião de amanhã.
    if (!reading && !r.rangAt && r.kind !== 'timer') return askWhen(c, r.kind, r.text, read('', now, r.kind), change)
    // "Adia 10 minutos": do que já tocou, conta de agora; do que ainda vai tocar, da hora marcada.
    const fromNow = r.rangAt !== null || /(?<!\p{L})(?:daqui|dentro)(?!\p{L})/u.test(fold(quando))
    const wait = reading ? reading.after : SNOOZE[r.kind]
    const next = wait === null ? moved(r, reading as Reading, now)?.at : new Date((fromNow ? now : ringsAt(r)).getTime() + wait)
    if (!next || next <= now) return askWhen(c, r.kind, r.text, read('', now, r.kind), change)
    return {
      target: said(r),
      title: `Adiar o ${r.kind}`,
      risk: 'livre',
      ask: { details: [`${capital(said(r))}: ${sayMoment(next, now)}`], yes: 'Adiar' },
      run: async () => {
        reminders.snooze(r.id, next)
        memory.reminder.made = [r.id]
        // Com o assunto, a pessoa vê que foi aquele, e não um novo.
        return { say: `Adiado ${wait !== null && fromNow ? `por ${sayDuration(wait)}` : `para ${sayMoment(next, now)}`}${r.text ? `: ${r.text}` : ''}.`, detail: sayMoment(next, now) }
      },
    }
  }

  return rewrite(found, a, c)
}

/** Muda a hora, o assunto ou os dois. */
function rewrite(found: Reminder[], a: Args, c: Context): Plan {
  const { reminders, memory } = c
  const now = reminders.now()
  const quando = str(a, 'quando')
  const words = clean(str(a, 'texto'))
  // O assunto novo é de um só: o que ficou sem, ou o último que foi marcado.
  const mine = words ? [found.findLast((r) => !r.text) ?? (found.at(-1) as Reminder)] : found
  const r = only(mine)
  const text = words ? corrected(r.text, words) : r.text
  const readFor = (x: Reminder) => read(quando, now, x.kind === 'timer' ? 'timer' : x.kind, ringsAt(x))
  const reading = quando || !words ? readFor(r) : null
  if (mine.length > 1 && reading?.clock) return ask(c, { ask: 'qual', act: 'mudar', when: quando, ids: mine.map((x) => x.id) }, `Qual deles?\n${tell(mine, now)}`)
  const news = mine.map((x) => ({ x, to: reading ? (reading.missing ? null : moved(x, readFor(x), now)) : { at: ringsAt(x), repeat: x.repeat } }))
  if (reading && news.some((n) => !n.to)) return askWhen(c, r.kind, text, reading, { id: r.id, act: 'mudar' })
  const changes = news as { x: Reminder; to: Pick<When, 'at' | 'repeat'> }[]
  const when = ({ at, repeat }: Pick<When, 'at' | 'repeat'>) => (repeat ? sayRepeat(repeat) : sayMoment(at, now))
  const first = (changes[0] as (typeof changes)[number]).to
  const moments = together(changes.map((n) => when(n.to)))
  return {
    target: said(r),
    title: `Mudar o ${r.kind}`,
    risk: 'livre',
    ask: { details: changes.map(({ x, to }) => `${capital(words ? text : said(x))}: ${when(to)}`), yes: 'Mudar' },
    run: async () => {
      for (const { x, to } of changes) reminders.change(x.id, { ...(words ? { text } : {}), ...(reading ? { at: to.at, repeat: to.repeat } : {}) })
      memory.reminder.made = mine.map((x) => x.id)
      const detail = sayMoment(first.at, now)
      if (words) return { say: `Certo: ${text}, ${moments}.`, detail }
      const start = !first.repeat ? '' : first.repeat.type === 'intervalo' ? `, a começar ${detail}` : `, a começar ${sayDay(first.at, now)}`
      const what = mine.length > 1 ? ` os ${mine.length === 2 ? 'dois' : mine.length}` : text ? ` "${text}"` : ''
      return { say: `Mudei${what} para ${first.repeat?.type === 'intervalo' ? 'repetir ' : ''}${moments}${start}.`, detail }
    },
  }
}

/**
 * "Já tomei o remédio" pouco antes da hora é a dose de agora. Muito antes, é a que passou, e a
 * próxima continua valendo: pular um remédio por engano é o pior erro que ele poderia fazer aqui.
 */
function isAhead(r: Reminder, now: Date): boolean {
  if (!r.repeat || r.rangAt) return false
  const near = r.repeat.type === 'intervalo' ? Math.min(2 * HOUR, (r.repeat.minutes * MINUTE) / 2) : 2 * HOUR
  return ringsAt(r).getTime() - now.getTime() > near
}

function finish(found: Reminder[], c: Context): Plan {
  const { reminders } = c
  return {
    title: '',
    risk: 'livre',
    ask: { question: 'Dar por feito?', details: found.map((r) => capital(describe(r, reminders.now()))), yes: 'Feito' },
    run: async () => {
      const now = reminders.now()
      const after = found.map((r) => (isAhead(r, now) ? r : reminders.done(r.id)))
      const next = found.length === 1 && after[0]?.repeat ? after[0] : null
      // Um "ok" pode ser para outra coisa: dizendo o que foi feito, dá para perceber e desfazer.
      const told = found.filter((r) => r.kind === 'lembrete' && r.text).map((r) => r.text)
      return { say: next ? `Certo. O próximo é ${sayMoment(ringsAt(next), now)}.` : told.length ? `Feito: ${list(told)}.` : 'Certo.' }
    },
  }
}

/**
 * Um modelo pequeno troca a hora que a pessoa disse, ou inventa uma. Vale a da fala dela. Se nela não
 * há hora nenhuma, a do modelo só serve de sugestão.
 */
function heard(quando: string, said: string, now: Date, kind: ReminderKind): { quando: string; sure: boolean } {
  const spoken = wordsOf(said)
  const verbatim = !!quando && wordsOf(quando).every((w) => spoken.includes(w))
  const own = readWhen(said.split('\n').at(-1) ?? '', now, { kind })
  // Dois pedidos na mesma frase: cada chamada traz a sua hora.
  if (own.missing || (verbatim && own.whens.length > 1)) return { quando, sure: verbatim }
  return { quando: own.used, sure: true }
}

export const REMINDER_TOOLS = {
  criar_lembrete: {
    description: 'Marca um lembrete, um alarme ou um timer neste computador. Na hora ele avisa sozinho, com som e na tela.',
    parameters: {
      type: 'object',
      properties: {
        texto: field('O que lembrar, em poucas palavras, sem a data. Vazio se a pessoa não disse'),
        quando: field('A data e a hora como a pessoa disse: "amanhã às 9", "daqui a 20 minutos", "toda segunda às 8". Não calcule nem invente'),
        tipo: field('lembrete avisa; alarme é para acordar; timer conta um tempo', { enum: [...REMINDER_KINDS] }),
      },
      required: ['quando'],
    },
    label: (a) => `Marcar o ${kindIn(a) ?? 'lembrete'}`,
    plan: async (a, c) => {
      const { reminders, memory } = c
      const now = reminders.now()
      const asked = kindIn(a) ?? 'lembrete'
      const { quando, sure } = c.said === undefined ? { quando: str(a, 'quando'), sure: true } : heard(str(a, 'quando'), c.said, now, asked)
      const { kind, reading } = settle(sure || asked !== 'timer' ? quando : '', now, asked)
      const about = c.about()
      const points = a.isto === true
      const subject = clean(points ? (about.sessionId ? (about.title ? `voltar à conversa "${about.title}"` : 'voltar a esta conversa') : about.before) : str(a, 'texto'))
      if (a.evento) return ask(c, { ask: 'quando', kind: 'lembrete', text: subject, used: '', suggest: '', change: null }, 'Só sei avisar por data e hora, não quando algo acontece. Quer que eu te lembre em alguma hora?')
      if (a.antes && reading.missing === 'passou') return answer(`${capital(str(a, 'antes'))} já passou.`)
      if (reading.missing) return askWhen(c, kind, subject, reading)
      if (a.oferecer || !sure) {
        const { at, repeat } = reading.whens[0] as When
        const moment = `${repeat ? sayRepeat(repeat) : sayMoment(at, now)}${a.oferecer && reading.lead ? ', uma hora antes' : ''}`
        return ask(c, { ask: 'quando', kind, text: subject, used: reading.days, suggest: quando, change: null }, kind === 'alarme' ? `Quer um alarme para ${moment}?` : `Quer que eu te lembre ${moment}?`)
      }
      const text = clean(dated(subject, reading))
      if (reminders.list().length >= MAX_REMINDERS) throw new Refusal('São lembretes demais marcados. Apague alguns em Lembretes.')
      const { whens, after } = reading
      return {
        title: `Marcar o ${kind}`,
        risk: 'livre',
        ask: { details: whens.slice(0, MOST).map((w) => capital(`${w.repeat ? sayRepeat(w.repeat) : sayMoment(w.at, now)}${text ? `: ${text}` : ''}`)), yes: 'Marcar' },
        run: async () => {
          const made = whens.slice(0, MOST).map((w) => reminders.create({ kind, text, at: w.at, repeat: w.repeat, sessionId: about.sessionId }))
          // "Me lembra disto às 9 e daquilo às 10": os dois acabaram de ser marcados.
          const before = a.junto || a.antes ? memory.reminder.made : []
          const warned = before.some((id) => reminders.get(id)?.kind === 'alarme')
          memory.reminder.made = [...before, ...made.map((m) => m.reminder.id)]
          const first = whens[0] as When
          const lead = a.agenda ? 'Na sua agenda eu ainda não mexo, mas te lembro. ' : ''
          const detail = first.repeat ? sayRepeat(first.repeat) : kind === 'timer' ? `até ${sayClock(minutesOf(first.at))}` : sayMoment(first.at, now)
          if (made.every((m) => m.existed)) return { say: `Esse já estava marcado: ${describe(only(made.map((m) => m.reminder)), now)}.`, detail }
          return { say: `${lead}${announce(kind, text, whens, after, now, c.portable, warned)}`, detail }
        },
      }
    },
  },
  lembretes: {
    description: 'Mostra, cancela, adia, muda ou dá por feitos os lembretes, alarmes e timers já marcados.',
    parameters: {
      type: 'object',
      properties: {
        fazer: field('O que fazer', { enum: [...ACTS] }),
        qual: field('De qual a pessoa falou, pelo assunto, dia ou hora: "da luz", "das 7", "de amanhã". Vazio são todos, ao listar'),
        quando: field('Só para adiar ou mudar: a nova data ou hora, como a pessoa disse'),
      },
      required: ['fazer'],
    },
    label: () => 'Mexer nos lembretes',
    plan: manage,
  },
} as const satisfies Record<string, Tool>
