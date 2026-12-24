import { describe, expect, test } from 'bun:test'
import { lastTime, nextTime, sayDuration, sayMoment, sayRepeat, whenPhrase } from '../shared/calendario'
import type { ReminderKind, Repeat } from '../shared/types'
import { readDelay, readWhen } from '../server/lembretes/quando'

// Datas e horas faladas. O relógio dos testes está parado numa quinta-feira, 24/12/2026, às 14h.

const NOW = new Date(2026, 11, 24, 14, 0)
const two = (n: number) => String(n).padStart(2, '0')
const stamp = (d: Date) => `${two(d.getDate())}/${two(d.getMonth() + 1)}${d.getFullYear() === 2026 ? '' : `/${d.getFullYear()}`} ${two(d.getHours())}:${two(d.getMinutes())}${d.getSeconds() ? `:${two(d.getSeconds())}` : ''}`

function read(text: string, kind: ReminderKind = 'lembrete', now = NOW) {
  const r = readWhen(text, now, { kind })
  // O que ele guarda para ler de novo na hora de marcar tem que dar na mesma.
  const again = readWhen(r.used, now, { kind })
  if (!r.missing && JSON.stringify(again.whens) !== JSON.stringify(r.whens)) return `relido diferente: ${r.used}`
  return r.missing ? `? ${r.missing}` : r.whens.map((w) => `${w.guessed ? '~' : ''}${stamp(w.at)}${w.repeat ? ` ${sayRepeat(w.repeat)}` : ''}`).join(' | ')
}

/** Compara a tabela inteira de uma vez: quando quebra, mostra todas as linhas erradas. */
function table(rows: [text: string, expected: string][], kind: ReminderKind = 'lembrete', now = NOW) {
  expect(rows.map(([text]) => `${text} → ${read(text, kind, now)}`)).toEqual(rows.map(([text, expected]) => `${text} → ${expected}`))
}

describe('a hora', () => {
  test('dita de vários jeitos', () => {
    table([
      ['amanhã às 9', '25/12 09:00'],
      ['amanhã às 9h', '25/12 09:00'],
      ['amanhã às 9h30', '25/12 09:30'],
      ['amanhã às 9:30', '25/12 09:30'],
      ['amanhã 9h30', '25/12 09:30'],
      ['amanhã às 09:05', '25/12 09:05'],
      ['amanhã às nove e meia', '25/12 09:30'],
      ['amanhã às nove e quinze', '25/12 09:15'],
      ['amanhã às nove e um quarto', '25/12 09:15'],
      ['amanhã às 9 horas', '25/12 09:00'],
      ['amanhã às 9 horas e 20 minutos', '25/12 09:20'],
      ['amanhã às 9 em ponto', '25/12 09:00'],
      ['amanhã às dez pras oito', '25/12 07:50'],
      ['amanhã às quinze para as dez', '25/12 09:45'],
      ['amanhã às vinte e uma e trinta', '25/12 21:30'],
      ['amanhã ao meio-dia', '25/12 12:00'],
      ['amanhã meio dia e meia', '25/12 12:30'],
      ['amanhã às 9 da manhã', '25/12 09:00'],
      ['amanhã às 9 da noite', '25/12 21:00'],
      ['amanhã às 2 da tarde', '25/12 14:00'],
      ['amanhã às 2 da manhã', '25/12 02:00'],
      ['amanhã lá pelas 10', '25/12 10:00'],
      ['amanhã por volta das 10h', '25/12 10:00'],
      ['amanhã umas 10 da manhã', '25/12 10:00'],
      ['amanhã de manhã às 10', '25/12 10:00'],
      ['amanhã às 7 da noite', '25/12 19:00'],
      ['amanhã às 19', '25/12 19:00'],
      ['amanhã às 24h', '26/12 00:00'],
      ['amanhã às 8 e 15 da noite', '25/12 20:15'],
      ['amanhã às 20 para as 3 da tarde', '25/12 14:40'],
      ['amanhã às 3 e 20', '25/12 15:20'],
      ['amanhã à uma', '25/12 13:00'],
      ['amanhã à uma e meia', '25/12 13:30'],
      ['amanhã às duas', '25/12 14:00'],
      ['amanhã às 12', '25/12 12:00'],
      ['amanhã as 9', '25/12 09:00'],
      ['amanha as 9h', '25/12 09:00'],
      ['amanhã pras 10', '25/12 10:00'],
      ['amanhã às oito horas da manhã', '25/12 08:00'],
      ['amanhã às 0h30', '25/12 00:30'],
      ['amanhã meia-noite e meia', '26/12 00:30'],
      ['amanhã às 5 da madrugada', '25/12 05:00'],
    ])
  })

  test('sem dizer o dia, é a próxima vez que faz sentido', () => {
    table([
      ['às 15h', '24/12 15:00'],
      ['às 13h', '25/12 13:00'],
      ['às 3', '24/12 15:00'],
      ['às 5', '24/12 17:00'],
      ['às 9', '24/12 21:00'],
      ['às 1', '25/12 13:00'],
      ['às 9 da manhã', '25/12 09:00'],
      ['às 8 da noite', '24/12 20:00'],
      ['meia-noite', '25/12 00:00'],
      ['ao meio-dia', '25/12 12:00'],
      ['quando der 3 horas', '24/12 15:00'],
      ['quando for 18h', '24/12 18:00'],
    ])
    // De manhã cedo, "às 9" ainda é de manhã.
    table([['às 9', '24/12 09:00'], ['às 5', '24/12 17:00']], 'lembrete', new Date(2026, 11, 24, 7, 30))
    // De madrugada, "às 5" é daqui a pouco.
    table([['às 5', '24/12 05:00']], 'lembrete', new Date(2026, 11, 24, 1, 30))
  })

  test('para acordar, a hora é a da manhã, menos num cochilo', () => {
    table(
      [
        ['às 7', '25/12 07:00'],
        ['às 7h', '25/12 07:00'],
        ['às 5', '24/12 17:00'],
        ['às 4', '24/12 16:00'],
        ['às sete e meia', '25/12 07:30'],
        ['amanhã às 4', '25/12 04:00'],
        ['às 6 da tarde', '24/12 18:00'],
        ['amanhã', '? hora'],
        ['amanhã cedo', '? hora'],
        ['todo dia', '? hora'],
        ['', '? quando'],
      ],
      'alarme',
    )
    table([['às 7', '25/12 07:00'], ['às 5', '25/12 05:00']], 'alarme', new Date(2026, 11, 24, 23, 0))
    // No meio da tarde, "às 6" é a manhã de amanhã. No fim dela, um cochilo.
    table([['às 6', '25/12 06:00']], 'alarme', new Date(2026, 11, 24, 15, 10))
    table([['às 6', '24/12 18:00'], ['às 6, às 6 e 10 e às 6 e 20', '24/12 18:00 | 24/12 18:10 | 24/12 18:20']], 'alarme', new Date(2026, 11, 24, 16, 50))
    table([['às 6, às 6 e 10 e às 6 e 20', '25/12 06:00 | 25/12 06:10 | 25/12 06:20'], ['às 13h30 e às 7', '24/12 13:30 | 25/12 07:00']], 'alarme', new Date(2026, 11, 24, 13, 0))
  })

  test('só um pedaço do dia: a hora é escolha dele, e isso fica marcado', () => {
    table([
      ['amanhã de manhã', '~25/12 09:00'],
      ['amanhã à tarde', '~25/12 15:00'],
      ['amanhã a tarde', '~25/12 15:00'],
      ['hoje à noite', '~24/12 20:00'],
      ['essa noite', '~24/12 20:00'],
      ['amanhã cedo', '~25/12 08:00'],
      ['amanhã', '~25/12 09:00'],
      ['no fim da tarde', '~24/12 18:00'],
      ['depois do almoço', '~25/12 14:00'],
      ['antes de dormir', '~24/12 22:00'],
      ['sexta de manhã', '~25/12 09:00'],
    ])
  })

  test('um pouco antes', () => {
    table([
      ['antes das 18h', '24/12 17:30'],
      ['10 minutos antes das 18h', '24/12 17:50'],
      ['uma hora antes da reunião das 18h', '24/12 17:00'],
      ['um dia antes do dia 30 às 10h', '29/12 10:00'],
    ])
  })
})

describe('o dia', () => {
  test('hoje, amanhã, dias da semana e semanas', () => {
    table([
      ['hoje às 18h', '24/12 18:00'],
      ['hoje às 10h', '? passou'],
      ['hoje às 10', '24/12 22:00'],
      ['depois de amanhã às 8', '26/12 08:00'],
      ['sexta às 10', '25/12 10:00'],
      ['sexta-feira às 10', '25/12 10:00'],
      ['na segunda às 8h', '28/12 08:00'],
      ['segunda que vem às 8h', '28/12 08:00'],
      ['próxima segunda às 8h', '28/12 08:00'],
      ['na quinta às 8h', '31/12 08:00'],
      ['sábado ao meio-dia', '26/12 12:00'],
      ['domingo às 20h', '27/12 20:00'],
      ['segunda da semana que vem às 9h', '28/12 09:00'],
      ['quarta da semana que vem às 9h', '30/12 09:00'],
      ['sexta agora às 10', '25/12 10:00'],
      ['nessa sexta às 10', '25/12 10:00'],
      ['sexta feira às 10', '25/12 10:00'],
      ['sexta, dia 25, às 10h', '25/12 10:00'],
      ['segunda dia 4 às 10h', '04/01/2027 10:00'],
      ['semana que vem', '~28/12 09:00'],
      ['no fim de semana', '~26/12 09:00'],
      ['mês que vem', '~01/01/2027 09:00'],
      ['ano que vem', '~01/01/2027 09:00'],
    ])
  })

  test('datas', () => {
    table([
      ['dia 30 às 10h', '30/12 10:00'],
      ['no dia 5 às 10h', '05/01/2027 10:00'],
      ['dia 24 às 18h', '24/12 18:00'],
      ['dia 24 às 9h', '24/01/2027 09:00'],
      ['dia 15 do mês que vem às 10h', '15/01/2027 10:00'],
      ['dia 31 às 9h', '31/12 09:00'],
      ['3 de janeiro às 9h', '03/01/2027 09:00'],
      ['no dia 3 de janeiro às 9h', '03/01/2027 09:00'],
      ['primeiro de março às 8h', '01/03/2027 08:00'],
      ['dia 1º de março às 8h', '01/03/2027 08:00'],
      ['15 de agosto de 2028 às 8h', '15/08/2028 08:00'],
      ['em 15/01 às 10h', '15/01/2027 10:00'],
      ['dia 5/1 às 10h', '05/01/2027 10:00'],
      ['15/01/2027 às 10h', '15/01/2027 10:00'],
      ['20/12/2026 às 10h', '? passou'],
      ['29 de fevereiro às 10h', '29/02/2028 10:00'],
      ['até o dia 5 às 10h', '05/01/2027 10:00'],
      ['no fim do mês', '~31/12 09:00'],
      ['no natal', '~25/12 09:00'],
      ['véspera de ano novo às 18h', '31/12 18:00'],
    ])
  })

  test('daqui a um tempo', () => {
    table([
      ['daqui a 10 minutos', '24/12 14:10'],
      ['daqui 10 min', '24/12 14:10'],
      ['daqui a dez minutos', '24/12 14:10'],
      ['daqui a dez minutinhos', '24/12 14:10'],
      ['em 20 minutos', '24/12 14:20'],
      ['daqui a meia hora', '24/12 14:30'],
      ['daqui a uma hora', '24/12 15:00'],
      ['daqui uma hora e meia', '24/12 15:30'],
      ['daqui a 1h30', '24/12 15:30'],
      ['daqui a duas horas e quinze minutos', '24/12 16:15'],
      ['daqui a uma hora e quinze', '24/12 15:15'],
      ['daqui a trinta e cinco minutos', '24/12 14:35'],
      ['daqui a um minuto e meio', '24/12 14:01:30'],
      ['daqui a 30 segundos', '24/12 14:00:30'],
      ['daqui a pouco', '24/12 14:10'],
      ['daqui a 3 dias', '~27/12 09:00'],
      ['daqui a 3 dias às 15h', '27/12 15:00'],
      ['daqui a duas semanas às 10h', '07/01/2027 10:00'],
      ['daqui a um mês', '~24/01/2027 09:00'],
      ['em 2 meses às 8h', '24/02/2027 08:00'],
      ['depois de 40 minutos', '24/12 14:40'],
    ])
  })

  test('o número colado na unidade', () => {
    table([
      ['daqui a 1h', '24/12 15:00'],
      ['em 10min', '24/12 14:10'],
      ['em 1h30', '24/12 15:30'],
      ['daqui a 1h 20min', '24/12 15:20'],
      ['a cada 2h', '24/12 16:00 a cada 2 horas'],
    ])
    table([['30s', '24/12 14:00:30'], ['1h20', '24/12 15:20'], ['pra 2h', '24/12 16:00']], 'timer')
  })

  test('num alarme, um número sozinho é a hora', () => {
    table([['7 horas', '25/12 07:00'], ['6 e meia', '25/12 06:30'], ['às 6', '25/12 06:00'], ['pra 15h', '24/12 15:00']], 'alarme')
  })

  test('a hora da outra oração não é a do aviso', () => {
    table([
      ['sair às 17h pra chegar às 18h', '24/12 17:00'],
      ['ligar pro João amanhã às 9 e perguntar se ele pode às 10', '25/12 09:00'],
      // Ninguém diz "sete e um" para 7h01.
      ['às 19h e um timer', '24/12 19:00'],
    ])
  })

  test('antes, contado de quem se repete ou de uma data', () => {
    table([
      ['toda segunda às 9, 10 minutos antes', '28/12 08:50 toda segunda às 8h50'],
      ['antes do dia 30 às 10', '29/12 10:00'],
      ['dia 30 às 10, um dia antes', '29/12 10:00'],
      // A véspera de sexta é hoje: falta a hora.
      ['antes de sexta', '? hora'],
    ])
  })

  test('o que já estava marcado completa o que se diz depois', () => {
    const base = new Date(2026, 11, 25, 20, 0)
    const after = (text: string) => readWhen(text, NOW, { kind: 'lembrete', base }).whens.map((w) => `${stamp(w.at)} ${w.repeat ? sayRepeat(w.repeat) : ''}`.trim())
    expect(after('todo dia')).toEqual(['24/12 20:00 todo dia às 20h'])
    expect(after('todo mês')).toEqual(['25/12 20:00 todo dia 25 às 20h'])
    expect(after('todo dia às 9')).toEqual(['25/12 09:00 todo dia às 9h'])
  })

  test('para adiar, um tempo solto vale', () => {
    expect(readDelay('20 minutos', NOW).after).toBe(20 * 60_000)
    expect(readDelay('mais meia hora', NOW).after).toBe(30 * 60_000)
    expect(readDelay('amanhã às 9', NOW).whens.map((w) => stamp(w.at))).toEqual(['25/12 09:00'])
  })

  test('mais de uma hora no mesmo pedido', () => {
    table([
      ['hoje às 15h e às 18h', '24/12 15:00 | 24/12 18:00'],
      ['amanhã às 8 e às 20h', '25/12 08:00 | 25/12 20:00'],
      ['amanhã e segunda às 9h', '25/12 09:00 | 28/12 09:00'],
      ['amanhã, sexta, às 9h', '25/12 09:00'],
    ])
  })

  test('sem data nenhuma, ele não inventa', () => {
    table([
      ['pagar a luz', '? quando'],
      ['comprar 3 pães', '? quando'],
      ['ligar para os 2 fornecedores', '? quando'],
      ['a segunda parte do curso', '? quando'],
      ['comprar o presente de natal', '? quando'],
      ['aproveitar a tarde', '? quando'],
      ['colocar 1/2 xícara de açúcar', '? quando'],
      ['fazer o almoço', '? quando'],
      ['hoje', '? hora'],
    ])
  })
})

describe('o que se repete', () => {
  test('dias, semanas, meses e intervalos', () => {
    table([
      ['todo dia às 8h', '25/12 08:00 todo dia às 8h'],
      ['todos os dias às 20h', '24/12 20:00 todo dia às 20h'],
      ['todo dia às 8h e às 20h', '24/12 20:00 todo dia às 8h e às 20h'],
      ['todo santo dia às 8h', '25/12 08:00 todo dia às 8h'],
      ['toda segunda às 9h', '28/12 09:00 toda segunda às 9h'],
      ['toda segunda e quarta às 9h', '28/12 09:00 toda segunda e quarta às 9h'],
      ['toda segunda, quarta e sexta às 9h', '25/12 09:00 toda segunda, quarta e sexta às 9h'],
      ['às terças e quintas às 19h', '24/12 19:00 toda terça e quinta às 19h'],
      ['todo sábado às 10h', '26/12 10:00 todo sábado às 10h'],
      ['de segunda a sexta às 7h', '25/12 07:00 de segunda a sexta às 7h'],
      ['dias úteis às 7h', '25/12 07:00 de segunda a sexta às 7h'],
      ['todo dia útil às 7h', '25/12 07:00 de segunda a sexta às 7h'],
      ['todo fim de semana às 10h', '26/12 10:00 todo sábado e domingo às 10h'],
      ['todo fim de mês às 10h', '31/12 10:00 todo dia 31 às 10h'],
      ['todo primeiro dia do mês às 10h', '01/01/2027 10:00 todo dia 1 às 10h'],
      ['de 8 em 8 horas a partir das 16h', '24/12 16:00 a cada 8 horas'],
      ['toda semana às 10h', '31/12 10:00 toda quinta às 10h'],
      ['toda manhã', '~25/12 09:00 todo dia às 9h'],
      ['toda sexta à meia-noite', '26/12 00:00 todo sábado às 0h'],
      ['toda noite às 22h', '24/12 22:00 todo dia às 22h'],
      ['todo dia 5 às 10h', '05/01/2027 10:00 todo dia 5 às 10h'],
      ['todo mês no dia 10', '~10/01/2027 09:00 todo dia 10 às 9h'],
      ['todo dia 31 às 9h', '31/12 09:00 todo dia 31 às 9h'],
      ['todo ano no dia 3 de março às 9h', '03/03/2027 09:00 todo ano, dia 3 de março, às 9h'],
      ['a cada 2 horas', '24/12 16:00 a cada 2 horas'],
      ['de 2 em 2 horas', '24/12 16:00 a cada 2 horas'],
      ['de hora em hora', '24/12 15:00 a cada hora'],
      ['a cada meia hora', '24/12 14:30 a cada 30 minutos'],
      ['a cada 45 minutos', '24/12 14:45 a cada 45 minutos'],
      ['dia sim dia não às 8h', '26/12 08:00 a cada 2 dias'],
      ['a cada 15 dias', '~08/01/2027 09:00 a cada 15 dias'],
    ])
  })

  test('a próxima vez e a última que passou', () => {
    const at = (r: Repeat, from: string, after: string) => stamp(nextTime(r, new Date(from), new Date(after)))
    const month: Repeat = { type: 'mes', day: 31, times: [540] }
    // Mês sem dia 31: avisa no último dia.
    expect(at(month, '2027-01-31T09:00', '2027-01-31T09:00')).toBe('28/02/2027 09:00')
    expect(at(month, '2027-01-31T09:00', '2027-02-28T09:00')).toBe('31/03/2027 09:00')
    const leap: Repeat = { type: 'ano', month: 1, day: 29, times: [540] }
    expect(at(leap, '2026-02-28T09:00', '2026-12-24T14:00')).toBe('28/02/2027 09:00')
    // Um intervalo conta a partir da vez marcada, e não de quando a pessoa respondeu.
    const step: Repeat = { type: 'intervalo', minutes: 120 }
    expect(at(step, '2026-12-24T08:00', '2026-12-24T14:35')).toBe('24/12 16:00')
    expect(at({ type: 'intervalo', minutes: 2 * 24 * 60 }, '2026-12-20T08:00', '2026-12-24T14:35')).toBe('26/12 08:00')
    expect(stamp(lastTime(step, new Date('2026-12-20T08:00'), new Date('2026-12-24T14:35')))).toBe('24/12 14:00')
    expect(stamp(lastTime({ type: 'semana', days: [0, 1, 2, 3, 4, 5, 6], times: [480] }, new Date('2026-12-20T08:00'), new Date('2026-12-24T14:35')))).toBe('24/12 08:00')
    expect(stamp(lastTime({ type: 'semana', days: [1], times: [480] }, new Date('2026-12-21T08:00'), new Date('2026-12-24T14:35')))).toBe('21/12 08:00')
  })
})

describe('o texto do lembrete', () => {
  /** O que sobra, e quando. */
  const split = (text: string, order: string | null = null) => {
    const from = order ? text.toLowerCase().indexOf(order) : 0
    const r = readWhen(text, NOW, { kind: 'lembrete', anchor: { from, to: from + (order?.length ?? 0) } })
    return `${r.rest} | ${r.missing ? `? ${r.missing}` : r.whens.map((w) => `${w.guessed ? '~' : ''}${stamp(w.at)}`).join(', ')}`
  }

  test('fica sem a data e a hora, e com o resto como foi dito', () => {
    const rows: [string, string][] = [
      ['pagar a luz amanhã às 9', 'pagar a luz | 25/12 09:00'],
      // O "de" que sobra é de quem lê o pedido inteiro.
      ['amanhã às 9 de pagar a luz', 'de pagar a luz | 25/12 09:00'],
      ['amanhã de pagar a luz às 9', 'de pagar a luz | 25/12 09:00'],
      ['pagar a luz, amanhã, às 9, por favor', 'pagar a luz | 25/12 09:00'],
      ['comprar pão e leite às 18h', 'comprar pão e leite | 24/12 18:00'],
      ['às 18h comprar pão e leite', 'comprar pão e leite | 24/12 18:00'],
      ['ligar pro João daqui a 20 minutos', 'ligar pro João | 24/12 14:20'],
      ['daqui a 20 minutos ligar pro João', 'ligar pro João | 24/12 14:20'],
      ['tirar o bolo do forno em 40 minutos', 'tirar o bolo do forno | 24/12 14:40'],
      ['tomar 2 comprimidos às 20h', 'tomar 2 comprimidos | 24/12 20:00'],
      ['levar as 3 caixas às 15h', 'levar as 3 caixas | 24/12 15:00'],
      ['estudar a segunda parte do curso amanhã às 19h', 'estudar a segunda parte do curso | 25/12 19:00'],
      ['dentista sexta às 10', 'dentista | 25/12 10:00'],
      ['comprar o presente de Natal amanhã', 'comprar o presente de Natal | ~25/12 09:00'],
      ['a reunião das 15h', 'a reunião | 24/12 15:00'],
      ['10 minutos antes da reunião das 15h', 'da reunião das 15h | 24/12 14:50'],
      ['mandar o relatório de janeiro até sexta às 17h', 'mandar o relatório de janeiro | 25/12 17:00'],
      ['ver o jogo do Brasil domingo às 16h', 'ver o jogo do Brasil | 27/12 16:00'],
      ['pagar o aluguel dia 5', 'pagar o aluguel | ~05/01/2027 09:00'],
      ['beber água', 'beber água | ? quando'],
    ]
    expect(rows.map(([text]) => `${text} → ${split(text)}`)).toEqual(rows.map(([text, expected]) => `${text} → ${expected}`))
  })

  test('a data encostada no pedido vale mais que a de dentro do texto', () => {
    const rows: [string, string, string][] = [
      ['amanhã às 8 me lembra da reunião das 15h', 'me lembra', 'me lembra da reunião das 15h | 25/12 08:00'],
      ['me lembra hoje às 18h de confirmar o jantar de sábado', 'me lembra', 'me lembra de confirmar o jantar de sábado | 24/12 18:00'],
      ['me lembra amanhã que tenho dentista na segunda', 'me lembra', 'me lembra que tenho dentista na segunda | ~25/12 09:00'],
    ]
    expect(rows.map(([text, order]) => `${text} → ${split(text, order)}`)).toEqual(rows.map(([text, , expected]) => `${text} → ${expected}`))
  })
})

describe('como ele diz', () => {
  test('o dia e a hora', () => {
    const say = (iso: string) => sayMoment(new Date(iso), NOW)
    expect(say('2026-12-24T18:00')).toBe('hoje às 18h')
    expect(say('2026-12-25T09:05')).toBe('amanhã às 9h05')
    expect(say('2026-12-26T12:00')).toBe('sábado, dia 26, ao meio-dia')
    expect(say('2026-12-28T01:00')).toBe('segunda-feira, dia 28, à 1h da madrugada')
    expect(say('2026-12-25T00:00')).toBe('hoje à meia-noite')
    expect(say('2027-01-05T09:00')).toBe('dia 5 de janeiro às 9h')
    expect(say('2028-08-15T09:00')).toBe('dia 15 de agosto de 2028 às 9h')
    expect(say('2026-12-23T09:00')).toBe('ontem às 9h')
  })

  test('e lê de volta o que ele mesmo escreve', () => {
    const wrong: string[] = []
    const check = (phrase: string, at: Date, repeat: Repeat | null) => {
      const got = readWhen(phrase, NOW, { kind: 'lembrete' })
      const [first] = got.whens
      if (got.whens.length !== 1 || got.rest || first?.at.getTime() !== at.getTime() || JSON.stringify(first.repeat) !== JSON.stringify(repeat)) wrong.push(`${phrase} → ${read(phrase)}`)
    }
    const times = [0, 30, 60, 5 * 60 + 5, 9 * 60, 12 * 60, 13 * 60 + 15, 23 * 60 + 59]
    for (let day = 1; day < 500; day += day < 40 ? 1 : 13) {
      for (const minutes of times) {
        const at = new Date(2026, 11, 24 + day, 0, minutes)
        check(sayMoment(at, NOW), at, null)
      }
    }
    for (const minutes of times) {
      const daily = [[0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [0, 6], [1], [6], [2, 4], [1, 3, 5]].map((days): Repeat => ({ type: 'semana', days, times: [minutes] }))
      const others: Repeat[] = [{ type: 'mes', day: 5, times: [minutes] }, { type: 'mes', day: 31, times: [minutes] }, { type: 'ano', month: 2, day: 3, times: [minutes] }]
      for (const repeat of [...daily, ...others]) check(sayRepeat(repeat), nextTime(repeat, NOW, NOW), repeat)
    }
    for (const minutes of [30, 45, 60, 120, 480]) check(sayRepeat({ type: 'intervalo', minutes }), new Date(NOW.getTime() + minutes * 60_000), { type: 'intervalo', minutes })
    expect(wrong).toEqual([])
  })

  test('uma duração', () => {
    expect([1000, 45_000, 60_000, 90_000, 600_000, 3_600_000, 5_400_000, 9_060_000, 172_800_000].map(sayDuration)).toEqual([
      '1 segundo',
      '45 segundos',
      '1 minuto',
      '1 min e 30 s',
      '10 minutos',
      '1 hora',
      '1 hora e 30 minutos',
      '2 horas e 31 minutos',
      '2 dias',
    ])
  })
})

describe('a hora marcada, escrita para mudar', () => {
  test('o que a tela escreve, ele entende de volta igual', () => {
    const from = new Date('2026-12-24T14:00:00')
    const phrases = [
      'hoje às 18h', 'amanhã às 9h30', 'sexta às 15h', 'sábado ao meio-dia', 'dia 5 de janeiro às 7h', 'dia 31 às 23h59', 'amanhã às 3h da madrugada', 'amanhã à meia-noite', 'amanhã à 1h da madrugada',
      'todo dia às 8h', 'todo dia às 8h e às 20h', 'de segunda a sexta às 7h', 'toda segunda às 9h', 'toda terça e quinta às 19h15', 'todo sábado às 10h', 'todo dia 5 às 9h',
      'todo ano, dia 10 de março, às 9h', 'a cada 2 horas', 'a cada 30 minutos', 'a cada 2 dias às 8h', 'a cada 2 semanas às 10h',
    ]
    for (const phrase of phrases) {
      const first = readWhen(phrase, from, { kind: 'lembrete' }).whens[0]
      if (!first) throw new Error(`não entendeu: ${phrase}`)
      const written = whenPhrase({ dueAt: first.at.toISOString(), snoozedTo: null, repeat: first.repeat }, from)
      const again = readWhen(written, from, { kind: 'lembrete' })
      expect([phrase, written, again.rest, again.whens.map((w) => [w.at.toISOString(), w.repeat])]).toEqual([phrase, written, '', [[first.at.toISOString(), first.repeat]]])
    }
  })
})
