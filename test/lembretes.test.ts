import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { nextRing, type Reminders } from '../server/lembretes/lembretes'
import { MINUTE, ringsAt } from '../shared/calendario'
import type { Turn } from '../server/desktop/acoes'
import type { Repeat } from '../shared/types'
import { DEFAULT_SETTINGS } from '../server/db/repo'
import { Bell, type BellMessage, type Notice, spoken } from '../server/lembretes/aviso'
import type { VoiceService } from '../server/voz/servico'
import { FakeHands, fakeActions, fakeReminders } from './maos-de-mentira'
import { StubVoice, waitFor } from './voz-de-mentira'

// Do pedido ao aviso, com o relógio na mão do teste. Começa numa quinta, 24 de dezembro, às 14h.

const START = '2026-12-24T14:00:00'
let now: Date
let reminders: Reminders
const at = (text: string) => new Date(`2026-${text}:00`)
/** Passa o tempo e confere, como o segundo a segundo de verdade. */
function go(to: string | Date) {
  now = typeof to === 'string' ? at(to) : to
  reminders.check()
}
const short = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${d.getMonth() + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

beforeEach(() => {
  now = new Date(START)
  reminders = fakeReminders(() => now)
})

const make = (text: string, when: string, repeat: Repeat | null = null, kind: 'lembrete' | 'alarme' | 'timer' = 'lembrete') =>
  reminders.create({ kind, text, at: at(when), repeat, sessionId: null }).reminder
const ringing = () => reminders.ringing().map((r) => r.text)

describe('avisar na hora', () => {
  test('avisa quando chega a hora, uma vez, e espera a resposta', () => {
    const { id } = make('pagar a luz', '12-25T09:00')
    let changes = 0
    reminders.subscribe(() => changes++)
    go('12-25T08:59')
    expect(ringing()).toEqual([])
    go('12-25T09:00')
    go('12-25T09:01')
    expect(ringing()).toEqual(['pagar a luz'])
    expect(changes).toBe(1)
    reminders.done(id)
    expect(reminders.list()).toEqual([])
    go('12-25T10:00')
    expect(ringing()).toEqual([])
  })

  test('adiar conta de novo, e o adiado avisa', () => {
    const { id } = make('ligar pro João', '12-24T15:00')
    go('12-24T15:00')
    reminders.snoozeABit(id)
    expect(ringing()).toEqual([])
    go('12-24T15:09')
    expect(ringing()).toEqual([])
    go('12-24T15:10')
    expect(ringing()).toEqual(['ligar pro João'])
  })

  test('o que se repete passa para a próxima vez, respondido ou não', () => {
    const everyDay: Repeat = { type: 'semana', days: [0, 1, 2, 3, 4, 5, 6], times: [8 * 60] }
    const { id } = make('tomar o remédio', '12-25T08:00', everyDay)
    go('12-25T08:00')
    expect(ringing()).toEqual(['tomar o remédio'])
    reminders.done(id)
    expect(short(ringsAt(reminders.list()[0]!))).toBe('26/12 08:00')
    go('12-26T08:00')
    // Ninguém respondeu: no dia seguinte ele avisa outra vez, e a de ontem não fica na fila.
    go('12-27T08:00')
    expect(reminders.ringing().map((r) => short(ringsAt(r)))).toEqual(['27/12 08:00'])
  })

  test('feito antes da hora pula só aquela vez', () => {
    const { id } = make('regar as plantas', '12-25T08:00', { type: 'semana', days: [5], times: [8 * 60] })
    reminders.done(id)
    expect(short(ringsAt(reminders.list()[0]!))).toBe('1/1 08:00'.padStart(10, '0'))
  })

  test('adiar uma vez não muda a hora de sempre', () => {
    const { id } = make('beber água', '12-24T15:00', { type: 'semana', days: [0, 1, 2, 3, 4, 5, 6], times: [15 * 60] })
    go('12-24T15:00')
    reminders.snoozeABit(id)
    go('12-24T15:10')
    expect(ringing()).toEqual(['beber água'])
    reminders.done(id)
    expect(short(ringsAt(reminders.list()[0]!))).toBe('25/12 15:00')
  })
})

describe('com o computador desligado na hora', () => {
  test('avisa ao ligar, e a tela sabe que está atrasado', () => {
    make('reunião', '12-24T16:00')
    go('12-26T10:00')
    const [r] = reminders.ringing()
    expect(short(ringsAt(r!))).toBe('24/12 16:00')
    expect(r!.rangAt).toBe(now.toISOString())
  })

  test('várias vezes perdidas viram uma, a mais recente', () => {
    make('remédio', '12-24T20:00', { type: 'semana', days: [0, 1, 2, 3, 4, 5, 6], times: [8 * 60, 20 * 60] })
    go('12-28T09:00')
    expect(reminders.ringing().map((r) => short(ringsAt(r)))).toEqual(['28/12 08:00'])
    go('12-28T20:00')
    expect(reminders.ringing().map((r) => short(ringsAt(r)))).toEqual(['28/12 20:00'])
  })

  test('de tantas em tantas horas: o que passou, passou', () => {
    make('beber água', '12-24T16:00', { type: 'intervalo', minutes: 120 })
    go('12-26T09:30')
    expect(ringing()).toEqual([])
    expect(short(nextRing(reminders.list()[0]!)!)).toBe('26/12 10:00')
    go('12-26T10:00')
    expect(ringing()).toEqual(['beber água'])
  })

  test('um dado estragado não derruba os outros', () => {
    make('bom', '12-24T15:00')
    go('12-24T15:00')
    expect(ringing()).toEqual(['bom'])
  })
})

describe('conversando', () => {
  let chat: (text: string, quick?: boolean) => Promise<string>
  let asked: string[]

  beforeEach(() => {
    const { actions, confirmations } = fakeActions(new FakeHands('C:\\casa'), {}, undefined, reminders)
    asked = []
    confirmations.onChange((request, open) => {
      if (!open) return
      asked.push(`${request.question} ${request.details.join(' | ')}`)
      queueMicrotask(() => confirmations.answer(request.id, true, 'clique'))
    })
    chat = async (text, quick = true) => {
      const orders = await actions.understand(text, 'conversa', { quick, assistantName: 'Jarvis', smart: () => Promise.resolve(false) })
      if (!orders) return '(conversa)'
      const turn: Turn = { sessionId: 'conversa', ordered: true, tainted: false, changes: 0 }
      const said: string[] = []
      for (const [i, step] of orders.steps.entries()) {
        const run = actions.run(step, turn, 0, new AbortController().signal, i ? undefined : orders.first)
        for (;;) {
          const next = await run.next()
          if (!next.done) continue
          said.push(next.value.say)
          break
        }
      }
      return said.join(' ')
    }
  })
  /** Uma conversa inteira: o que a pessoa diz e o que ele responde. */
  async function talk(lines: [said: string, answer: string][]) {
    const got: [string, string][] = []
    for (const [said] of lines) got.push([said, await chat(said)])
    expect(got).toEqual(lines)
  }

  test('marca e confirma com o dia e a hora', async () => {
    await talk([
      ['me lembra de pagar a luz amanhã às 9', 'Anotado para amanhã às 9h: pagar a luz.'],
      ['me lembra de ligar pro João daqui a 20 minutos', 'Anotado para hoje às 14h20: ligar pro João.'],
      ['me lembra de comprar pão amanhã', 'Anotado para amanhã às 9h: comprar pão. Escolhi a hora; se preferir outra, é só dizer.'],
      ['todo dia às 8 me lembra de tomar o remédio', 'Anotado: todo dia às 8h, tomar o remédio. O primeiro é amanhã.'],
      ['timer de 10 minutos', 'Timer de 10 minutos. Toca às 14h10.'],
      ['me acorda amanhã às 7', 'Alarme para amanhã às 7h. O computador precisa ficar ligado.'],
      ['me avisa às 15h e às 18h', 'Te aviso hoje às 15h e às 18h.'],
      ['me lembra de pagar a luz amanhã às 9', 'Esse já estava marcado: amanhã às 9h: pagar a luz.'],
    ])
  })

  test('dois pedidos numa frase, e o que se diz depois', async () => {
    await talk([
      ['me lembra de pagar a luz amanhã às 9 e de ligar pro João às 10', 'Anotado para amanhã às 9h: pagar a luz. Anotado para amanhã às 10h: ligar pro João.'],
      ['às 11', 'Qual deles?\n- Amanhã às 9h: pagar a luz\n- Amanhã às 10h: ligar pro João'],
      ['o da luz', 'Mudei "pagar a luz" para amanhã às 11h.'],
      ['abre o Spotify e me lembra de comprar pão às 18h', 'Abri o Spotify. Anotado para hoje às 18h: comprar pão.'],
      ['apaga o lembrete da luz e o do João', 'Cancelado: pagar a luz, amanhã às 11h. Cancelado: ligar pro João, amanhã às 10h.'],
      ['cancela o lembrete do pão e me lembra de comprar leite às 19h', 'Cancelado: comprar pão, hoje às 18h. Anotado para hoje às 19h: comprar leite.'],
      ['põe um alarme pras 6 e outro pras 6 e 15', 'Alarme para amanhã às 6h. O computador precisa ficar ligado. Alarme para amanhã às 6h15.'],
      ['cancela', 'Cancelei os dois.'],
      ['me lembra de comprar arroz e abre o Spotify', 'Abri o Spotify. Quando? Pode ser "amanhã às 9" ou "daqui a 20 minutos".'],
      ['amanhã às 9', 'Anotado para amanhã às 9h: comprar arroz.'],
    ])
  })

  test('completa e conserta o que acabou de marcar', async () => {
    await talk([
      ['me lembra amanhã às 9', 'Te aviso amanhã às 9h.'],
      ['de pagar a luz', 'Certo: pagar a luz, amanhã às 9h.'],
      ['não, é a água', 'Certo: pagar a água, amanhã às 9h.'],
      ['todo mês', 'Mudei "pagar a água" para todo dia 25 às 9h, a começar amanhã.'],
      ['me lembra de tomar o remédio às 8', 'Anotado para hoje às 20h: tomar o remédio.'],
      ['todo dia', 'Mudei "tomar o remédio" para todo dia às 20h, a começar hoje.'],
      ['me lembra do dentista dia 30 às 10', 'Anotado para quarta-feira, dia 30, às 10h: dentista.'],
      ['me avisa um dia antes também', 'Anotado para terça-feira, dia 29, às 10h: dentista, dia 30 às 10h.'],
      ['valeu', 'De nada.'],
      ['cria um lembrete', 'De quê, e quando? Pode ser "pagar a luz amanhã às 9".'],
      ['comprar pão', 'Quando? Pode ser "amanhã às 9" ou "daqui a 20 minutos".'],
      ['hoje às 18h', 'Anotado para hoje às 18h: comprar pão.'],
    ])
  })

  test('oferece quando a pessoa só conta o que tem para fazer', async () => {
    await talk([
      ['tenho que ligar pro banco amanhã às 10', 'Quer que eu te lembre amanhã às 10h?'],
      ['sim', 'Anotado para amanhã às 10h: ligar pro banco.'],
      ['tenho dentista segunda às 10', 'Quer que eu te lembre segunda-feira, dia 28, às 9h, uma hora antes?'],
      ['às 8', 'Anotado para segunda-feira, dia 28, às 8h: dentista.'],
      ['preciso ligar pra Ana amanhã às 15h', 'Quer que eu te lembre amanhã às 15h?'],
      ['não', 'Tudo bem.'],
    ])
    expect(reminders.list().map((r) => r.text)).toEqual(['ligar pro banco', 'dentista'])
  })

  test('pergunta o que falta e junta com a resposta', async () => {
    await talk([
      ['me lembra de pagar a luz', 'Quando? Pode ser "amanhã às 9" ou "daqui a 20 minutos".'],
      ['amanhã às 9', 'Anotado para amanhã às 9h: pagar a luz.'],
      ['não, às 10', 'Mudei "pagar a luz" para amanhã às 10h.'],
      ['cancela', 'Cancelado: pagar a luz, amanhã às 10h.'],
      ['põe um timer', 'De quanto tempo?'],
      ['cinco minutos', 'Timer de 5 minutos. Toca às 14h05.'],
      ['cria um alarme', 'Para que horas?'],
      ['esquece', 'Tudo bem.'],
      ['me lembra de sair hoje às 10 da manhã', 'Essa hora já passou. Pode ser amanhã às 10h?'],
      ['sim', 'Anotado para amanhã às 10h: sair.'],
      ['me lembra de ligar pra Ana', 'Quando? Pode ser "amanhã às 9" ou "daqui a 20 minutos".'],
      ['abre o Spotify', 'Abri o Spotify.'],
      ['amanhã às 9', '(conversa)'],
    ])
  })

  test('mostra, acha pelo assunto ou pela hora, e muda', async () => {
    await talk([
      ['quais são meus lembretes?', 'Você não tem lembrete marcado.'],
      ['me lembra de pagar a luz amanhã às 9', 'Anotado para amanhã às 9h: pagar a luz.'],
      ['me lembra da reunião sexta que vem às 15h', 'Anotado para dia 1 de janeiro às 15h: reunião.'],
      ['quais são meus lembretes?', 'São 2 marcados:\n- Amanhã às 9h: pagar a luz\n- Dia 1 de janeiro às 15h: reunião'],
      ['quais são meus lembretes de amanhã?', 'Amanhã às 9h: pagar a luz.'],
      ['muda o lembrete da reunião para as 16h', 'Mudei "reunião" para dia 1 de janeiro às 16h.'],
      ['cancela o lembrete da luz', 'Cancelado: pagar a luz, amanhã às 9h.'],
      ['quando é o lembrete da reunião?', 'Dia 1 de janeiro às 16h: reunião.'],
      ['cancela o lembrete do dentista', 'Não achei esse. Seria algum destes?\n- Dia 1 de janeiro às 16h: reunião'],
      ['não', 'Tudo bem.'],
    ])
  })

  test('na dúvida, pergunta qual', async () => {
    await talk([
      ['me acorda amanhã às 7', 'Alarme para amanhã às 7h. O computador precisa ficar ligado.'],
      ['me acorda amanhã às 8', 'Alarme para amanhã às 8h. O computador precisa ficar ligado.'],
      ['oi', '(conversa)'],
      ['cancela o alarme', 'Qual deles?\n- Amanhã às 7h: alarme\n- Amanhã às 8h: alarme'],
      ['abre o Spotify', 'Abri o Spotify.'],
      ['cancela o alarme', 'Qual deles?\n- Amanhã às 7h: alarme\n- Amanhã às 8h: alarme'],
      ['o das sete', 'Cancelado: alarme, amanhã às 7h.'],
      ['cancela o alarme', 'Cancelado: alarme, amanhã às 8h.'],
    ])
  })

  test('apagar vários de uma vez espera o sim', async () => {
    await chat('me lembra de pagar a luz amanhã às 9')
    await chat('me lembra da reunião amanhã às 15h')
    expect(await chat('cancela todos os lembretes')).toBe('Cancelei os dois.')
    expect(asked).toEqual(['Cancelar 2 lembretes? Amanhã às 9h: pagar a luz | Amanhã às 15h: reunião'])
    expect(reminders.list()).toEqual([])
  })

  test('responde ao que está tocando', async () => {
    await chat('me lembra de pagar a luz às 15h')
    await chat('que horas são')
    go('12-24T15:00')
    expect(await chat('me lembra daqui a 10 minutos')).toBe('Adiado por 10 minutos: pagar a luz.')
    go('12-24T15:10')
    expect(await chat('já paguei')).toBe('Feito: pagar a luz.')
    expect(reminders.list()).toEqual([])

    await chat('me acorda às 16h')
    go('12-24T16:00')
    expect(await chat('para')).toBe('Certo.')
    expect(ringing()).toEqual([])
    // Sem nada tocando, "para" é outra coisa.
    await chat('oi')
    expect(await chat('beleza')).toBe('(conversa)')
  })

  test('numa conversa sobre uma ideia, só o que tem cara de pedido', async () => {
    expect(await chat('me lembra de ligar pro contador amanhã às 10', false)).toBe('Anotado para amanhã às 10h: ligar pro contador.')
    expect(await chat('o app cria um lembrete pro cliente todo dia às 9', false)).toBe('(conversa)')
    expect(await chat('quero que o timer do jogo tenha 30 segundos', false)).toBe('(conversa)')
  })

  test('o que ele não consegue vigiar, ele diz', async () => {
    expect(await chat('me avisa quando o download terminar')).toBe('Só sei avisar por data e hora, não quando algo acontece. Quer que eu te lembre em alguma hora?')
    expect(await chat('não')).toBe('Tudo bem.')
  })

  test('faltam quantos minutos', async () => {
    await chat('timer de 10 minutos pro macarrão')
    now = new Date(now.getTime() + 4 * MINUTE)
    expect(await chat('quanto falta pro timer?')).toBe('Faltam 6 minutos: macarrão.')
    now = new Date(now.getTime() + 5 * MINUTE)
    expect(await chat('quanto falta?')).toBe('Falta 1 minuto: macarrão.')
    await chat('cancela o timer')
    expect(await chat('quanto falta?')).toBe('(conversa)')
  })

  test('sem dizer "lembrete", só mexe no que está marcado', async () => {
    await chat('me lembra da reunião com o João amanhã às 15h')
    await chat('me lembra de pagar a luz amanhã às 9')
    await chat('que horas são')
    await talk([
      ['quando é a reunião?', 'Amanhã às 15h: reunião com o João.'],
      ['muda o da luz pra 10h', 'Mudei "pagar a luz" para amanhã às 10h.'],
      ['adia a reunião uma hora', 'Adiado para amanhã às 16h: reunião com o João.'],
      // Falar com o João não é fazer a reunião com ele.
      ['já falei com o João', '(conversa)'],
      ['já paguei a luz', 'Feito: pagar a luz.'],
      ['cancela a reunião', 'Cancelado: reunião com o João, amanhã às 16h.'],
    ])
    expect(await chat('que dia é hoje?')).toContain('24 de dezembro')
  })

  test('um "ok" só responde ao que tocou agora há pouco', async () => {
    make('pagar a luz', '12-24T15:00')
    go('12-24T15:00')
    go('12-24T15:11')
    expect(reminders.calling()).toEqual([])
    expect(await chat('ok')).toBe('(conversa)')
    // Muitos atrasados de uma vez: "ok" não diz qual foi feito.
    for (const text of ['reunião', 'remédio', 'dentista']) make(text, '12-24T16:00')
    go('12-24T19:00')
    expect(reminders.ringing()).toHaveLength(4)
    expect(reminders.calling()).toEqual([])
    expect(await chat('ok')).toBe('(conversa)')
  })
})

describe('o aviso na tela, com toque e voz', () => {
  type Sent = BellMessage | { type: 'fala-fim'; id: number } | { type: 'calar' }
  let voice: StubVoice
  let sent: Sent[]
  let opened: string[]
  let state: { busy: boolean; locked: boolean; speaks: boolean }
  let bell: Bell

  beforeEach(() => {
    voice = new StubVoice()
    sent = []
    opened = []
    state = { busy: false, locked: false, speaks: true }
  })
  const start = () => {
    bell = new Bell({
      reminders,
      voice: voice as unknown as VoiceService,
      speech: () => (state.speaks ? DEFAULT_SETTINGS.voice : null),
      busy: () => state.busy,
      locked: () => state.locked,
      open: (path) => opened.push(path),
      send: (m) => sent.push(m),
      sendAudio: () => {},
      log: () => {},
    })
  }
  const notices = () => sent.filter((m) => m.type === 'lembrete') as ({ type: 'lembrete' } & Notice)[]
  const notice = () => notices().at(-1)
  const chimes = () => sent.filter((m) => m.type === 'toque').length
  /** O tempo passa, e o segundo a segundo dele também. */
  const pass = (to: string | Date) => {
    go(to)
    bell.update()
  }
  const later = (ms: number) => pass(new Date(now.getTime() + ms))
  afterEach(() => bell?.stop())

  test('um lembrete: cartão, toque, voz, e o toque de novo se ninguém responder', async () => {
    const { id } = make('pagar a luz', '12-24T15:00')
    start()
    expect(sent).toEqual([{ type: 'marcados', total: 1, acordado: false }])
    pass('12-24T15:00')
    expect(notice()).toMatchObject({ id, titulo: 'Lembrete', texto: 'Pagar a luz', detalhe: 'Às 15h', feito: 'Feito', adiar: 'Adiar 10 min', abrir: '', toca: '' })
    expect(chimes()).toBe(1)
    await waitFor(() => voice.spoken().length === 1)
    expect(voice.spoken()[0]).toMatchObject({ texto: 'Lembrete: pagar a luz.', voz: DEFAULT_SETTINGS.voice.voice })
    await waitFor(() => sent.some((m) => m.type === 'fala-fim'))
    later(30_000)
    expect(chimes()).toBe(1)
    later(30_000)
    expect(chimes()).toBe(2)
    later(4 * MINUTE)
    expect(chimes()).toBe(3)
    later(60 * MINUTE)
    expect(chimes()).toBe(3)
    // Falou uma vez só, e o cartão continua lá.
    expect(voice.spoken()).toHaveLength(1)
    expect(notices()).toHaveLength(1)
    bell.answer(id, 'feito')
    expect(notice()).toEqual({ type: 'lembrete', id: '' } as never)
    expect(reminders.list()).toEqual([])
  })

  test('um alarme toca até alguém parar, ou por dez minutos', () => {
    const { id } = make('', '12-25T07:00', null, 'alarme')
    start()
    expect(sent).toEqual([{ type: 'marcados', total: 1, acordado: false }])
    pass('12-24T20:00')
    // Falta menos de meio dia: o computador não pode dormir.
    expect(sent.at(-1)).toEqual({ type: 'marcados', total: 1, acordado: true })
    pass('12-25T07:00')
    expect(notice()).toMatchObject({ titulo: 'Alarme', texto: '7h', feito: 'Parar', toca: 'alarme' })
    expect(chimes()).toBe(0)
    later(9 * MINUTE)
    expect(notice()?.toca).toBe('alarme')
    later(MINUTE)
    expect(notice()?.toca).toBe('')
    bell.answer(id, 'adiar')
    expect(notice()?.id).toBe('')
    later(10 * MINUTE)
    expect(notice()).toMatchObject({ toca: 'alarme' })
  })

  test('durante uma conversa aparece calado, e toca quando ela acaba', () => {
    make('pagar a luz', '12-24T15:00')
    make('macarrão', '12-24T15:00', null, 'timer')
    start()
    state.busy = true
    pass('12-24T15:00')
    // O que toca vem antes, e o cartão conta os outros.
    expect(notice()).toMatchObject({ titulo: 'Timer', texto: 'Macarrão', detalhe: 'mais 1 esperando', toca: '' })
    expect(chimes()).toBe(0)
    state.busy = false
    later(5000)
    expect(notice()?.toca).toBe('timer')
    bell.answer(notice()!.id, 'feito')
    expect(notice()).toMatchObject({ titulo: 'Lembrete', texto: 'Pagar a luz' })
    expect(chimes()).toBe(1)
  })

  test('um lembrete esquecido na tela não deixa mudo o seguinte', async () => {
    const first = make('pagar a luz', '12-24T15:00').id
    const second = make('reunião', '12-24T16:00').id
    start()
    pass('12-24T15:00')
    await waitFor(() => voice.spoken().length === 1)
    for (let i = 1; i < 60; i++) pass(new Date(at('12-24T15:00').getTime() + i * MINUTE))
    expect(chimes()).toBe(3)
    pass('12-24T16:00')
    expect(notice()).toMatchObject({ id: second, texto: 'Reunião', detalhe: 'Às 16h · mais 1 esperando' })
    expect(chimes()).toBe(4)
    await waitFor(() => voice.spoken().length === 2)
    expect(voice.spoken()[1]).toMatchObject({ texto: 'Lembrete: reunião.' })
    // Respondido o de agora, o antigo volta, sem falar outra vez.
    bell.answer(second, 'feito')
    expect(notice()).toMatchObject({ id: first, detalhe: 'Às 15h' })
    await Bun.sleep(950)
    expect(voice.spoken()).toHaveLength(2)
  })

  test('nem um alarme que ninguém parou', () => {
    make('', '12-24T15:00', null, 'alarme')
    make('reunião', '12-24T15:05')
    make('dentista', '12-24T16:00')
    start()
    pass('12-24T15:00')
    // Enquanto o alarme toca, é ele que a pessoa quer calar.
    pass('12-24T15:05')
    expect(notice()).toMatchObject({ titulo: 'Alarme', toca: 'alarme' })
    pass('12-24T15:10')
    expect(notice()).toMatchObject({ texto: 'Reunião' })
    pass('12-24T16:00')
    expect(notice()).toMatchObject({ texto: 'Dentista', detalhe: 'Às 16h · mais 2 esperando' })
  })

  test('dois na mesma hora: ele fala os dois', async () => {
    make('tomar o remédio', '12-24T15:00')
    make('ligar pra Ana', '12-24T15:00')
    start()
    pass('12-24T15:00')
    expect(chimes()).toBe(1)
    await waitFor(() => voice.spoken().length === 1)
    expect(voice.spoken()[0]).toMatchObject({ texto: 'Lembrete: tomar o remédio. Lembrete: ligar pra Ana.' })
    bell.answer(notice()!.id, 'feito')
    expect(notice()).toMatchObject({ texto: 'Ligar pra Ana' })
    await Bun.sleep(950)
    expect(voice.spoken()).toHaveLength(1)
  })

  test('com a tela bloqueada não fala nem dá o toque do lembrete, e o alarme toca', async () => {
    make('consulta com a psicóloga', '12-24T15:00')
    start()
    state.locked = true
    pass('12-24T15:00')
    expect(chimes()).toBe(0)
    later(5 * MINUTE)
    await Bun.sleep(1000)
    expect(voice.spoken()).toHaveLength(0)
    state.locked = false
    later(1000)
    expect(chimes()).toBe(1)
    await waitFor(() => voice.spoken().length === 1)

    state.locked = true
    make('', '12-24T16:00', null, 'alarme')
    pass('12-24T16:00')
    expect(notice()?.toca).toBe('alarme')
  })

  test('quem responde enquanto ele fala o faz parar', async () => {
    const { id } = make('pagar a luz', '12-24T15:00')
    start()
    pass('12-24T15:00')
    await waitFor(() => voice.spoken().length === 1)
    bell.answer(id, 'feito')
    expect(voice.sent.at(-1)).toEqual({ cmd: 'calar' })
    expect(sent.some((m) => m.type === 'calar')).toBe(true)
  })

  test('sem voz instalada, ou com a fala desligada, só o toque', async () => {
    make('pagar a luz', '12-24T15:00')
    state.speaks = false
    start()
    pass('12-24T15:00')
    await Bun.sleep(1000)
    expect(chimes()).toBe(1)
    expect(voice.spoken()).toHaveLength(0)
    expect(voice.started).toEqual([])
  })

  test('a voz começa a carregar antes da hora', () => {
    make('pagar a luz', '12-24T15:00')
    start()
    pass('12-24T14:59')
    expect(voice.started).toEqual([])
    later(45_000)
    expect(voice.started).toEqual([true])
  })

  test('atrasados: um a um, ou juntos quando são muitos', async () => {
    make('reunião', '12-24T16:00')
    make('', '12-24T17:00', null, 'alarme')
    start()
    pass('12-26T10:00')
    expect(notice()).toMatchObject({ texto: 'Reunião', detalhe: 'Era dia 24 de dezembro às 16h · mais 1 esperando' })
    expect(chimes()).toBe(1)
    make('remédio', '12-26T10:05')
    make('dentista', '12-26T10:06')
    pass('12-27T10:00')
    expect(notice()).toMatchObject({ id: 'atrasados', titulo: 'Atrasados', texto: '4 avisos passaram da hora', feito: 'Ver lembretes', adiar: 'Agora não' })
    expect(notice()?.itens).toEqual(['Ontem às 10h05: remédio', 'Ontem às 10h06: dentista', 'Dia 24 de dezembro às 16h: reunião', 'Dia 24 de dezembro às 17h: alarme'])
    bell.answer('atrasados', 'feito')
    expect(opened).toEqual(['/lembretes'])
    expect(notice()?.id).toBe('')
    // Vê-los não é fazê-los: continuam na lista.
    expect(reminders.ringing()).toHaveLength(4)
  })

  test('um alarme que ninguém ouviu não acorda mais ninguém', () => {
    make('', '12-24T17:00', null, 'alarme')
    start()
    pass('12-26T10:00')
    expect(notice()).toMatchObject({ titulo: 'Alarme', detalhe: 'Era dia 24 de dezembro às 17h', toca: '' })
    expect(chimes()).toBe(1)
  })

  test('o "x" tira da frente sem dar por feito', () => {
    const { id } = make('pagar a luz', '12-24T15:00')
    start()
    pass('12-24T15:00')
    expect(reminders.calling()).toHaveLength(1)
    bell.answer(id, 'fechar')
    expect(notice()?.id).toBe('')
    expect(reminders.ringing()).toHaveLength(1)
    // Fechado o cartão, um "ok" na conversa já não é para ele.
    expect(reminders.calling()).toEqual([])
    later(10 * MINUTE)
    expect(notice()?.id).toBe('')
  })

  test('o que ele fala', () => {
    const say = (text: string, kind: 'lembrete' | 'alarme' | 'timer', when: string) => spoken(make(text, when, null, kind), at(when))
    expect(say('pagar a luz', 'lembrete', '12-25T09:00')).toBe('Lembrete: pagar a luz.')
    expect(say('', 'lembrete', '12-25T09:30')).toBe('São 9h30. Você pediu para eu avisar.')
    expect(say('', 'alarme', '12-25T07:00')).toBe('São 7h.')
    expect(say('reunião', 'alarme', '12-25T12:00')).toBe('É meio-dia. Reunião.')
    expect(say('', 'alarme', '12-25T01:15')).toBe('É 1h15.')
    expect(say('macarrão', 'timer', '12-25T01:15')).toBe('Acabou o tempo: macarrão.')
  })
})
