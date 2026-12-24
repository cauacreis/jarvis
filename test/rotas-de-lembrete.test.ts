import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Reminder, ReminderDraft, ReminderList, SessionDetail, Settings } from '../shared/types'
import { startTestApp } from './app-de-teste'

// O que a tela de Lembretes pede ao servidor. O relógio é do teste: quinta, 24 de dezembro, 14h.

let now: Date
let jarvis: ReturnType<typeof startTestApp>
const at = (text: string) => new Date(`2026-${text}:00`).toISOString()

beforeEach(() => {
  now = new Date('2026-12-24T14:00:00')
  jarvis = startTestApp(7801, undefined, { now: () => now })
})
afterEach(() => jarvis.close())

const read = (phrase: string) => jarvis.json<ReminderDraft[]>('POST', '/api/lembretes/ler', { phrase })
const make = (phrase: string) => jarvis.json<Reminder[]>('POST', '/api/lembretes', { phrase })
const list = () => jarvis.json<ReminderList>('GET', '/api/lembretes')
const open = async () => (await list()).open.map((r) => r.text)

describe('a tela de lembretes', () => {
  test('mostra o que entendeu enquanto a pessoa escreve, sem marcar nada', async () => {
    expect(await read('pagar a luz amanhã às 9h')).toEqual([{ kind: 'lembrete', text: 'pagar a luz', at: [at('12-25T09:00')], repeat: null, guessed: false, missing: null }])
    expect(await read('me acorda às 7')).toMatchObject([{ kind: 'alarme', at: [at('12-25T07:00')] }])
    expect(await read('timer de 10 minutos')).toMatchObject([{ kind: 'timer', at: [at('12-24T14:10')] }])
    expect(await read('tomar remédio às 8h e às 20h todo dia')).toMatchObject([{ text: 'tomar remédio', repeat: { type: 'semana' } }])
    expect(await read('pagar a luz')).toMatchObject([{ text: 'pagar a luz', at: [], missing: 'quando' }])
    expect(await open()).toEqual([])
  })

  test('mais de um numa frase só', async () => {
    const phrase = 'pagar a luz amanhã às 9h e ligar pro João às 10h'
    expect(await read(phrase)).toMatchObject([{ text: 'pagar a luz', at: [at('12-25T09:00')] }, { text: 'ligar pro João', at: [at('12-25T10:00')] }])
    expect((await make(phrase)).map((r) => r.text)).toEqual(['pagar a luz', 'ligar pro João'])
    expect(await open()).toEqual(['pagar a luz', 'ligar pro João'])
    // Aqui só se escreve lembrete: "abre o Spotify" é o assunto.
    expect(await read('abre o Spotify amanhã às 9h')).toMatchObject([{ kind: 'lembrete', text: 'abre o Spotify' }])
  })

  test('marca, mostra na ordem do relógio, dá por feito e guarda no que passou', async () => {
    await make('dentista sexta às 15h')
    const [bill] = await make('pagar a luz amanhã às 9h')
    expect(await open()).toEqual(['pagar a luz', 'dentista'])
    await jarvis.json('POST', `/api/lembretes/${bill?.id}/feito`, {})
    expect(await list()).toMatchObject({ open: [{ text: 'dentista' }], done: [{ text: 'pagar a luz', doneAt: now.toISOString() }] })
  })

  test('"feito" sem querer se desfaz, no que é de uma vez e no que se repete', async () => {
    const [bill] = await make('pagar a luz amanhã às 9h')
    const [pill] = await make('todo dia às 8h tomar remédio')
    const before = (await list()).open
    for (const r of [bill, pill]) {
      await jarvis.json('POST', `/api/lembretes/${r?.id}/feito`, {})
      expect((await list()).open).not.toEqual(before)
      await jarvis.json('POST', `/api/lembretes/${r?.id}/voltar`, {})
      expect((await list()).open).toEqual(before)
    }
    expect((await jarvis.request('POST', `/api/lembretes/${bill?.id}/voltar`, {})).status).toBe(404)
  })

  test('mais 5 minutos num timer que ainda corre somam ao que falta', async () => {
    const [timer] = await make('timer de 10 minutos pro macarrão')
    now = new Date('2026-12-24T14:02:00')
    expect(await jarvis.json<Reminder>('POST', `/api/lembretes/${timer?.id}/adiar`, {})).toMatchObject({ snoozedTo: at('12-24T14:15') })
  })

  test('sem dizer quando, não marca e explica', async () => {
    const res = await jarvis.request('POST', '/api/lembretes', { phrase: 'pagar a luz' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error.length).toBeGreaterThan(10)
    expect(await open()).toEqual([])
  })

  test('muda o texto e a hora, separados ou juntos', async () => {
    const [r] = await make('pagar a luz amanhã às 9h')
    const change = (body: unknown) => jarvis.json<Reminder>('PATCH', `/api/lembretes/${r?.id}`, body)
    expect(await change({ text: 'pagar a água' })).toMatchObject({ text: 'pagar a água', dueAt: at('12-25T09:00') })
    expect(await change({ when: 'sábado às 10h30' })).toMatchObject({ text: 'pagar a água', dueAt: at('12-26T10:30') })
    expect(await change({ text: 'pagar as contas', when: 'todo dia 5 às 8h' })).toMatchObject({ text: 'pagar as contas', repeat: { type: 'mes', day: 5 }, dueAt: new Date('2027-01-05T08:00:00').toISOString() })
    for (const when of ['', 'banana', 'sábado às 10h com o João', 'sábado às 10h e às 15h']) expect([when, (await jarvis.request('PATCH', `/api/lembretes/${r?.id}`, { when })).status]).toEqual([when, 400])
    expect((await list()).open[0]?.repeat).not.toBeNull()
    const extra = await jarvis.request('PATCH', `/api/lembretes/${r?.id}`, { when: 'sábado às 10h com o João' })
    expect(((await extra.json()) as { error: string }).error).toContain('"com o João"')
  })

  test('apagar devolve o que foi apagado, e desfazer o traz de volta igual', async () => {
    const { session } = await jarvis.json<SessionDetail>('POST', '/api/sessions', {})
    const [r] = await make('todo dia às 8h tomar remédio')
    const removed = await jarvis.json<Reminder>('DELETE', `/api/lembretes/${r?.id}`)
    expect(removed).toEqual(r as Reminder)
    expect(await open()).toEqual([])
    const { kind, text, dueAt, repeat } = removed
    const [back] = await jarvis.json<Reminder[]>('POST', '/api/lembretes', { kind, text, at: dueAt, repeat, sessionId: session.id })
    expect(back).toMatchObject({ kind, text, dueAt, repeat, sessionId: session.id })
    // Uma conversa que não existe mais não estraga o desfazer.
    expect((await jarvis.json<Reminder[]>('POST', '/api/lembretes', { kind, text: 'outro', at: dueAt, repeat: null, sessionId: 'sumiu' }))[0]?.sessionId).toBeNull()
  })

  test('avisa a tela quando a hora chega, e adiar conta de novo', async () => {
    const [r] = await make('pagar a luz às 15h')
    const events = await jarvis.send('GET', '/api/events')
    const reader = (events.body as ReadableStream<Uint8Array>).getReader()
    const saw = async (type: string) => {
      const decoder = new TextDecoder()
      for (let i = 0; i < 20; i++) if (decoder.decode((await reader.read()).value).includes(`"type":"${type}"`)) return true
      return false
    }
    now = new Date('2026-12-24T15:00:00')
    expect(await saw('reminders')).toBe(true)
    expect((await list()).open[0]?.rangAt).toBe(now.toISOString())
    const after = await jarvis.json<Reminder>('POST', `/api/lembretes/${r?.id}/adiar`, {})
    expect(after).toMatchObject({ snoozedTo: at('12-24T15:10'), rangAt: null })
    await reader.cancel()
  })

  test('lembrete que não existe, pedido torto ou de outro site são recusados', async () => {
    for (const [method, path] of [['PATCH', ''], ['POST', '/feito'], ['POST', '/adiar'], ['DELETE', '']] as const) {
      expect([method, path, (await jarvis.request(method, `/api/lembretes/nada${path}`, method === 'DELETE' ? undefined : { text: 'a' })).status]).toEqual([method, path, 404])
    }
    const bad = async (body: unknown) => (await jarvis.request('POST', '/api/lembretes', body)).status
    expect(await bad({ phrase: 'x'.repeat(5000) })).toBe(413)
    expect(await bad({ kind: 'bomba', at: at('12-25T09:00'), text: 'a' })).toBe(400)
    expect(await bad({ kind: 'lembrete', at: 'ontem', text: 'a' })).toBe(400)
    expect(await bad({ kind: 'lembrete', at: at('12-25T09:00'), text: 'a', repeat: { type: 'semana', days: [9], times: [1] } })).toBe(400)
    const strange: Record<string, string>[] = [
      { origin: 'http://evil.example', 'content-type': 'application/json' },
      { host: 'evil.example', 'content-type': 'application/json' },
      { 'content-type': 'text/plain' },
    ]
    for (const headers of strange) {
      expect((await jarvis.send('POST', '/api/lembretes', JSON.stringify({ phrase: 'pagar a luz amanhã às 9h' }), headers)).status).toBeGreaterThanOrEqual(400)
    }
    expect(await open()).toEqual([])
  })

  test('falar os lembretes liga e desliga', async () => {
    expect((await jarvis.json<Settings>('GET', '/api/settings')).speakReminders).toBe(true)
    expect((await jarvis.json<Settings>('PATCH', '/api/settings', { speakReminders: false })).speakReminders).toBe(false)
    expect((await jarvis.request('PATCH', '/api/settings', { speakReminders: 'sim' })).status).toBe(400)
  })
})
