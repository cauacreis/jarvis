import { addDays, atTime, DAY, daysBetween, HOUR, MINUTE, minutesOf, nextTime } from '../../shared/calendario'
import type { ReminderKind, Repeat } from '../../shared/types'
import { fold } from '../desktop/texto'

// Datas e horas do jeito que se fala: "amanhã às nove e meia", "daqui a 20 minutos", "toda
// segunda às 8". Quem faz a conta é esta regra, porque um modelo pequeno erra o calendário.
// O que não é data nem hora fica em `rest`, e vira o texto do lembrete.

export interface When {
  at: Date
  repeat: Repeat | null
  /** A pessoa não disse a hora: esta fui eu que escolhi. */
  guessed: boolean
}

export interface Reading {
  /** Mais de um quando ela disse mais de um: "hoje às 15h e às 18h". */
  whens: When[]
  /** Por que não deu para marcar. */
  missing: 'quando' | 'hora' | 'passou' | null
  /** O que sobrou da frase sem a data e a hora, como foi dito. */
  rest: string
  /** Os pedaços de data e hora usados, para completar com a resposta de uma pergunta. */
  used: string
  /** Quanto tempo falta, se foi dito assim: "daqui a 20 minutos". */
  after: number | null
  /** Quanto antes do que está marcado: "um dia antes". */
  lead: number
  /** Só o pedaço que diz o dia ou de quanto em quanto tempo: "amanhã", "todo dia". */
  days: string
  /** A data era do assunto, e serviu por falta de outra: "a reunião das 15h". */
  borrowed: boolean
  /** O que foi dito: só o dia, só a hora ou os dois. */
  day: boolean
  clock: boolean
  /** "Às 7" serve para as 7h e para as 19h: a escolha foi minha. */
  either: boolean
}

type Period = 'manha' | 'tarde' | 'noite' | 'madrugada'

interface Clock {
  hour: number
  minute: number
  period: Period | null
  /** "9h" e "09:00" são do relógio de 24 horas; "às 9" pode ser da noite. */
  exact: boolean
  /** Só o pedaço do dia: "de manhã". A hora é uma escolha minha. */
  vague: boolean
  /** "Antes das 18h": um pouco antes. */
  before: boolean
  /** "Meia-noite" de sexta é o fim da sexta; "0h" de sexta é o começo. */
  midnight: boolean
}

type Interval = Extract<Repeat, { type: 'intervalo' }>
type Cycle = { type: 'semana'; days: number[] | null } | { type: 'mes'; day: number | null } | { type: 'ano'; month: number; day: number } | Interval

/** O dia, sabendo a hora: "dia 24" às 9h, dito às 14h do dia 24, já é o do mês que vem. */
type Day = (now: Date, minutes: number | null) => Date | null

interface Part {
  from: number
  to: number
  /** Vem com "de", "do" ou "da": pode ser do texto, como em "a reunião das 15h". */
  of: boolean
  day?: Day
  clock?: Clock
  /** Conta de agora, em milissegundos. */
  after?: number
  cycle?: Cycle
  /** "10 minutos antes". */
  lead?: number
  /** Só vale dito assim, com "no": "presente de Natal" não marca nada. */
  shy?: boolean
  /** Um dia da semana: ao lado de uma data, "sexta, dia 26", quem vale é a data. */
  weekday?: boolean
}

// Números

const UNITS: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9 }
const TEENS: Record<string, number> = { dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19 }
const TENS: Record<string, number> = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, noventa: 90 }
const any = (o: object) => Object.keys(o).join('|')
const SPELLED = `(?:(?:${any(TENS)})(?: e (?:${any(UNITS)}))?|${any(TEENS)}|${any(UNITS)})(?![\\p{L}\\d])`
const N = `(?:\\d{1,3}(?![\\p{L}\\d])|${SPELLED})`
/** Antes da unidade, o número vem colado: "10min", "1h". */
const COUNT = `(?:\\d{1,3}|${SPELLED})`

function num(text: string | undefined): number {
  if (!text) return Number.NaN
  if (/^\d+$/.test(text)) return Number(text)
  const [ten = '', unit] = text.split(' e ')
  return (TENS[ten] ?? TEENS[ten] ?? UNITS[ten] ?? Number.NaN) + (unit ? (UNITS[unit] ?? 0) : 0)
}

// Pedaços da frase, já sem acento

const WEEKDAY = '(?:segunda|terca|quarta|quinta|sexta)(?:s)?(?:[- ]feiras?)?|sabados?|domingos?'
const DAYS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado']
const weekday = (text: string) => DAYS.findIndex((d) => text.startsWith(d))
/** "Segunda" também é ordem: "a segunda parte", "pela segunda vez". */
const NOT_ORDINAL = '(?! (?:vez|vezes|parte|opcao|pagina|via|etapa|fase|parcela|aula|dose|chance|tentativa|metade|pessoa|versao|temporada|mao|serie|edicao|rodada|linha|coluna|turma|rua|prova|semana|quinzena)\\b)'
const MONTH_NAMES = ['jan(?:eiro)?', 'fev(?:ereiro)?', 'mar(?:co)?', 'abr(?:il)?', 'maio?', 'jun(?:ho)?', 'jul(?:ho)?', 'ago(?:sto)?', 'set(?:embro)?', 'out(?:ubro)?', 'nov(?:embro)?', 'dez(?:embro)?']
const MONTH = `(?:${MONTH_NAMES.join('|')})(?!\\p{L})`
const month = (text: string) => MONTH_NAMES.findIndex((m) => new RegExp(`^${m}$`).test(text))
const NTH = `(?:${N}|primeiro|1[oº°])`
const nth = (text: string) => (/^(?:primeiro|1[oº°])$/.test(text) ? 1 : num(text))

/** "Às 7 e um timer de 10 minutos": ninguém diz "sete e um" para 7h01. */
const NOT_ONE = '(?!(?:uma?|dois|duas|tres|quatro)(?!\\p{L})(?! ?(?:min|seg)))'
const MIN = 'min(?:ut(?:o|inho)s?)?\\b'
const HRS = 'h(?:ora|orinha|r)?s?\\b'
const DURATION =
  `(?:(?:uns|umas) )?(?:(?<half>meia hora|meia horinha)|(?<hh>\\d{1,2})h(?<hm>\\d{2})(?: ?${MIN})?|(?<h>${COUNT}) ?${HRS}(?: e (?:(?<hhalf>meia)|${NOT_ONE}(?<hmin>${COUNT})(?: ?${MIN})?)|,? (?<hrest>${COUNT}) ?${MIN})?|(?<m>${COUNT}) ?${MIN}(?: e (?:(?<mhalf>meio)|${NOT_ONE}(?<msec>${COUNT})(?: ?segundos?)?))?|(?<s>${COUNT}) ?s(?:eg(?:undos?)?)?\\b)`

type Groups = Record<string, string | undefined>
function duration(g: Groups): number {
  if (g.half) return HOUR / 2
  if (g.hh) return num(g.hh) * HOUR + num(g.hm) * MINUTE
  const minutes = g.hmin ?? g.hrest
  if (g.h) return num(g.h) * HOUR + (g.hhalf ? HOUR / 2 : minutes ? num(minutes) * MINUTE : 0)
  if (g.m) return num(g.m) * MINUTE + (g.mhalf ? MINUTE / 2 : g.msec ? num(g.msec) * 1000 : 0)
  return num(g.s) * 1000
}
const LONG = '(?:dias?|semanas?|mes(?:es)?|anos?)\\b'
/** Dias, semanas, meses e anos andam no calendário, e não em horas. */
function later(count: number, unit: string, from: Date): Date {
  if (unit.startsWith('dia')) return addDays(from, count)
  if (unit.startsWith('semana')) return addDays(from, count * 7)
  const months = unit.startsWith('ano') ? count * 12 : count
  const target = new Date(from.getFullYear(), from.getMonth() + months + 1, 0)
  return new Date(target.getFullYear(), target.getMonth(), Math.min(from.getDate(), target.getDate()), from.getHours(), from.getMinutes())
}

const PERIODS: Record<string, { minutes: number; period: Period }> = {
  cedo: { minutes: 8 * 60, period: 'manha' },
  manha: { minutes: 9 * 60, period: 'manha' },
  almoco: { minutes: 12 * 60, period: 'tarde' },
  depois: { minutes: 14 * 60, period: 'tarde' },
  tarde: { minutes: 15 * 60, period: 'tarde' },
  fim: { minutes: 18 * 60, period: 'tarde' },
  noite: { minutes: 20 * 60, period: 'noite' },
  dormir: { minutes: 22 * 60, period: 'noite' },
  madrugada: { minutes: 5 * 60, period: 'madrugada' },
}
function vague(word: string): Clock {
  const { minutes, period } = PERIODS[word] as { minutes: number; period: Period }
  return { hour: minutes / 60, minute: 0, period, exact: true, vague: true, before: false, midnight: false }
}

const today: Day = (now) => atTime(now, 0)
const inDays = (days: number): Day => (now) => addDays(atTime(now, 0), days)
/** Quem fala "sexta" numa sexta quer dizer a próxima: a de hoje se chama "hoje". */
const nextWeekday =
  (day: number): Day =>
  (now) =>
    addDays(atTime(now, 0), (day - now.getDay() + 7) % 7 || 7)
const passed = (day: Date, now: Date, minutes: number | null) => {
  const days = daysBetween(now, day)
  return days < 0 || (days === 0 && minutes !== null && minutes <= minutesOf(now))
}
/** O próximo mês que tenha esse dia. */
const dayOfMonth =
  (day: number, skip = 0): Day =>
  (now, minutes) => {
    for (let i = skip; i < skip + 13; i++) {
      const date = new Date(now.getFullYear(), now.getMonth() + i, day)
      if (date.getDate() === day && (skip || !passed(date, now, minutes))) return date
    }
    return null
  }
const dateOf =
  (day: number, monthIndex: number, year?: number): Day =>
  (now, minutes) => {
    for (const y of year ? [year] : [0, 1, 2, 3, 4].map((i) => now.getFullYear() + i)) {
      const date = new Date(y, monthIndex, day)
      if (date.getDate() === day && (year || !passed(date, now, minutes))) return date
    }
    return null
  }
const fullYear = (text: string | undefined) => (text ? (text.length <= 2 ? 2000 : 0) + Number(text) : undefined)

/** O que aproxima a data do pedido, e some com ela: "pra amanhã", "até sexta", "no dia 5". */
const TO = '(?:(?:pr[ao]s?|para(?: [ao]s?)?|ate(?: [ao]s?)?|em|n[ao]s?|a partir d[eao]s?|comecando(?: em| n[ao]| d[eao])?) )?'
const OF = '(?<of>d[eao]s? )?'

interface Matcher {
  re: RegExp
  make(g: Groups, m: { text: string; start: number; next: string; kind: ReminderKind }): Omit<Part, 'from' | 'to' | 'of'> | null
}
const rule = (source: string, make: Matcher['make']): Matcher => ({ re: new RegExp(source, 'uy'), make })

const REPEATS: Matcher[] = [
  rule(`(?:tod[oa]s? (?:os )?)?dia sim,? dia nao`, () => ({ cycle: { type: 'intervalo', minutes: 2 * 24 * 60 } })),
  // "Todo dia 5", "todo dia 5 de março", "todo mês no dia 5", "dia 5 de todo mês"
  rule(`${TO}todo (?:o )?dia (?<d>${NTH})(?: de (?<mo>${MONTH}))?`, (g) => {
    const day = nth(g.d as string)
    if (!(day >= 1 && day <= 31)) return null
    return { cycle: g.mo ? { type: 'ano', month: month(g.mo), day } : { type: 'mes', day } }
  }),
  rule(`(?:todo (?:o )?|cada |tod[oa]s os )mes(?:es)?(?:,? (?:no |todo )?dia (?<d>${NTH}))?|mensalmente|(?:no |todo )?dia (?<d2>${NTH}) de (?:todo|cada) (?:o )?mes`, (g) => {
    const said = g.d ?? g.d2
    const day = said ? nth(said) : null
    return day === null || (day >= 1 && day <= 31) ? { cycle: { type: 'mes', day } } : null
  }),
  rule(`(?:todo|cada) (?:(?<e>fim|final|ultimo dia)|comeco|inicio|primeiro dia) d[eo] mes`, (g) => ({ cycle: { type: 'mes', day: g.e ? 31 : 1 } })),
  rule(`(?:todo (?:o )?|cada |todos os )anos?,? (?:(?:no|em) )?(?:dia )?(?<d>${NTH})(?: de |/)(?<mo>${MONTH}|\\d{1,2})`, (g) => {
    const mo = /^\d/.test(g.mo as string) ? Number(g.mo) - 1 : month(g.mo as string)
    return mo >= 0 && mo <= 11 ? { cycle: { type: 'ano', month: mo, day: nth(g.d as string) } } : null
  }),
  rule(`(?:(?:em |n?os |tod[oa]s? (?:os )?)?dias? (?:uteis|util|de semana)|durante a semana)`, () => ({ cycle: { type: 'semana', days: [1, 2, 3, 4, 5] } })),
  rule(`(?:tod[oa]s? (?:os |o )?(?:fins|finais|fim|final) de semana|n?os (?:fins|finais) de semana)`, () => ({ cycle: { type: 'semana', days: [0, 6] } })),
  rule(`(?:tod[oa]s? (?:o |os |santo )?dias?|diariamente|cada dia|sempre)(?!\\p{L})(?! que\\b)`, () => ({ cycle: { type: 'semana', days: [0, 1, 2, 3, 4, 5, 6] } })),
  rule(`tod[oa]s? (?:as )?(?<p>manha|tarde|noite|madrugada)s?(?!\\p{L})`, (g) => ({ cycle: { type: 'semana', days: [0, 1, 2, 3, 4, 5, 6] }, clock: vague(g.p as string) })),
  rule(`(?:tod[oa]s? (?:as )?semanas?|semanalmente|uma vez por semana)(?!\\p{L})`, () => ({ cycle: { type: 'semana', days: null } })),
  rule(`(?:de )?(?:tod[oa]s? (?:as )?)?(?<a>${WEEKDAY}) a (?<b>${WEEKDAY})(?!\\p{L})`, (g) => {
    const [from, to] = [weekday(g.a as string), weekday(g.b as string)]
    const days: number[] = []
    for (let d = from; ; d = (d + 1) % 7) {
      days.push(d)
      if (d === to) break
    }
    return { cycle: { type: 'semana', days } }
  }),
  // "Toda segunda e quarta", "às terças e quintas"
  rule(`(?:tod[oa]s? (?:(?:as|os) )?(?<one>${WEEKDAY})|(?:n?as|aos|nos|n?a) (?<many>(?:segunda|terca|quarta|quinta|sexta)s(?:[- ]feiras?)?|sabados|domingos))(?<more>(?:(?:,| e|, e) (?:tod[oa]s? )?(?:n?[ao]s? |aos )?(?:${WEEKDAY})(?!\\p{L}))*)${NOT_ORDINAL}(?!\\p{L})`, (g) => {
    const said = [(g.one ?? g.many) as string, ...(g.more ?? '').split(/,| e /)].map((d) => weekday(d.trim().replace(/^(?:tod[oa]s? )?(?:n?[ao]s? |aos )?/, '')))
    return { cycle: { type: 'semana', days: [...new Set(said.filter((d) => d >= 0))] } }
  }),
  rule(`(?:de |a cada |cada )?(?:hora em hora|a cada hora|cada hora|toda hora|todas as horas)`, () => ({ cycle: { type: 'intervalo', minutes: 60 } })),
  rule(`(?:a cada|cada|de) (?<n>${COUNT}|meia)(?: em (?:${COUNT}|meia))? ?(?<u>${MIN}|${HRS}|dias?\\b|semanas?\\b)`, (g, m) => {
    // "De 10 minutos" sozinho é uma duração; "de 10 em 10" é que se repete.
    if (m.text.startsWith('de ') && !/ em /.test(m.text)) return null
    const unit = g.u as string
    const each = unit.startsWith('m') ? 1 : unit.startsWith('h') ? 60 : unit.startsWith('d') ? 24 * 60 : 7 * 24 * 60
    const minutes = Math.round((g.n === 'meia' ? 0.5 : num(g.n)) * each)
    return minutes > 0 ? { cycle: { type: 'intervalo', minutes } } : null
  }),
]

const RELATIVES: Matcher[] = [
  rule(`(?:(?:uns|umas) )?(?<n>${N}) (?<u>${LONG}) antes(?!\\p{L})`, (g) => ({ lead: num(g.n) * ((g.u as string).startsWith('s') ? 7 : 1) * DAY })),
  rule(`${DURATION} antes(?!\\p{L})`, (g) => ({ lead: duration(g) })),
  rule(`${TO}(?:daqui (?:a |ha |em )?|em |dentro de |depois de |apos )(?:(?:uns|umas) )?(?<n>${N}) (?<u>${LONG})`, (g) => {
    const [count, unit] = [num(g.n), g.u as string]
    return { day: (now) => later(count, unit, atTime(now, 0)) }
  }),
  rule(`${TO}(?:daqui (?:a |ha |em )?|em |dentro de |depois de |apos )(?:mais )?${DURATION}`, (g) => ({ after: duration(g) })),
  // "Antes do dia 30", "antes de sexta": até a véspera.
  rule(`antes d[aeo]s? (?=dia \\d|(?:${WEEKDAY})(?!\\p{L})|proxim|amanha|depois de amanha|fim de semana|natal|ano novo|\\d{1,2}/|${N} de (?:${MONTH}))`, () => ({ lead: DAY })),
  rule(`${TO}daqui (?:a )?(?:pouco|pouquinho|um pouco|um pouquinho)(?!\\p{L})`, () => ({ after: 10 * MINUTE })),
]

const DATES: Matcher[] = [
  rule(`${TO}${OF}(?:hoje|hj)(?!\\p{L})`, () => ({ day: today })),
  rule(`(?:n?ess[ae]|n?est[ae]) (?<p>noite|tarde|manha|madrugada)(?!\\p{L})`, (g) => ({ day: today, clock: vague(g.p as string) })),
  rule(`${TO}${OF}depois de amanha(?!\\p{L})`, () => ({ day: inDays(2) })),
  rule(`${TO}${OF}amanha(?!\\p{L})`, () => ({ day: inDays(1) })),
  rule(`(?:${TO}|(?:n?ess[ea]|n?est[ea]) |(?:n?[ao] )?proxim[ao] )${OF}(?:proxim[ao] )?(?<d>${WEEKDAY})${NOT_ORDINAL}(?<n> (?:que vem|proxim[ao]|agora))?(?<w> da (?:semana que vem|proxima semana|outra semana))?(?!\\p{L})`, (g, m) => {
    const day = weekday(g.d as string)
    // "Segunda da semana que vem", dito numa quarta, é a próxima; dito numa segunda, também.
    if (g.w) return { day: (now) => addDays(atTime(now, 0), 7 - ((now.getDay() + 6) % 7) + ((day + 6) % 7)) }
    // Quem diz "sexta que vem" numa quinta não está falando de amanhã.
    const skips = /que vem|pr[oó]xim/i.test(m.text)
    return { day: (now) => addDays(nextWeekday(day)(now, null) as Date, skips && (day - now.getDay() + 7) % 7 === 1 ? 7 : 0), weekday: true }
  }),
  rule(`${TO}${OF}dia (?<d>${NTH}) d[eo] (?:mes que vem|proximo mes|outro mes)(?!\\p{L})`, (g) => ({ day: dayOfMonth(nth(g.d as string), 1) })),
  rule(`${TO}${OF}(?:dia )?(?<d>${NTH}) de (?<mo>${MONTH})(?:(?: de| do ano de)? (?<y>20\\d\\d))?`, (g) => ({ day: dateOf(nth(g.d as string), month(g.mo as string), fullYear(g.y)) })),
  rule(`${TO}${OF}(?<dia>dia )?(?<d>\\d{1,2})/(?<mo>\\d{1,2})(?:/(?<y>\\d{4}|\\d{2}))?(?![\\p{L}\\d/])`, (g, m) => {
    // "1/2 xícara" não é 1º de fevereiro.
    if (!g.dia && !g.y && !/\d\d/.test(m.text) && !/^(?:em|no|ate|pr|para)/.test(m.text)) return null
    const mo = Number(g.mo) - 1
    return mo >= 0 && mo <= 11 ? { day: dateOf(Number(g.d), mo, fullYear(g.y)) } : null
  }),
  rule(`${TO}${OF}dia (?<d>${NTH})(?! (?:minutos?|horas?)\\b)`, (g) => {
    const day = nth(g.d as string)
    return day >= 1 && day <= 31 ? { day: dayOfMonth(day) } : null
  }),
  rule(`(?:${TO}|n?a )${OF}(?:semana que vem|proxima semana)(?!\\p{L})`, () => ({ day: (now) => addDays(atTime(now, 0), 7 - ((now.getDay() + 6) % 7)) })),
  rule(`${TO}${OF}(?:fim|final|ultimo dia) d[eo] mes(?!\\p{L})`, () => ({ day: (now) => new Date(now.getFullYear(), now.getMonth() + 1, 0) })),
  rule(`${TO}${OF}(?:mes que vem|proximo mes)(?!\\p{L})`, () => ({ day: (now) => new Date(now.getFullYear(), now.getMonth() + 1, 1) })),
  rule(`${TO}${OF}(?:ano que vem|proximo ano)(?!\\p{L})`, () => ({ day: (now) => new Date(now.getFullYear() + 1, 0, 1) })),
  rule(`(?:${TO}|n?ess?te |nesse |esse )${OF}(?:fim|final) de semana(?! que passou)(?: que vem)?(?!\\p{L})`, () => ({ day: nextWeekday(6) })),
  rule(`(?:na |ate a |pra |para a )?(?<of>d[ae] )?vespera d[eo] (?<h>natal|ano novo)(?!\\p{L})`, (g) => ({ day: g.h === 'natal' ? dateOf(24, 11) : dateOf(31, 11), shy: true })),
  rule(`(?:no |ate o |pro |para o )?(?<of>d[eo] )?(?<h>natal|ano novo)(?!\\p{L})`, (g, m) => (/^(?:no|ate|pr|para)/.test(m.text) ? { day: g.h === 'natal' ? dateOf(25, 11) : dateOf(1, 0) } : null)),
]

const PERIOD_AFTER = '(?: (?:d[ae]|pela) (?<per>manha|tarde|noite|madrugada)(?!\\p{L}))?'
const AT = '(?<at>quando (?:der(?:em)?|for(?:em)?|bater(?:em)?|chegar(?:em)?)(?: as?)?|(?:la )?pelas|(?:la )?por volta d[aeo]s?|a partir d[aeo]s?|comecando (?:as?|ao|d[aeo]s?)|antes d[aeo]s?|ate (?:as?|ao?)|(?:para|pra) (?:as?|o)|pr[ao]s?|para|as?|ao|umas?|la d[aeo]s?|d[aeo]s?|tipo|(?:horario|hora) d[aeo]s?)'
/** Depois de "as 3", sem crase escrita: se vier uma coisa, são três coisas, e não três horas. */
const CLOCK_ENDS = /^(?:$|[,.;:!?)]|\s+(?:d[eao]s?|que|pr[ao]s?|para|e|me|em|n[ao]s?|hoje|hj|amanha|depois|tod[oa]s?|cada|sempre|por|eu|voce|nao|dia|ate|se|mas|sem|com|pfv?|obrigad[oa]|valeu|ta|ok|segunda|terca|quarta|quinta|sexta|sabado|domingo)(?!\p{L}))/u

function clockOf(hour: number, minute: number, g: Groups, exact: boolean): Omit<Part, 'from' | 'to' | 'of'> | null {
  const midnight = hour === 24
  if (midnight) hour = 0
  if (!(hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59)) return null
  return { clock: { hour, minute, period: (g.per as Period | undefined) ?? null, exact, vague: false, before: (g.at ?? '').startsWith('antes'), midnight } }
}

const CLOCKS: Matcher[] = [
  rule(`(?:${AT} )?(?<w>meio[- ]dia|meia[- ]noite)(?: e (?<m>meia|${N}))?(?!\\p{L})`, (g) => clockOf(g.w?.endsWith('noite') ? 24 : 12, g.m ? (g.m === 'meia' ? 30 : num(g.m)) : 0, g, true)),
  // "Quinze para as dez"
  rule(`(?:${AT} )?(?<m>${N}|um quarto)(?: ?${MIN})? (?:(?:para|pra) (?:as?|o)|pr[ao]s?) (?<h>${N}|meio[- ]dia|meia[- ]noite)(?: ?${HRS})?${PERIOD_AFTER}`, (g, m) => {
    const minutes = g.m === 'um quarto' ? 15 : num(g.m)
    if (![5, 10, 15, 20, 25].includes(minutes) || !CLOCK_ENDS.test(m.next)) return null
    const said = g.h as string
    const hour = said.startsWith('meio') ? 12 : said.startsWith('meia') ? 24 : num(g.h)
    return hour >= 1 && hour <= 24 ? clockOf(hour - 1, 60 - minutes, g, hour > 12) : null
  }),
  rule(`(?:${AT} )?(?<h>\\d{1,2})(?::|h)(?<m>\\d{2})(?:h(?:oras?|s)?| ?min(?:utos?)?)?(?: em ponto)?${PERIOD_AFTER}(?![\\p{L}\\d])`, (g) => clockOf(num(g.h), num(g.m), g, true)),
  rule(`(?:${AT} )?(?<h>${COUNT})(?<u> ?h(?:oras?|rs?|s)?(?![\\p{L}\\d]))?(?: e (?:(?<half>meia)(?! ${HRS})|(?<quarter>quarto|um quarto)|${NOT_ONE}(?<m>${N})(?: ?${MIN})?))?(?<sharp> em ponto)?${PERIOD_AFTER}(?![\\p{L}\\d])`, (g, m) => {
    const hour = num(g.h)
    const minute = g.half ? 30 : g.quarter ? 15 : g.m ? num(g.m) : 0
    const at = g.at ?? ''
    const known = !!g.u || !!g.per || !!g.sharp
    // "Me acorda 6 e meia", "me acorda umas 7 horas": num alarme, o número solto é a hora.
    const alone = m.kind === 'alarme' && /^(?:umas?|tipo)?$/.test(at) && CLOCK_ENDS.test(m.next)
    // Sem "horas" nem "da tarde", é o "às" que diz que é hora.
    if (!known && !alone) {
      if (!at || /^(?:umas?|tipo|para|ao|d[eao]s?|pr[ao]|pra o|para o|pra a|para a)$/.test(at)) return null
      if (at === 'a' && !m.text.toLowerCase().startsWith('à')) return null
      if (!/^às/i.test(m.text) && !CLOCK_ENDS.test(m.next)) return null
    }
    // "Umas 3 horas" e "3 horas" soltas são quanto dura.
    if (!alone && g.u && !g.per && !g.sharp && (!at || /^umas?$/.test(at)) && !/\dh/.test(m.text)) return null
    // "Vinte e cinco" não é uma hora: são 20h05.
    if (hour > 24 && / e /.test(g.h as string)) {
      const [ten = '', unit = ''] = (g.h as string).split(' e ')
      return clockOf(num(ten), num(unit), g, true)
    }
    return clockOf(hour, minute, g, !!g.u || hour > 12 || hour === 0 || /^0\d/.test(g.h as string))
  }),
  rule(`(?:n[ao] |ao |la |bem |logo |de |pel[ao] )*(?:(?<fim>fim|final) d[aeo] (?:tarde|dia|expediente)|(?<cedo>cedo|cedinho)|(?<depois>depois do almoco)|(?<almoco>(?:hora do )?almoco)|(?<dormir>(?:antes|hora) de dormir))(?!\\p{L})`, (g, m) => {
    // "Fazer o almoço" é uma coisa; "no almoço" é uma hora.
    if (g.almoco && !/^(?:n|ao)/.test(m.text)) return null
    return { clock: vague((['fim', 'cedo', 'depois', 'almoco', 'dormir'] as const).find((k) => g[k]) as string) }
  }),
  rule(`(?<at>de |pela |a |durante a |na parte da |no periodo da |logo de |bem de |ainda de )(?<p>manha|tarde|noite|madrugada)(?:zinha)?(?!\\p{L})`, (g, m) => {
    // "Aproveitar a tarde" não marca hora; "à tarde" marca, e "amanhã a tarde" também.
    if (g.at === 'a ' && !m.text.toLowerCase().startsWith('à') && m.start === 0) return null
    return { clock: vague(g.p as string) }
  }),
]

const MATCHERS = [...REPEATS, ...RELATIVES, ...DATES, ...CLOCKS]

/** "De 10 minutos", "10 minutos": num timer, a duração vem solta. */
const LENGTH = rule(`(?:(?:de|em|para|pra|por|daqui a|com|mais) )?(?:mais )?${DURATION}`, (g, m) =>
  // "Um timer pra 15h" toca às 15h, e não daqui a quinze horas.
  /^(?:para|pra) \d+h/i.test(m.text) && num(g.h ?? g.hh) > 4 ? null : { after: duration(g) },
)

const startsWord = (text: string, i: number) => i === 0 || !/[\p{L}\d]/u.test(text[i - 1] as string)

function scan(text: string, kind: ReminderKind): Part[] {
  const plain = fold(text)
  const parts: Part[] = []
  const matchers = kind === 'timer' ? [LENGTH, ...MATCHERS] : MATCHERS
  for (let i = 0; i < plain.length; i++) {
    if (!/[\p{L}\d]/u.test(plain[i] as string) || !startsWord(plain, i)) continue
    const last = parts.at(-1)
    // Encostado noutro pedaço: "amanhã a tarde".
    const start = last && /^[\s,]*$/.test(plain.slice(last.to, i)) ? 1 : 0
    for (const { re, make } of matchers) {
      re.lastIndex = i
      const m = re.exec(plain)
      if (!m?.[0]) continue
      const to = i + m[0].length
      const made = make((m.groups ?? {}) as Groups, { text: text.slice(i, to), start, next: plain.slice(to), kind })
      if (!made) continue
      parts.push({ ...made, from: i, to, of: !!m.groups?.of || /^(?:d[eao]s?|(?:horario|hora) d[eao]s?)$/.test(m.groups?.at ?? '') })
      i = to - 1
      break
    }
  }
  return parts
}

/** Pedaços encostados formam um momento só: "sexta", "às 10". */
function spansOf(parts: Part[], plain: string): Part[][] {
  const spans: Part[][] = []
  for (const part of parts) {
    const last = spans.at(-1)
    const before = last?.at(-1)
    const between = before ? plain.slice(before.to, part.from) : ''
    if (last && before && /^(?:[\s,]|\be\b)*$/.test(between)) {
      if (before.day && part.day && !/e/.test(between)) {
        if (before.weekday) before.day = undefined
        else if (part.weekday) part.day = undefined
      }
      last.push(part)
    } else spans.push([part])
  }
  return spans
}

interface Moment {
  days: Day[]
  clocks: Clock[]
  after: number | null
  cycle: Cycle | null
  lead: number
}

const has = (m: Moment) => ({ day: m.days.length > 0, clock: m.clocks.length > 0, after: m.after !== null, cycle: m.cycle !== null, lead: m.lead > 0 })

/** Junta um momento a outro, se eles se completam. "Amanhã" e "às 9" sim; "amanhã" e "segunda", não. */
function join(moment: Moment, span: Part[]): boolean {
  const next: Moment = { days: [], clocks: [], after: null, cycle: null, lead: 0 }
  for (const part of span) {
    if (part.day) next.days.push(part.day)
    if (part.clock) {
      // "Amanhã de manhã às 10": a hora dita vale mais, e o pedaço do dia a explica.
      const said = next.clocks.at(-1)
      if (said?.vague && !part.clock.vague) next.clocks[next.clocks.length - 1] = { ...part.clock, period: part.clock.period ?? said.period }
      else if (said && part.clock.vague) said.period ??= part.clock.period
      else next.clocks.push(part.clock)
    }
    if (part.after !== undefined) {
      if (next.after !== null) return false
      next.after = part.after
    }
    if (part.cycle) {
      if (next.cycle) return false
      next.cycle = part.cycle
    }
    if (part.lead) next.lead = part.lead
  }
  const [a, b] = [has(moment), has(next)]
  const clash = (a.day && b.day) || (a.clock && b.clock) || (a.after && (b.after || b.day || b.clock)) || (b.after && (a.day || a.clock)) || (a.cycle && b.cycle) || (a.lead && b.lead)
  if (clash) return false
  moment.days.push(...next.days)
  moment.clocks.push(...next.clocks)
  moment.after ??= next.after
  moment.cycle ??= next.cycle
  moment.lead ||= next.lead
  return true
}

// A hora certa

/** Quem diz "às 3" para um lembrete quer dizer 15h. Para acordar, 3h é possível. */
function usual(clock: Clock, kind: ReminderKind): number {
  const { hour, minute, period } = clock
  if (period === 'tarde' || period === 'noite') {
    if (hour === 12 && period === 'noite') return minute
    return (hour < 12 && !(period === 'noite' && hour < 5) ? hour + 12 : hour) * 60 + minute
  }
  if (period === 'madrugada' && hour === 12) return minute
  if (period === null && kind !== 'alarme' && hour >= 1 && hour <= 5) return (hour + 12) * 60 + minute
  return hour * 60 + minute
}

/** "Às 5" dito às 14h é às 17h; dito às 20h, é amanhã. Devolve nulo se hoje já não dá. */
function todayAt(clock: Clock, now: Date, kind: ReminderKind): number | null {
  const passedNow = minutesOf(now)
  const said = clock.hour * 60 + clock.minute
  if (clock.period || (clock.exact && !(kind !== 'alarme' && clock.hour >= 1 && clock.hour <= 5))) {
    const at = usual(clock, kind)
    return at > passedNow ? at : null
  }
  const late = clock.hour < 12 ? said + 12 * 60 : null
  if (kind === 'alarme') {
    if (said > passedNow) return said
    // Um cochilo: "me acorda às 4", dito às 13h30. "Às 6", no meio da tarde, já é mais a manhã de amanhã.
    const nap = (clock.hour <= 4 ? 5 : clock.hour === 5 ? 3 : 2) * 60
    return late !== null && late > passedNow && late - passedNow <= nap ? late : null
  }
  // De madrugada, só para quem está acordado nela.
  if (said > passedNow && (clock.hour >= 6 || now.getHours() < 5)) return said
  return late !== null && late > passedNow ? late : null
}

const DEFAULT_TIME = 9 * 60
const DAY_MINUTES = 24 * 60

/** "Toda segunda às 9, 10 minutos antes": o que se repete é o aviso, às 8h50. */
function earlier(repeat: Repeat, lead: number): Repeat | null {
  if (!lead || repeat.type === 'intervalo') return repeat
  const minutes = Math.round(lead / MINUTE)
  const times = repeat.times.map((t) => t - (minutes % DAY_MINUTES))
  const crosses = times.filter((t) => t < 0).length
  if (crosses && crosses < times.length) return null
  const back = Math.floor(minutes / DAY_MINUTES) + (crosses ? 1 : 0)
  const at = { times: times.map((t) => (t + DAY_MINUTES) % DAY_MINUTES) }
  if (!back) return { ...repeat, ...at }
  if (repeat.type === 'semana') return { ...repeat, days: repeat.days.map((d) => (d - (back % 7) + 7) % 7).toSorted(), ...at }
  // Dia 30, 31: cada mês acaba num dia, e a véspera muda junto.
  if (repeat.type === 'mes') return repeat.day <= 28 && repeat.day > back ? { ...repeat, day: repeat.day - back, ...at } : null
  const eve = new Date(2027, repeat.month, repeat.day - back)
  return { ...repeat, month: eve.getMonth(), day: eve.getDate(), ...at }
}

/** "Me acorda às 6, às 6 e 10 e às 6 e 20": se o primeiro é um cochilo até as 18h, os outros são do mesmo turno. */
function sameTurn({ days, clocks }: Moment, now: Date, kind: ReminderKind): Clock[] {
  const open = (c: Clock) => !c.period && !c.exact && !c.vague && c.hour < 12
  const first = clocks.find(open)
  if (kind !== 'alarme' || days.length || clocks.length < 2 || !first) return clocks
  const period = (todayAt(first, now, kind) ?? 0) >= 12 * 60 ? ('tarde' as const) : ('manha' as const)
  return clocks.map((c) => (open(c) ? { ...c, period } : c))
}

function resolve(moment: Moment, now: Date, kind: ReminderKind, base: Date | null): Pick<Reading, 'whens' | 'missing'> {
  const { days, after, cycle, lead } = moment
  // "Às 8, às 16 e à meia-noite": quem diz 16 está usando as 24 horas, e o 8 é da manhã.
  const by24 = moment.clocks.length > 1 && moment.clocks.some((c) => !c.vague && c.hour > 12)
  const clocks = by24 ? moment.clocks.map((c) => (c.period || c.hour >= 12 ? c : { ...c, period: c.hour < 6 ? ('madrugada' as const) : ('manha' as const) })) : sameTurn(moment, now, kind)
  const none = (missing: Reading['missing']) => ({ whens: [], missing })
  const when = (at: Date, repeat: Repeat | null = null, guessed = false): When => ({ at: new Date(at.getTime() - lead), repeat, guessed })
  const before = (clock: Clock) => (clock.before ? 30 : 0)
  const guessed = clocks.some((c) => c.vague)
  // Para tocar, "cedo" não basta.
  if (guessed && kind === 'alarme') return none('hora')

  if (cycle?.type === 'intervalo') {
    const step = cycle.minutes * MINUTE
    const clock = clocks[0]
    if (!clock && !days.length) {
      if (base && base > now) return { whens: [when(base, cycle)], missing: null }
      if (cycle.minutes % (24 * 60) === 0) return { whens: [when(atTime(addDays(now, cycle.minutes / (24 * 60)), DEFAULT_TIME), cycle, true)], missing: null }
      return { whens: [when(new Date(now.getTime() + (after ?? step)), cycle)], missing: null }
    }
    const minutes = clock ? usual(clock, kind) : DEFAULT_TIME
    let at = days[0]?.(now, minutes) ?? atTime(now, 0)
    at = atTime(at, minutes)
    while (at <= now) at = new Date(at.getTime() + step)
    return { whens: [when(at, cycle, !clock)], missing: null }
  }
  if (cycle) {
    if (!clocks.length && kind === 'alarme' && !base) return none('hora')
    const times = clocks.length ? [...new Set(clocks.map((c) => usual(c, kind) - before(c)))] : [base ? minutesOf(base) : DEFAULT_TIME]
    const start = days[0]?.(now, null) ?? null
    const day = start ?? base ?? now
    const shift = clocks.length > 0 && clocks.every((c) => c.midnight) ? 1 : 0
    const said: Repeat =
      cycle.type === 'semana' ? { type: 'semana', days: (cycle.days ?? [day.getDay()]).map((d) => (d + shift) % 7).toSorted(), times } : cycle.type === 'mes' ? { type: 'mes', day: cycle.day ?? day.getDate(), times } : { ...cycle, times }
    const from = start && start > now ? new Date(start.getTime() - 1) : now
    const repeat = earlier(said, lead)
    return repeat ? { whens: [{ at: nextTime(repeat, from, from), repeat, guessed: guessed || (!clocks.length && !base) }], missing: null } : none('quando')
  }
  if (after !== null) return after > 0 ? { whens: [when(new Date(now.getTime() + after))], missing: null } : none('quando')
  if (!days.length && !clocks.length) return none('quando')

  const whens: When[] = []
  const add = (at: Date, guess: boolean) => {
    const made = when(at, null, guess)
    if (made.at > now && !whens.some((w) => w.at.getTime() === made.at.getTime())) whens.push(made)
  }
  if (!days.length) {
    for (const clock of clocks) {
      const at = todayAt(clock, now, kind)
      add(new Date((at === null ? atTime(addDays(now, 1), usual(clock, kind)) : atTime(now, at)).getTime() - before(clock) * MINUTE), clock.vague)
    }
  }
  for (const pick of days) {
    if (!clocks.length) {
      const day = pick(now, DEFAULT_TIME)
      if (kind === 'alarme' || !day || daysBetween(now, new Date(atTime(day, DEFAULT_TIME).getTime() - lead)) === 0) return none('hora')
      add(atTime(day, DEFAULT_TIME), true)
    }
    for (const clock of clocks) {
      const minutes = usual(clock, kind)
      const day = pick(now, minutes)
      if (!day) continue
      const at = daysBetween(now, day) === 0 ? todayAt(clock, now, kind) : minutes
      const end = clock.midnight ? 1 : 0
      if (at !== null || end) add(new Date(atTime(addDays(day, end), at ?? minutes).getTime() - before(clock) * MINUTE), clock.vague)
    }
  }
  return whens.length ? { whens: whens.toSorted((a, b) => a.at.getTime() - b.at.getTime()), missing: null } : none('passou')
}

export interface ReadOptions {
  kind: ReminderKind
  /** Onde está o pedido na frase, "me lembra": o momento encostado nele é o que vale. */
  anchor?: { from: number; to: number }
  /** O que já está marcado: "todo mês", dito depois, é nesse dia e nessa hora. */
  base?: Date
}

export function readWhen(text: string, now: Date, { kind, anchor = { from: 0, to: 0 }, base }: ReadOptions): Reading {
  const plain = fold(text)
  const spans = spansOf(scan(text, kind), plain)
  const near = (span: Part[]) => {
    const [first, last] = [span[0] as Part, span.at(-1) as Part]
    if (first.from >= anchor.to) return /^(?:[\s,:]|de |que |para |pra )*$/.test(plain.slice(anchor.to, first.from))
    return /^[\s,:]*$/.test(plain.slice(last.to, anchor.from))
  }
  // "A reunião das 15h" é do texto, a não ser que não haja outra coisa que diga quando.
  const loose = (span: Part[]) => (span[0] as Part).of && !near(span)
  const usable = spans.filter((s) => !s.every((p) => p.shy && p.of))
  // "Sair às 5 pra chegar às 6", "ligar às 9 e perguntar se ele pode às 10": a última hora é da outra oração.
  const aside = (span: Part[], i: number) => {
    const before = usable[i - 1]?.at(-1)
    return !!before && /(?<!\p{L})(?:pr[ao]|para|se|que)(?: (?:eu|el[ea]s?|a gente|voce))? \p{L}+/u.test(plain.slice(before.to, (span[0] as Part).from))
  }
  const told = usable.filter((s) => !near(s) && !loose(s))
  const clause = new Set(usable.filter(aside))
  const order = [...usable.filter((s) => near(s)), ...told.filter((s) => !clause.has(s)).toReversed(), ...told.filter((s) => clause.has(s)).toReversed()]
  const moment: Moment = { days: [], clocks: [], after: null, cycle: null, lead: 0 }
  const taken = order.filter((span) => join(moment, span))
  /** Fica no texto mesmo valendo como data: "10 minutos antes da reunião das 15h". */
  const kept: Part[][] = []
  const enough = () => moment.days.length || moment.clocks.length || moment.after !== null || moment.cycle
  const borrowed = !enough()
  if (borrowed) for (const span of usable.filter(loose).toReversed()) if (join(moment, span)) (moment.lead ? kept : taken).push(span)

  const parts = taken.flat().toSorted((a, b) => a.from - b.from)
  let rest = ''
  let at = 0
  for (const part of parts) {
    rest += `${text.slice(at, part.from)} `
    at = part.to
  }
  rest += text.slice(at)
  // "Amanhã e segunda": o "e" entre dois pedaços faz parte da data.
  const used = [...parts, ...kept.flat()].reduce((out, p, i, all) => {
    const before = all[i - 1]
    const between = before && before.to <= p.from ? text.slice(before.to, p.from) : ' '
    return out + (i ? (/^(?:[\s,]|e)*$/i.test(between) ? between : ' ') : '') + text.slice(p.from, p.to)
  }, '')
  return {
    ...resolve(moment, now, kind, base ?? null),
    rest: tidy(rest),
    used,
    days: [...parts, ...kept.flat()].filter((p) => p.day || p.cycle).map((p) => text.slice(p.from, p.to)).join(' '),
    borrowed: borrowed && !!enough(),
    after: moment.after,
    lead: moment.lead,
    day: moment.days.length > 0,
    clock: moment.clocks.length > 0,
    either: moment.clocks.some((c) => !c.exact && !c.period),
  }
}

/** Para adiar, vale a hora nova, "pra 3h", ou quanto tempo mais, "10 minutos". */
export function readDelay(text: string, now: Date): Reading {
  const r = readWhen(text, now, { kind: 'lembrete' })
  return r.missing === 'quando' || r.rest ? readWhen(text, now, { kind: 'timer' }) : r
}

const POLITE_END = /(?:[\s,.!?]+(?:por favor|por gentileza|pfv|pf|pra mim|para mim|ta|ta bom|ok|okay|viu|hein|beleza|valeu|obrigad[oa]|entao|ai))+[\s,.!?]*$/
const LOOSE_END = /[\s,;:.!?-]+(?:(?:d[eao]s?|que|para|pra|pro|n[ao]s?|em|e|as?|o|ao|ate|la|mais|tipo|so)(?!\p{L})[\s,;:.!?-]*)*$/u

/** Tira o que a data deixou para trás: vírgulas, espaços e um "de" sem dono. */
export function tidy(text: string): string {
  let out = text.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/([,;:])[,;:]+/g, '$1').trim()
  for (const re of [POLITE_END, LOOSE_END]) {
    const cut = re.exec(` ${fold(out)}`)
    if (cut) out = out.slice(0, Math.max(0, cut.index - 1)).trim()
  }
  return out.replace(/^[\s,;:.!?-]+/, '').trim()
}
