import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { AlarmClock, Bell, Timer } from 'lucide-vue-next'
import { minutesOf, rangLate, ringsAt, sayAt, sayMoment, sayRepeat } from '@shared/calendario'
import { LIMITS, type Reminder, type ReminderDraft, type ReminderKind } from '@shared/types'
import { api } from './api'
import { loadReminders } from './store'
import { errorText, toast, toastError } from './ui'

// O que a tela de Lembretes e o aviso na janela fazem com um lembrete.

export const KIND_NAME: Record<ReminderKind, string> = { lembrete: 'Lembrete', alarme: 'Alarme', timer: 'Timer' }
export const KIND_ICON = { lembrete: Bell, alarme: AlarmClock, timer: Timer }
export const SNOOZE_LABEL: Record<ReminderKind, string> = { lembrete: 'Adiar 10 min', alarme: 'Adiar 10 min', timer: 'Mais 5 min' }
export const PHRASE_LIMIT = LIMITS.reminder * 2

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
/** O assunto ou, sem ele, o que é. */
export const subject = (r: Pick<Reminder, 'text' | 'kind'>) => (r.text ? capital(r.text) : r.kind === 'lembrete' ? 'Aviso sem assunto' : KIND_NAME[r.kind])

/** "Hoje às 9h", "Era ontem às 9h · Todo dia às 9h". */
export function moment(r: Reminder, now: Date): string {
  const at = sayMoment(ringsAt(r), now)
  return [rangLate(r) ? `Era ${at}` : capital(at), r.repeat ? capital(sayRepeat(r.repeat)) : ''].filter(Boolean).join(' · ')
}

const MISSING = { quando: 'Falta dizer quando', hora: 'Falta a hora', passou: 'Essa hora já passou' }

/** Quando ele vai avisar, pelo que entendeu da frase. */
export function explain(draft: ReminderDraft, now: Date): string {
  if (draft.missing) return MISSING[draft.missing]
  const times = draft.at.map((iso) => new Date(iso))
  const first = times[0] as Date
  if (draft.repeat) return `${capital(sayRepeat(draft.repeat))}, a partir de ${sayMoment(first, now)}`
  if (draft.kind === 'timer') return `Toca ${sayAt(minutesOf(first))}`
  return capital(times.map((t) => sayMoment(t, now)).join(' e '))
}

/** O que ele entende enquanto a pessoa escreve. */
export function useReading(phrase: Ref<string>) {
  const drafts = ref<ReminderDraft[]>([])
  let timer: ReturnType<typeof setTimeout> | undefined
  let asked = 0
  watch(phrase, (value) => {
    clearTimeout(timer)
    const mine = ++asked
    const text = value.trim()
    if (!text) {
      drafts.value = []
      return
    }
    timer = setTimeout(async () => {
      try {
        const read = await api.post<ReminderDraft[]>('/api/lembretes/ler', { phrase: text })
        if (mine === asked) drafts.value = read
      } catch {
        // Sem prévia: ao marcar, o erro aparece.
        if (mine === asked) drafts.value = []
      }
    }, 160)
  })
  onScopeDispose(() => clearTimeout(timer))
  return drafts
}

export async function markReminder(phrase: string): Promise<Reminder[]> {
  const made = await api.post<Reminder[]>('/api/lembretes', { phrase })
  await loadReminders()
  return made
}

export async function changeReminder(id: string, patch: { text?: string; when?: string }) {
  await api.patch(`/api/lembretes/${id}`, patch)
  await loadReminders()
}

/** Faz e mostra o erro, se houver. Devolve se deu certo. */
async function attempt(task: () => Promise<unknown>): Promise<boolean> {
  try {
    await task()
    return true
  } catch (error) {
    toastError(error)
    return false
  } finally {
    void loadReminders().catch(() => {})
  }
}

let answered = 0
/** Num clique duplo, o segundo clique cairia no aviso que subiu para o lugar do primeiro. */
export function isSecondClick(): boolean {
  const since = Date.now() - answered
  if (since >= 400) answered = Date.now()
  return since < 400
}

export async function finishReminder(r: Reminder) {
  if (isSecondClick()) return
  if (!(await attempt(() => api.post(`/api/lembretes/${r.id}/feito`)))) return
  // Parar um alarme não se desfaz: ele só tocaria outra vez.
  if (r.kind !== 'lembrete') return
  toast(`Feito: ${subject(r)}`, 'normal', { label: 'Desfazer', run: () => void attempt(() => api.post(`/api/lembretes/${r.id}/voltar`)) })
}

export const snoozeReminder = (r: Reminder) => attempt(() => api.post(`/api/lembretes/${r.id}/adiar`))

export async function deleteReminder(r: Reminder) {
  let removed: Reminder
  try {
    removed = await api.delete<Reminder>(`/api/lembretes/${r.id}`)
  } catch (error) {
    toast(errorText(error), 'erro')
    return
  } finally {
    void loadReminders().catch(() => {})
  }
  const { kind, text, repeat, sessionId } = removed
  const at = ringsAt(removed).toISOString()
  toast(kind === 'timer' ? 'Timer cancelado' : `${KIND_NAME[kind]} apagado`, 'normal', {
    label: 'Desfazer',
    run: () => void attempt(() => api.post('/api/lembretes', { kind, text, at, repeat, sessionId })),
  })
}
