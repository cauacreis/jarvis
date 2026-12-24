import { HOUR, minutesOf, MINUTE, rangLate, ringsAt, sayAt, sayClock, sayMoment, sayRepeat, stillRings } from '../../shared/calendario'
import type { Reminder, ReminderKind, VoiceSettings } from '../../shared/types'
import { speakable } from '../voz/fala'
import { inWords } from '../voz/numeros'
import type { VoiceEvent, VoiceService } from '../voz/servico'
import { manyLate, type Reminders, ringKey } from './lembretes'

// O aviso na hora: o cartão, o toque e a voz, pelo programa que fica perto do relógio. Um cartão
// por vez, com o que avisou por último. Durante uma conversa com ele o cartão aparece calado, e o
// som vem quando ela acaba.

export interface Notice {
  id: string
  tipo: ReminderKind | 'atrasados'
  titulo: string
  texto: string
  detalhe: string
  itens: string[]
  /** Os botões, do principal para o último. Vazio: não tem. */
  feito: string
  adiar: string
  abrir: string
  /** O que toca sem parar até alguém responder. */
  toca: '' | 'alarme' | 'timer'
}

export type BellMessage =
  | ({ type: 'lembrete' } & Notice)
  | { type: 'lembrete'; id: '' }
  /** Um toque só, curto e baixo. */
  | { type: 'toque' }
  /** Quantos faltam avisar, e se o computador não pode dormir até lá. */
  | { type: 'marcados'; total: number; acordado: boolean }

export type NoticeAnswer = 'feito' | 'adiar' | 'abrir' | 'fechar'
export const NOTICE_ANSWERS: readonly NoticeAnswer[] = ['feito', 'adiar', 'abrir', 'fechar']

export interface BellDeps {
  reminders: Reminders
  voice: VoiceService
  /** Ele fala o lembrete, além de tocar? E com que voz? */
  speech: () => VoiceSettings | null
  /** Uma conversa está aberta: o som atrapalharia, e o microfone o ouviria. */
  busy: () => boolean
  locked: () => boolean
  open: (path: string) => void
  send: (message: BellMessage | { type: 'fala-fim'; id: number } | { type: 'calar' }) => void
  sendAudio: (bytes: Uint8Array) => void
  log: (message: string, error?: unknown) => void
}

/** Um lembrete dá um toque na hora, outro depois de um minuto e o último cinco minutos depois. */
const AGAIN = [MINUTE, 4 * MINUTE]
/** Tempo do toque, para a voz não falar por cima. */
const CHIME = 900
/** A voz leva uns 10 s para carregar: chamada antes, ela fala na hora. */
const WARM = 20_000
/** Falado muito depois da hora, sem ninguém pedir, assusta mais do que ajuda. */
const STILL_FRESH = 10 * MINUTE
/** Um alarme de amanhã não prende o computador ligado desde já. */
const STAY_AWAKE = 12 * HOUR
/** Longe das frases de uma ligação, que começam em 1. */
const FIRST_ID = 1_000_000
/** Mais que isto na mesma hora, ele só diz quantos faltam. */
const SPOKEN = 3

const DIGEST = 'atrasados'
/** Como chamar o que foi marcado sem dizer para quê. */
const UNNAMED: Record<ReminderKind, string> = { lembrete: 'aviso', alarme: 'alarme', timer: 'timer' }
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** O texto do aviso, falado em voz alta. */
export function spoken(r: Reminder, now: Date): string {
  if (r.kind === 'timer') return r.text ? `Acabou o tempo: ${r.text}.` : 'Acabou o tempo.'
  const clock = minutesOf(now)
  const time = `${clock < 2 * 60 || clock === 12 * 60 ? 'É' : 'São'} ${sayClock(clock)}`
  if (r.kind === 'alarme') return r.text ? `${time}. ${capital(r.text)}.` : `${time}.`
  return r.text ? `Lembrete: ${r.text}.` : `${time}. Você pediu para eu avisar.`
}

/** Falta pouco para algo que toca alto? Então o computador não pode dormir antes. */
export function staysAwake(reminders: Reminders): boolean {
  const next = reminders.upcoming().find((r) => r.kind !== 'lembrete')
  return !!next && ringsAt(next).getTime() - reminders.now().getTime() < STAY_AWAKE
}

function card(r: Reminder, waiting: number, now: Date): Notice {
  const loud = r.kind !== 'lembrete'
  // Um alarme sem assunto já mostra a hora em letras grandes.
  const hour = r.kind === 'lembrete' || (r.kind === 'alarme' && r.text)
  const details = [
    rangLate(r) ? `Era ${sayMoment(ringsAt(r), now)}` : hour ? capital(sayAt(minutesOf(ringsAt(r)))) : '',
    r.repeat ? sayRepeat(r.repeat) : '',
    waiting ? `mais ${waiting} esperando` : '',
  ]
  return {
    id: r.id,
    tipo: r.kind,
    titulo: r.kind === 'lembrete' ? 'Lembrete' : r.kind === 'alarme' ? 'Alarme' : 'Timer',
    texto: r.text ? capital(r.text) : r.kind === 'timer' ? 'Acabou o tempo' : r.kind === 'alarme' ? capital(sayClock(minutesOf(ringsAt(r)))) : 'Você pediu para eu avisar',
    detalhe: details.filter(Boolean).join(' · '),
    itens: [],
    feito: loud ? 'Parar' : 'Feito',
    adiar: r.kind === 'timer' ? 'Mais 5 min' : 'Adiar 10 min',
    abrir: r.sessionId ? 'Abrir a conversa' : '',
    toca: '',
  }
}

export class Bell {
  private readonly off: (() => void)[]
  private readonly timer: ReturnType<typeof setInterval>
  /** O que está no cartão agora. */
  notice: Notice | null = null
  private shown = ''
  private marked = ''
  /** O que cada aviso já tocou e falou. A chave leva a hora em que tocou: o que se repete começa de novo. */
  private readonly rings = new Map<string, { chimes: number; next: number; spoken: boolean }>()
  private warmed = ''
  private nextId = FIRST_ID
  /** A frase que está sendo falada. */
  private talking: { id: number; key: string } | null = null
  private stopped = false

  constructor(private readonly d: BellDeps) {
    this.off = [d.reminders.subscribe(() => this.update()), d.voice.subscribe((event) => this.onVoice(event))]
    this.timer = setInterval(() => this.update(), 1000)
    this.update()
  }

  stop() {
    this.stopped = true
    clearInterval(this.timer)
    for (const off of this.off) off()
    this.quiet()
  }

  answer(id: string, what: NoticeAnswer) {
    const { reminders } = this.d
    if (id === DIGEST) {
      reminders.putAside(reminders.waiting())
      if (what === 'feito') this.d.open('/lembretes')
      this.update()
      return
    }
    const r = reminders.get(id)
    if (!r) return
    if (what === 'fechar' && r.kind === 'lembrete') {
      reminders.putAside([r])
      this.update()
      return
    }
    if (what === 'abrir' && r.sessionId) this.d.open(`/s/${r.sessionId}`)
    if (what === 'adiar') reminders.snoozeABit(id)
    else reminders.done(id)
  }

  /** Uma conversa começou: ele se cala na hora. */
  hush() {
    this.quiet()
    this.update()
  }

  /** Confere o que mostrar e o que tocar agora. */
  update() {
    if (this.stopped) return
    const { reminders, busy, locked } = this.d
    const now = reminders.now()
    const keys = new Set(reminders.ringing().map(ringKey))
    for (const old of this.rings.keys()) if (!keys.has(old)) this.rings.delete(old)
    if (this.talking && !keys.has(this.talking.key)) this.quiet()

    const waiting = reminders.waiting()
    const current = waiting[0]
    let notice: Notice | null = null
    if (manyLate(waiting)) {
      notice = {
        id: DIGEST,
        tipo: DIGEST,
        titulo: 'Atrasados',
        texto: `${waiting.length} ${waiting.every((r) => r.kind === 'lembrete') ? 'lembretes' : 'avisos'} passaram da hora`,
        detalhe: '',
        itens: waiting.slice(0, 4).map((r) => `${capital(sayMoment(ringsAt(r), now))}: ${r.text || UNNAMED[r.kind]}`),
        feito: 'Ver lembretes',
        adiar: 'Agora não',
        abrir: '',
        toca: '',
      }
    } else if (current) {
      notice = card(current, waiting.length - 1, now)
      if (current.kind !== 'lembrete' && stillRings(current, now) && !busy()) notice.toca = current.kind
    }
    this.notice = notice
    this.show(notice ? { type: 'lembrete', ...notice } : { type: 'lembrete', id: '' })
    if (current && notice && !busy()) this.sound(current, now, locked())
    this.tellMarked()
    this.warmUp(now)
  }

  private show(message: BellMessage) {
    const text = JSON.stringify(message)
    // Sem nada para mostrar desde o começo, não há o que esconder.
    if (text === this.shown || (!this.shown && message.type === 'lembrete' && !message.id)) return
    this.shown = text
    this.d.send(message)
  }

  private ringOf(r: Reminder) {
    const ring = this.rings.get(ringKey(r)) ?? { chimes: 0, next: 0, spoken: false }
    this.rings.set(ringKey(r), ring)
    return ring
  }

  private sound(r: Reminder, now: Date, locked: boolean) {
    const ring = this.ringOf(r)
    const loud = r.kind !== 'lembrete'
    const late = rangLate(r)
    // Com a tela bloqueada, ninguém está ali: o lembrete espera a pessoa voltar. Alarme e timer tocam assim mesmo.
    if (locked) return
    if ((!loud || late) && now.getTime() >= ring.next && ring.chimes <= (late ? 0 : AGAIN.length)) {
      ring.next = now.getTime() + (AGAIN[ring.chimes] ?? 0)
      ring.chimes++
      this.d.send({ type: 'toque' })
    }
    if (ring.spoken) return
    ring.spoken = true
    const isFresh = (o: Reminder) => !rangLate(o) && now.getTime() - Date.parse(o.rangAt as string) < STILL_FRESH
    if (!isFresh(r)) return
    // Dois na mesma hora: quem está longe da tela precisa ouvir os dois.
    const others = this.d.reminders.waiting().filter((o) => isFresh(o) && !this.ringOf(o).spoken)
    for (const o of others) this.ringOf(o).spoken = true
    void this.say([r, ...others])
  }

  private async say(rang: Reminder[]) {
    const { voice, speech, busy, locked, reminders } = this.d
    if (!speech() || voice.missing().length) return
    voice.acquire()
    try {
      await Promise.all([voice.start({ speak: true }), Bun.sleep(CHIME)])
      const how = speech()
      // Enquanto a voz carregava, a pessoa pode ter respondido.
      const keys = new Set(reminders.waiting().map(ringKey))
      const still = rang.filter((r) => keys.has(ringKey(r)))
      if (this.stopped || !how || !still[0] || busy() || locked()) return
      const id = this.nextId++
      this.talking = { id, key: ringKey(still[0]) }
      const more = still.length - SPOKEN
      const text = [...still.slice(0, SPOKEN).map((r) => spoken(r, reminders.now())), more > 0 ? `E mais ${more}.` : ''].join(' ').trim()
      voice.send({ cmd: 'falar', id, texto: inWords(speakable(text)), voz: how.voice, velocidade: how.speed })
    } catch (error) {
      this.d.log('a voz não falou o lembrete', error)
    } finally {
      voice.release()
    }
  }

  private quiet() {
    if (!this.talking) return
    this.talking = null
    this.d.voice.send({ cmd: 'calar' })
    this.d.send({ type: 'calar' })
  }

  private onVoice(event: VoiceEvent) {
    if (!this.talking || !('id' in event) || event.id !== this.talking.id) return
    if (event.ev === 'audio') {
      const bytes = new Uint8Array(4 + event.pcm.byteLength)
      new DataView(bytes.buffer).setUint32(0, event.id, true)
      bytes.set(event.pcm, 4)
      this.d.sendAudio(bytes)
    } else if (event.ev === 'voz_fim' || event.ev === 'voz_erro') {
      if (event.ev === 'voz_erro') this.d.log(`lembrete não falado: ${event.mensagem}`)
      this.d.send({ type: 'fala-fim', id: event.id })
    }
  }

  private tellMarked() {
    const { reminders } = this.d
    const message = { type: 'marcados' as const, total: reminders.upcoming().length, acordado: staysAwake(reminders) }
    const text = `${message.total} ${message.acordado}`
    if (text === this.marked || (!this.marked && !message.total)) return
    this.marked = text
    this.d.send(message)
  }

  private warmUp(now: Date) {
    const { reminders, voice, speech } = this.d
    const next = reminders.upcoming()[0]
    if (!next || ringsAt(next).getTime() - now.getTime() > WARM || this.warmed === `${next.id} ${next.dueAt}`) return
    this.warmed = `${next.id} ${next.dueAt}`
    if (!speech() || voice.missing().length) return
    voice.acquire()
    voice.start({ speak: true }).then(() => voice.release(), (error: unknown) => {
      voice.release()
      this.d.log('a voz não ficou pronta para o lembrete', error)
    })
  }
}
