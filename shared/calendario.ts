import type { Reminder, Repeat } from './types'

// As contas do calendário: quando é a próxima vez de algo que se repete, e como se diz uma data.
// Tudo na hora deste computador.

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

export const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'] as const
const SHORT_WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'] as const
export const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'] as const

const daysIn = (year: number, month: number) => new Date(year, month + 1, 0).getDate()

/** O mesmo dia, em outra hora. */
export function atTime(day: Date, minutes: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes)
}
export const addDays = (day: Date, days: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, day.getHours(), day.getMinutes())
export const minutesOf = (date: Date) => date.getHours() * 60 + date.getMinutes()
/** Quantos dias de calendário separam duas datas. */
export const daysBetween = (from: Date, to: Date) =>
  Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / DAY)

/** Quando ele avisa: a hora marcada ou, se foi adiado, a nova. */
export const ringsAt = (r: Pick<Reminder, 'dueAt' | 'snoozedTo'>) => new Date(r.snoozedTo ?? r.dueAt)
/** Até aqui, um atraso é só o computador ocupado. */
export const LATE = 2 * MINUTE
/** Na hora marcada o computador não estava ligado, e ele avisou depois. */
export const rangLate = (r: Pick<Reminder, 'dueAt' | 'snoozedTo' | 'rangAt'>) => r.rangAt !== null && Date.parse(r.rangAt) - ringsAt(r).getTime() > LATE

/** Até quando toca, se ninguém responder. Depois o aviso fica na tela, calado. */
const RINGS_FOR = { lembrete: 0, alarme: 10 * MINUTE, timer: 2 * MINUTE }
export const stillRings = (r: Reminder, now: Date) => r.rangAt !== null && !rangLate(r) && now.getTime() - Date.parse(r.rangAt) < RINGS_FOR[r.kind]
/**
 * O que já avisou e espera resposta, com o que importa agora na frente: o que ainda toca, que a
 * pessoa quer calar, e depois o que avisou por último. Um lembrete esquecido na tela não pode
 * deixar mudo o seguinte.
 */
export function inFront(reminders: readonly Reminder[], now: Date): Reminder[] {
  const loud = (r: Reminder) => Number(stillRings(r, now))
  return reminders
    .filter((r) => r.rangAt !== null)
    .sort((a, b) => loud(b) - loud(a) || (b.rangAt as string).localeCompare(a.rangAt as string) || ringsAt(a).getTime() - ringsAt(b).getTime() || a.id.localeCompare(b.id))
}

/** Confere uma repetição que veio de fora: do banco ou da tela. */
export function readRepeat(value: unknown): Repeat | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const within = (n: unknown, min: number, max: number): n is number => Number.isInteger(n) && (n as number) >= min && (n as number) <= max
  const times = Array.isArray(v.times) && v.times.length > 0 && v.times.length <= 24 && v.times.every((t) => within(t, 0, 24 * 60 - 1)) ? (v.times as number[]) : null
  if (v.type === 'intervalo') return within(v.minutes, 1, 366 * 24 * 60) ? { type: 'intervalo', minutes: v.minutes } : null
  if (!times) return null
  if (v.type === 'semana') return Array.isArray(v.days) && v.days.length > 0 && v.days.length <= 7 && v.days.every((d) => within(d, 0, 6)) ? { type: 'semana', days: v.days as number[], times } : null
  if (v.type === 'mes') return within(v.day, 1, 31) ? { type: 'mes', day: v.day, times } : null
  if (v.type === 'ano') return within(v.day, 1, 31) && within(v.month, 0, 11) ? { type: 'ano', month: v.month, day: v.day, times } : null
  return null
}

/** O dia pedido naquele mês, ou o último, quando o mês é mais curto. */
const inMonth = (year: number, month: number, day: number) => new Date(year, month, Math.min(day, daysIn(year, month)))

/** A primeira vez depois de `after`. `from` é a vez marcada, de onde um intervalo é contado. */
export function nextTime(repeat: Repeat, from: Date, after: Date): Date {
  if (repeat.type === 'intervalo') {
    const step = repeat.minutes * MINUTE
    if (from > after) return from
    // Dias inteiros seguem o calendário, e não 24 horas exatas: o horário de verão não desloca a hora.
    if (repeat.minutes % (24 * 60) === 0) {
      const days = repeat.minutes / (24 * 60)
      let next = addDays(from, Math.max(0, Math.floor(daysBetween(from, after) / days)) * days)
      while (next <= after) next = addDays(next, days)
      return next
    }
    return new Date(from.getTime() + (Math.floor((after.getTime() - from.getTime()) / step) + 1) * step)
  }
  const times = repeat.times.toSorted((a, b) => a - b)
  const first = (day: Date) => times.map((t) => atTime(day, t)).find((d) => d > after)
  if (repeat.type === 'semana') {
    for (let i = 0; i <= 7; i++) {
      const day = addDays(after, i)
      const at = repeat.days.includes(day.getDay()) && first(day)
      if (at) return at
    }
  }
  if (repeat.type === 'mes') {
    for (let i = 0; i <= 1; i++) {
      const at = first(inMonth(after.getFullYear(), after.getMonth() + i, repeat.day))
      if (at) return at
    }
  }
  if (repeat.type === 'ano') {
    for (let i = 0; i <= 1; i++) {
      const at = first(inMonth(after.getFullYear() + i, repeat.month, repeat.day))
      if (at) return at
    }
  }
  throw new Error('repetição sem próxima vez')
}

/** A última vez até `until`, ou a própria vez marcada. Depois de dias desligado, só a mais recente importa. */
export function lastTime(repeat: Repeat, from: Date, until: Date): Date {
  let at = from
  // Cada volta anda ao menos um minuto; o limite é só para um dado estragado não prender o servidor.
  if (repeat.type === 'intervalo' && repeat.minutes % (24 * 60) !== 0) {
    const step = repeat.minutes * MINUTE
    return until <= from ? from : new Date(from.getTime() + Math.floor((until.getTime() - from.getTime()) / step) * step)
  }
  for (let i = 0; i < 5000; i++) {
    const next = nextTime(repeat, at, at)
    if (next > until) return at
    at = next
  }
  return at
}

// Como se diz

/** "9h", "9h05", "meio-dia". */
export function sayClock(minutes: number): string {
  if (minutes === 12 * 60) return 'meio-dia'
  if (minutes === 0) return 'meia-noite'
  const m = minutes % 60
  return `${Math.floor(minutes / 60)}h${m ? String(m).padStart(2, '0') : ''}`
}

/** "às 9h", "à 1h da madrugada", "ao meio-dia". */
export function sayAt(minutes: number): string {
  if (minutes === 12 * 60) return 'ao meio-dia'
  if (minutes === 0) return 'à meia-noite'
  const hour = Math.floor(minutes / 60)
  // "Às 3h", falado, costuma ser da tarde.
  const early = hour < 5 ? ' da madrugada' : hour === 5 ? ' da manhã' : ''
  return `${hour === 1 ? 'à' : 'às'} ${sayClock(minutes)}${early}`
}

/** "hoje", "amanhã", "sexta-feira, dia 26", "dia 5 de janeiro". */
export function sayDay(day: Date, now: Date): string {
  const days = daysBetween(now, day)
  if (days === 0) return 'hoje'
  if (days === 1) return 'amanhã'
  if (days === -1) return 'ontem'
  if (days > 1 && days < 7) return `${WEEKDAYS[day.getDay()]}, dia ${day.getDate()}`
  const date = `dia ${day.getDate()} de ${MONTHS[day.getMonth()]}`
  // "5 de janeiro", dito em dezembro, é o próximo: o ano só faz falta quando está longe.
  return Math.abs(days) > 300 ? `${date} de ${day.getFullYear()}` : date
}

/** "amanhã às 9h", "sexta-feira, dia 26, às 15h30". */
export function sayMoment(date: Date, now: Date): string {
  // A meia-noite que abre o sábado se chama "sexta à meia-noite".
  const day = sayDay(minutesOf(date) === 0 ? addDays(date, -1) : date, now)
  return `${day}${day.includes(',') ? ',' : ''} ${sayAt(minutesOf(date))}`
}

const list = (items: string[]) => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`)
const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`)

/** "1 hora e 30 minutos". */
export function sayDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} ${seconds === 1 ? 'segundo' : 'segundos'}`
  const minutes = Math.round(seconds / 60)
  if (seconds < 600 && seconds % 60) return `${Math.floor(seconds / 60)} min e ${seconds % 60} s`
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours >= 48 && !rest && hours % 24 === 0) return `${hours / 24} dias`
  return `${hours} ${hours === 1 ? 'hora' : 'horas'}${rest ? ` e ${rest} ${rest === 1 ? 'minuto' : 'minutos'}` : ''}`
}

/** A hora marcada, escrita como a pessoa pode mudar e ele entende de volta. */
export function whenPhrase(r: Pick<Reminder, 'dueAt' | 'snoozedTo' | 'repeat'>, now: Date): string {
  if (!r.repeat) return sayMoment(ringsAt(r), now)
  // "A cada 2 dias" não diz a hora.
  const days = r.repeat.type === 'intervalo' && r.repeat.minutes % (24 * 60) === 0
  return days ? `${sayRepeat(r.repeat)} ${sayAt(minutesOf(new Date(r.dueAt)))}` : sayRepeat(r.repeat)
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((n) => b.includes(n))

/** "todo dia às 8h", "de segunda a sexta às 7h", "todo dia 5 às 9h", "a cada 2 horas". */
export function sayRepeat(repeat: Repeat): string {
  if (repeat.type === 'intervalo') {
    const { minutes } = repeat
    if (minutes % (7 * 24 * 60) === 0) return `a cada ${plural(minutes / (7 * 24 * 60), 'semana', 'semanas')}`
    if (minutes % (24 * 60) === 0) return `a cada ${plural(minutes / (24 * 60), 'dia', 'dias')}`
    if (minutes % 60 === 0) return `a cada ${plural(minutes / 60, 'hora', 'horas')}`
    return `a cada ${sayDuration(minutes * MINUTE)}`
  }
  // No que se repete, "0h": "toda sexta à meia-noite" não diz se é a que abre ou a que fecha a sexta.
  const at = list(repeat.times.toSorted((a, b) => a - b).map((t) => (t === 0 ? 'às 0h' : sayAt(t))))
  if (repeat.type === 'mes') return `todo dia ${repeat.day} ${at}`
  if (repeat.type === 'ano') return `todo ano, dia ${repeat.day} de ${MONTHS[repeat.month]}, ${at}`
  const days = repeat.days.toSorted((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
  if (days.length === 7) return `todo dia ${at}`
  if (same(days, [1, 2, 3, 4, 5])) return `de segunda a sexta ${at}`
  const names = days.map((d) => SHORT_WEEKDAYS[d] as string)
  return `${days[0] === 0 || days[0] === 6 ? 'todo' : 'toda'} ${list(names)} ${at}`
}
