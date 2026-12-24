import { describe, expect, test } from 'bun:test'
import { cardinal, inWords } from '../server/voz/numeros'

// O que a voz recebe. Na tela continuam os algarismos.

const table = (name: string, rows: [string, string][]) =>
  test(name, () => {
    expect(rows.map(([said]) => [said, inWords(said)])).toEqual(rows)
  })

describe('números por extenso', () => {
  test('o número sozinho', () => {
    const rows: [number, string][] = [
      [0, 'zero'],
      [16, 'dezesseis'],
      [21, 'vinte e um'],
      [100, 'cem'],
      [101, 'cento e um'],
      [342, 'trezentos e quarenta e dois'],
      [1000, 'mil'],
      [1100, 'mil e cem'],
      [1500, 'mil e quinhentos'],
      [1234, 'mil duzentos e trinta e quatro'],
      [2026, 'dois mil e vinte e seis'],
      [10_000, 'dez mil'],
      [200_000, 'duzentos mil'],
      [1_000_000, 'um milhão'],
      [1_200_000, 'um milhão e duzentos mil'],
      [2_345_678, 'dois milhões trezentos e quarenta e cinco mil seiscentos e setenta e oito'],
      [1_000_000_000, 'um bilhão'],
    ]
    expect(rows.map(([n]) => [n, cardinal(n)])).toEqual(rows)
  })

  table('horas', [
    ['São 7h.', 'São sete horas.'],
    ['São 9h30. Você pediu para eu avisar.', 'São nove e meia. Você pediu para eu avisar.'],
    ['É 1h15.', 'É uma e quinze.'],
    ['São 22h05.', 'São vinte e duas e cinco.'],
    ['Anotado para hoje às 14h20: ligar pro João.', 'Anotado para hoje às quatorze e vinte: ligar pro João.'],
    ['todo dia às 8h', 'todo dia às oito horas'],
    ['Das 9:00 às 18:30', 'Das nove horas às dezoito e meia'],
    ['Fica pronto em 2h30.', 'Fica pronto em duas horas e trinta minutos.'],
    ['à 1h da madrugada', 'à uma hora da madrugada'],
    ['às 0h15', 'às zero hora e quinze'],
    ['Marquei para as 10 e para as 2.', 'Marquei para as dez e para as duas.'],
    ['Faltam 6 min e 20 s: macarrão.', 'Faltam seis minutos e vinte segundos: macarrão.'],
    ['Faltam 1 min.', 'Faltam um minuto.'],
  ])

  table('datas', [
    ['A reunião é dia 26 de dezembro.', 'A reunião é dia vinte e seis de dezembro.'],
    ['Dia 1 de janeiro às 15h: reunião.', 'Dia primeiro de janeiro às quinze horas: reunião.'],
    ['Vence em 05/01/2027.', 'Vence em cinco de janeiro de dois mil e vinte e sete.'],
    ['até 31/12', 'até trinta e um de dezembro'],
    ['dia 1/5', 'dia primeiro de maio'],
    ['Atende 24/7.', 'Atende vinte e quatro horas por dia.'],
  ])

  table('dinheiro e porcentagem', [
    ['Custa R$ 10.000 e rende 30% ao ano', 'Custa dez mil reais e rende trinta por cento ao ano'],
    ['Cobre R$ 1.500.', 'Cobre mil e quinhentos reais.'],
    ['São R$ 2,50 cada, ou R$ 1', 'São dois reais e cinquenta centavos cada, ou um real'],
    ['R$ 0,99', 'noventa e nove centavos'],
    ['Fatura R$ 10 mil por mês', 'Fatura dez mil reais por mês'],
    ['um mercado de R$ 2,5 milhões', 'um mercado de dois vírgula cinco milhões de reais'],
    ['US$ 20/mês', 'vinte dólares por mês'],
    ['cresceu 12,5%', 'cresceu doze vírgula cinco por cento'],
    ['de R$ 50 a R$ 100', 'de cinquenta reais a cem reais'],
    ['1.500 reais', 'mil e quinhentos reais'],
    ['3,50 reais', 'três reais e cinquenta centavos'],
  ])

  table('concorda com o que vem depois', [
    ['2 lojas e 2 clientes', 'duas lojas e dois clientes'],
    ['1 hora, 1 dia', 'uma hora, um dia'],
    ['21 pessoas em 2 semanas', 'vinte e uma pessoas em duas semanas'],
    ['200 mil pessoas', 'duzentas mil pessoas'],
    ['2 opções, 2 reuniões e 2 mensagens', 'duas opções, duas reuniões e duas mensagens'],
    ['2 problemas em 2 dias', 'dois problemas em dois dias'],
    ['de 2 a 3 lojas', 'de duas a três lojas'],
    ['2-3 lojas', 'duas a três lojas'],
    ['2 grandes lojas', 'duas grandes lojas'],
    ['2 lembretes, 2 vezes', 'dois lembretes, duas vezes'],
    ['2 milhões de pessoas', 'dois milhões de pessoas'],
    ['os 2 da lista', 'os dois da lista'],
    ['2 cartões', 'dois cartões'],
  ])

  table('medidas, ordem e o resto', [
    ['16 GB de memória', 'dezesseis gigas de memória'],
    ['uma sala de 40 m²', 'uma sala de quarenta metros quadrados'],
    ['1,5 km', 'um vírgula cinco quilômetro'],
    ['corre a 80 km/h', 'corre a oitenta quilômetros por hora'],
    ['25°C', 'vinte e cinco graus'],
    ['o 1º lugar e a 2ª opção', 'o primeiro lugar e a segunda opção'],
    ['vende 3x mais', 'vende três vezes mais'],
    ['2x mais', 'duas vezes mais'],
    ['10k por mês', 'dez mil por mês'],
    ['modelo 3.5', 'modelo três ponto cinco'],
    ['3,05', 'três vírgula zero cinco'],
    ['Um arquivo MP3 em 4K', 'Um arquivo MP três em quatro K'],
    ['ligue 11987654321', 'ligue um um nove oito sete seis cinco quatro três dois um'],
    ['1: vender', 'um: vender'],
    ['cerca de 1/3 deles', 'cerca de um terço deles'],
    ['caiu -5%, subiu +10', 'caiu menos cinco por cento, subiu mais dez'],
    ['nº 5, #1', 'número cinco, número um'],
    ['Sem número nenhum.', 'Sem número nenhum.'],
  ])
})
