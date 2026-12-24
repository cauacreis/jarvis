import { DAY, inFront, LATE, lastTime, MINUTE, nextTime, rangLate, ringsAt } from '../../shared/calendario'
import type { Reminder, ReminderKind, Repeat } from '../../shared/types'
import type { Repo } from '../db/repo'
import { fold } from '../desktop/texto'

// Quem avisa na hora. O relógio é conferido a cada segundo, em vez de um temporizador para cada
// lembrete: suspender o computador ou acertar o relógio não perde aviso nenhum.

export interface RemindersDeps {
  repo: () => Repo
  log: (message: string, error?: unknown) => void
  now?: () => Date
}

export interface NewReminder {
  kind: ReminderKind
  text: string
  at: Date
  repeat: Repeat | null
  sessionId: string | null
}

const TICK = 1000
export const SNOOZE: Record<ReminderKind, number> = { lembrete: 10 * MINUTE, alarme: 10 * MINUTE, timer: 5 * MINUTE }
/** Lembrete feito fica este tempo na lista. */
const KEEP = 30 * DAY
export const MAX_REMINDERS = 500
/** Mais atrasados que isto viram um cartão só. */
const APART = 2
export const manyLate = (waiting: Reminder[]) => waiting.length > APART && rangLate(waiting[0] as Reminder)
/** Este aviso, desta vez: o que se repete, ou foi adiado, avisa de novo com outra chave. */
export const ringKey = (r: Reminder) => `${r.id} ${r.rangAt ?? ''}`
/** Depois disto, um "ok" já não é para o aviso: dado por feito sem querer, o lembrete se perderia. */
const ANSWERS_FOR = 10 * MINUTE

/** Quando ele avisa de novo. Nulo: já avisou, e espera a resposta. */
export function nextRing(r: Reminder): Date | null {
  if (r.doneAt) return null
  if (!r.rangAt) return ringsAt(r)
  // No que se repete, a vez seguinte avisa mesmo que ninguém tenha respondido à anterior.
  return r.repeat ? nextTime(r.repeat, new Date(r.dueAt), new Date(Math.max(Date.parse(r.rangAt), Date.parse(r.dueAt)))) : null
}

export class Reminders {
  private readonly listeners = new Set<() => void>()
  private open: Reminder[] | null = null
  /** Como cada um estava antes do último "feito". Vale até o servidor reiniciar. */
  private readonly before = new Map<string, Reminder>()
  /** Fechados no "x": saem da frente, mas continuam na lista. */
  private readonly aside = new Set<string>()
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(private readonly d: RemindersDeps) {}

  now(): Date {
    return this.d.now?.() ?? new Date()
  }

  start() {
    this.d.repo().deleteOldReminders(new Date(this.now().getTime() - KEEP))
    this.timer = setInterval(() => this.check(), TICK)
    this.check()
  }

  stop() {
    clearInterval(this.timer)
    this.listeners.clear()
  }

  /** Chamado a cada mudança: um lembrete novo, um aviso, uma resposta. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** O banco foi trocado por uma cópia de segurança. */
  reload() {
    this.changed()
  }

  /** O que falta avisar e o que espera resposta, na ordem do relógio. */
  list(): Reminder[] {
    this.open ??= this.d
      .repo()
      .listReminders()
      .sort((a, b) => ringsAt(a).getTime() - ringsAt(b).getTime() || a.id.localeCompare(b.id))
    return this.open
  }

  /** O que já avisou e ninguém respondeu. */
  ringing(): Reminder[] {
    return inFront(this.list(), this.now())
  }

  /** O que está na frente da pessoa: o primeiro é o do cartão. */
  waiting(): Reminder[] {
    return this.ringing().filter((r) => !this.aside.has(ringKey(r)))
  }

  /** O que está avisando agora: "ok" e "mais 10 minutos", sem dizer de quê, são para isto. */
  calling(): Reminder[] {
    const waiting = this.waiting()
    // No cartão dos atrasados, "ok" não diz qual deles foi feito.
    if (manyLate(waiting)) return []
    const now = this.now().getTime()
    return waiting.filter((r) => now - Date.parse(r.rangAt as string) < ANSWERS_FOR)
  }

  /** Fechado sem dizer que foi feito. */
  putAside(closed: Reminder[]) {
    const keys = new Set(this.ringing().map(ringKey))
    for (const old of this.aside) if (!keys.has(old)) this.aside.delete(old)
    for (const r of closed) this.aside.add(ringKey(r))
  }

  /** O próximo que ainda vai avisar. */
  upcoming(): Reminder[] {
    return this.list().filter((r) => r.rangAt === null)
  }

  get(id: string): Reminder | null {
    return this.list().find((r) => r.id === id) ?? null
  }

  /** Marca um lembrete, ou devolve o que já estava marcado igual. */
  create({ kind, text, at, repeat, sessionId }: NewReminder): { reminder: Reminder; existed: boolean } {
    const same = this.upcoming().find(
      (r) => r.kind === kind && kind !== 'timer' && fold(r.text) === fold(text) && ringsAt(r).getTime() === at.getTime() && JSON.stringify(r.repeat) === JSON.stringify(repeat),
    )
    if (same) return { reminder: same, existed: true }
    const reminder = this.d.repo().createReminder({ kind, text, dueAt: at.toISOString(), repeat, sessionId })
    this.changed()
    return { reminder, existed: false }
  }

  /** A pessoa fez, ou parou o que tocava. O que se repete passa para a próxima vez. */
  done(id: string): Reminder | null {
    const r = this.get(id)
    if (!r) return null
    const now = this.now()
    const from = r.rangAt ? now : new Date(Math.max(now.getTime(), ringsAt(r).getTime()))
    this.before.set(id, r)
    return this.update(
      id,
      r.repeat ? { dueAt: nextTime(r.repeat, new Date(r.dueAt), from).toISOString(), snoozedTo: null, rangAt: null } : { doneAt: now.toISOString(), rangAt: null },
    )
  }

  /** "Feito" sem querer: volta como estava. */
  undo(id: string): Reminder | null {
    const r = this.before.get(id)
    if (!r) return null
    this.before.delete(id)
    return this.update(id, { dueAt: r.dueAt, snoozedTo: r.snoozedTo, rangAt: r.rangAt, doneAt: null })
  }

  /** "Adiar", sem dizer quanto. O que já tocou conta de agora; o que ainda vai tocar, da hora marcada. */
  snoozeABit(id: string): Reminder | null {
    const r = this.get(id)
    return r && this.snooze(id, new Date((r.rangAt ? this.now() : ringsAt(r)).getTime() + SNOOZE[r.kind]))
  }

  snooze(id: string, until: Date): Reminder | null {
    return this.get(id) && this.update(id, { snoozedTo: until.toISOString(), rangAt: null })
  }

  change(id: string, patch: { text?: string; kind?: ReminderKind; at?: Date; repeat?: Repeat | null }): Reminder | null {
    if (!this.get(id)) return null
    const { text, kind, at, repeat } = patch
    return this.update(id, { text, kind, ...(at ? { dueAt: at.toISOString(), snoozedTo: null, rangAt: null, repeat: repeat ?? null } : {}) })
  }

  remove(id: string): Reminder | null {
    const r = this.get(id) ?? this.d.repo().getReminder(id)
    if (!r || !this.d.repo().deleteReminder(id)) return null
    this.changed()
    return r
  }

  /** Avisa o que chegou na hora. */
  check() {
    try {
      const now = this.now()
      let rang = false
      for (const r of this.list()) {
        const at = nextRing(r)
        if (!at || at > now) continue
        this.ring(r, at, now)
        rang = true
      }
      if (rang) this.changed()
    } catch (error) {
      this.d.log('falha ao conferir os lembretes', error)
    }
  }

  private ring(r: Reminder, at: Date, now: Date) {
    const repo = this.d.repo()
    const late = (from: Date) => now.getTime() - from.getTime() > LATE
    // A vez que ninguém respondeu dá lugar à de agora.
    let due = r.rangAt ? at : new Date(r.dueAt)
    let snoozedTo = r.rangAt ? null : r.snoozedTo
    if (r.repeat && late(at)) {
      const last = lastTime(r.repeat, due, now)
      if (last > due) snoozedTo = null
      due = last
      // "A cada 2 horas", com o computador desligado: a hora de beber água já passou, e a próxima vem logo.
      if (r.repeat.type === 'intervalo' && r.repeat.minutes * 60_000 < DAY && late(due)) {
        repo.updateReminder(r.id, { dueAt: nextTime(r.repeat, due, now).toISOString(), snoozedTo: null, rangAt: null })
        return
      }
    }
    repo.updateReminder(r.id, { dueAt: due.toISOString(), snoozedTo, rangAt: now.toISOString() })
  }

  private update(id: string, patch: Parameters<Repo['updateReminder']>[1]): Reminder | null {
    const r = this.d.repo().updateReminder(id, patch)
    this.changed()
    return r
  }

  private changed() {
    this.open = null
    for (const listener of this.listeners) listener()
  }
}
