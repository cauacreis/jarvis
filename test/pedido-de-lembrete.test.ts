import { describe, expect, test } from 'bun:test'
import type { Step } from '../server/desktop/ordens'
import { fold } from '../server/desktop/texto'
import { asksForReminder, AT_REST, corrected, type Pending, reminderSteps, type Situation } from '../server/lembretes/pedido'

// O pedido inteiro, como se fala. O relógio está parado numa quinta-feira, 24/12/2026, às 14h.

const BASE: Situation = { ...AT_REST, quick: true, assistantName: 'Jarvis', now: new Date(2026, 11, 24, 14, 0) }

function show({ tool, args }: Step): string {
  const a = args as Record<string, string | boolean | string[] | undefined>
  if (tool === 'criar_lembrete') return `${a.oferecer ? 'oferecer ' : ''}${a.tipo} [${a.isto ? 'isto' : a.texto}] ${a.evento ? 'evento' : a.quando || '?'}`
  if (tool !== 'lembretes') return tool
  return [a.fazer, a.todos && 'todos', a.ultimo && 'último', a.proximo && 'próximo', a.tipo, a.ids && `(${(a.ids as string[]).join(',')})`, a.qual !== undefined && `[${a.qual}]`, a.texto && `= ${a.texto}`, a.quando && `@ ${a.quando}`].filter(Boolean).join(' ')
}
/** "lembrete [pagar a luz] amanhã às 9", "cancelar alarme [das 7]", ou "-". Dois pedidos vêm com um "+" no meio. */
const read = (text: string, s: Partial<Situation> = {}) => reminderSteps(text, { ...BASE, ...s })?.map(show).join(' + ') ?? '-'
function table(rows: [string, string][], s: Partial<Situation> = {}) {
  expect(rows.map(([text]) => `${text} → ${read(text, s)}`)).toEqual(rows.map(([text, expected]) => `${text} → ${expected}`))
}

describe('criar', () => {
  test('lembretes', () => {
    table([
      ['me lembra de pagar a luz amanhã às 9', 'lembrete [pagar a luz] amanhã às 9'],
      ['Jarvis, me lembra de pagar a luz amanhã às 9.', 'lembrete [pagar a luz] amanhã às 9'],
      ['me lembra amanhã às 9 de pagar a luz', 'lembrete [pagar a luz] amanhã às 9'],
      ['amanhã às 9 me lembra de pagar a luz', 'lembrete [pagar a luz] amanhã às 9'],
      ['me lembre de ligar pro João daqui a 20 minutos, por favor', 'lembrete [ligar pro João] daqui a 20 minutos'],
      ['pode me lembrar de comprar pão às 18h?', 'lembrete [comprar pão] às 18h'],
      ['você pode me lembrar de comprar pão às 18h?', 'lembrete [comprar pão] às 18h'],
      ['quero que você me lembre de comprar pão e leite às 18h', 'lembrete [comprar pão e leite] às 18h'],
      ['não me deixa esquecer da consulta sexta às 10', 'lembrete [consulta] sexta às 10'],
      ['não me deixa perder a reunião das 15h', 'lembrete [a reunião] das 15h'],
      ['me lembra que eu tenho dentista sexta às 10', 'lembrete [dentista] sexta às 10'],
      ['me lembra que eu tenho que entregar o trabalho na segunda', 'lembrete [entregar o trabalho] na segunda'],
      ['me lembra que o João chega às 15h', 'lembrete [o João chega] às 15h'],
      ['me lembra que amanhã é aniversário da Ana', 'lembrete [aniversário da Ana] amanhã'],
      ['me lembra às 15h', 'lembrete [] às 15h'],
      ['me lembra de tomar o remédio de 8 em 8 horas', 'lembrete [tomar o remédio] de 8 em 8 horas'],
      ['todo dia às 8h me lembra de tomar o remédio', 'lembrete [tomar o remédio] todo dia às 8h'],
      ['me lembra de levar o lixo toda terça e quinta às 19h', 'lembrete [levar o lixo] toda terça e quinta às 19h'],
      ['cria um lembrete pra pagar o aluguel todo dia 5', 'lembrete [pagar o aluguel] todo dia 5'],
      ['cria um lembrete para amanhã às 10: reunião com o fornecedor', 'lembrete [reunião com o fornecedor] para amanhã às 10'],
      ['põe um lembrete aí de beber água a cada 2 horas', 'lembrete [beber água] a cada 2 horas'],
      ['lembrete: pagar a luz amanhã às 9', 'lembrete [pagar a luz] amanhã às 9'],
      ['me lembra disso amanhã às 9', 'lembrete [isto] amanhã às 9'],
      ['me lembra dessa ideia semana que vem', 'lembrete [isto] semana que vem'],
      ['me lembra de comprar o presente de natal amanhã', 'lembrete [comprar o presente de natal] amanhã'],
      ['me lembra as 9 de pagar a luz', 'lembrete [pagar a luz] as 9'],
      ['lembra de pagar a luz amanha as 9', 'lembrete [pagar a luz] amanha as 9'],
    ])
  })

  test('pergunta do próximo e do que está ligado', () => {
    table([
      ['qual é o próximo lembrete?', 'listar próximo lembrete'],
      ['qual o próximo alarme?', 'listar próximo alarme'],
      ['o alarme tá marcado?', 'listar alarme'],
      ['meu alarme ainda está ligado?', 'listar alarme'],
      ['que horas o alarme toca?', 'listar alarme'],
    ])
  })

  test('perguntar o que é um alarme é conversa', () => {
    for (const text of ['o que é um timer?', 'Jarvis, o que significa alarme falso?', 'pra que serve um cronômetro?', 'como funciona um alarme de carro?']) expect([text, asksForReminder(text)]).toEqual([text, false])
    for (const text of ['esquece de vez aquele alarme besta da luz', 'já resolvi aquele lembrete do banco', 'como faço pra cancelar esse lembrete?']) expect([text, asksForReminder(text)]).toEqual([text, true])
  })

  test('sem dizer "me lembra"', () => {
    table([
      ['não quero esquecer de regar as plantas toda segunda e quinta de manhã', 'lembrete [regar as plantas] toda segunda e quinta de manhã'],
      ['não posso esquecer da reunião amanhã às 15h', 'lembrete [reunião] amanhã às 15h'],
      ['bota pra eu tomar vitamina todo dia às 13h', 'lembrete [tomar vitamina] todo dia às 13h'],
      ['coloca aí pra mim tomar o remédio às 8', 'lembrete [tomar o remédio] às 8'],
      ['me fala pra tomar água daqui a 20 minutos', 'timer [tomar água] daqui a 20 minutos'],
      ['daqui a 10 minutos fala pra eu desligar o forno', 'timer [desligar o forno] daqui a 10 minutos'],
      ['me manda um aviso às 15h pra buscar a Ana', 'lembrete [buscar a Ana] às 15h'],
      ['quero ser lembrado de pagar a luz amanhã às 9', 'lembrete [pagar a luz] amanhã às 9'],
      ['quero ser acordado às 7', 'alarme [] às 7'],
      ['agenda um lembrete amanhã às 9 pagar a luz', 'lembrete [pagar a luz] amanhã às 9'],
      ['anota aí que amanhã às 9 eu tenho dentista', 'oferecer lembrete [dentista] amanhã às 9 1 hora antes'],
      // Sem hora, estas são outra coisa.
      ['bota pra eu ouvir uma música', '-'],
      ['me fala pra abrir uma empresa', '-'],
      ['fala pra Ana ligar às 10', '-'],
      ['anota que o cliente quer azul', '-'],
    ])
    table([['não quero esquecer de ver os custos amanhã', '-'], ['bota pra eu pensar amanhã às 9', '-'], ['o cliente quer ser avisado às 10', '-']], { quick: false })
  })

  test('o assunto pode vir antes', () => {
    table([
      ['tenho dentista sexta às 10, me lembra', 'lembrete [dentista] sexta às 10'],
      ['reunião com o João amanhã às 15h, me lembra 10 minutos antes', 'lembrete [reunião com o João] amanhã às 15h 10 minutos antes'],
      ['a conta de luz vence dia 5, me lembra um dia antes', 'lembrete [a conta de luz vence] dia 5 um dia antes'],
      ['preciso pagar a luz amanhã. Me lembra disso', 'lembrete [pagar a luz] amanhã'],
      ['dentista sexta às 10 me avisa', 'lembrete [dentista] sexta às 10'],
    ])
  })

  test('alarmes e timers', () => {
    table([
      ['me acorda às 7', 'alarme [] às 7'],
      ['me acorda amanhã às sete e meia', 'alarme [] amanhã às sete e meia'],
      ['preciso acordar às 6 da manhã', 'alarme [] às 6 da manhã'],
      ['põe um alarme pras 7', 'alarme [] pras 7'],
      ['coloca o despertador para as 6h30', 'alarme [] para as 6h30'],
      ['cria um alarme todo dia útil às 7h', 'alarme [] todo dia útil às 7h'],
      ['alarme às 7', 'alarme [] às 7'],
      ['põe um alarme pra daqui a 10 minutos', 'timer [] pra daqui a 10 minutos'],
      ['timer de 10 minutos', 'timer [] de 10 minutos'],
      ['cria um timer de 5 minutos', 'timer [] de 5 minutos'],
      ['coloca um timer de uma hora e meia', 'timer [] de uma hora e meia'],
      ['bota 10 minutos no timer', 'timer [] de 10 minutos'],
      ['timer 10', 'timer [] 10 minutos'],
      ['timer de 5 pro ovo', 'timer [ovo] de 5 minutos'],
      ['desperta às 7', 'alarme [] às 7'],
      ['bota pra tocar em 20 minutos', 'timer [] em 20 minutos'],
      ['amanhã tenho prova às 8, me acorda 6 e meia', 'alarme [prova] 25/12/2026 6 e meia'],
      ['timer de 10 minutos pro bolo', 'timer [bolo] de 10 minutos'],
      ['timer do macarrão de 8 minutos', 'timer [macarrão] de 8 minutos'],
      ['marca 25 minutos', 'timer [] 25 minutos'],
      ['conta 30 segundos', 'timer [] 30 segundos'],
      ['cronometra 5 minutos aí', 'timer [] 5 minutos'],
      ['me avisa em 20 minutos', 'timer [] em 20 minutos'],
      ['me avisa daqui a meia hora pra tirar o bolo', 'timer [tirar o bolo] daqui a meia hora'],
      ['daqui a 10 minutos me chama', 'timer [] daqui a 10 minutos'],
      ['me avisa às 15h', 'lembrete [] às 15h'],
      ['me avisa quando der 3 horas', 'lembrete [] quando der 3 horas'],
      ['timer pras 15h', 'alarme [] pras 15h'],
    ])
  })

  test('sem dizer quando, ele pergunta', () => {
    table([
      ['me lembra de comprar pão', 'lembrete [comprar pão] ?'],
      ['me lembra', 'lembrete [] ?'],
      ['cria um lembrete', 'lembrete [] ?'],
      ['me acorda', 'alarme [] ?'],
      ['cria um timer', 'timer [] ?'],
      ['me lembra de ligar pra minha mãe hoje', 'lembrete [ligar pra minha mãe] hoje'],
      ['me avisa quando o download terminar', 'lembrete [quando o download terminar] evento'],
      ['me lembra quando eu chegar em casa', 'lembrete [quando eu chegar em casa] evento'],
      ['me avisa se chover', 'lembrete [se chover] evento'],
    ])
  })

  test('o que parece, mas não é um lembrete', () => {
    table([
      ['me lembra o nome da capital da Austrália', '-'],
      ['me lembra o que eu falei ontem', '-'],
      ['me lembra quando é o Natal', '-'],
      ['me lembra qual era o preço', '-'],
      ['me lembra como se faz arroz', '-'],
      ['me chama de chefe', '-'],
      ['que horas são?', '-'],
      ['abre o Spotify', '-'],
      ['pesquisa sobre alarme residencial', '-'],
      ['o que é um timer?', '-'],
      ['cancela o desligamento', '-'],
      ['aumenta o volume', '-'],
      ['mais 10', '-'],
      ['às 10', '-'],
      ['liga a música', '-'],
      ['abre o relógio', '-'],
      ['para a música', '-'],
      ['qual a capital da França?', '-'],
      ['manda mensagem pro João às 10', '-'],
      ['não precisa me avisar de nada não', 'cancelar [de nada não]'],
    ])
  })
})

describe('numa conversa sobre uma ideia', () => {
  const talk = { quick: false }
  test('vale o pedido claro, com data', () => {
    table(
      [
        ['me lembra amanhã às 10 de ligar pro contador', 'lembrete [ligar pro contador] amanhã às 10'],
        ['Jarvis, me lembra de ligar pro contador amanhã', 'lembrete [ligar pro contador] amanhã'],
        ['me lembra de ligar pro contador', 'lembrete [ligar pro contador] ?'],
        ['me lembra disso semana que vem', 'lembrete [isto] semana que vem'],
        ['tenho reunião com o sócio amanhã às 15h, me lembra uma hora antes', 'lembrete [reunião com o sócio] amanhã às 15h uma hora antes'],
        ['cria um lembrete pra eu pagar o MEI dia 20', 'lembrete [pagar o MEI] dia 20'],
        ['me avisa em 25 minutos', 'timer [] em 25 minutos'],
        ['quais são os meus lembretes?', 'listar'],
        ['cancela o lembrete do contador', 'cancelar lembrete [do contador]'],
      ],
      talk,
    )
  })
  test('e o que é sobre a ideia continua sendo conversa', () => {
    table(
      [
        ['cria um lembrete pro cliente todo dia às 9', '-'],
        ['coloca um alarme no app que toca às 8h', '-'],
        ['alarme residencial dá dinheiro?', '-'],
        ['meu chefe me avisa às 10 da manhã toda segunda', '-'],
        ['o cliente me chama amanhã às 10', '-'],
        ['um timer de 10 minutos por sessão', '-'],
        ['me lembra o que a gente decidiu', '-'],
        ['me avisa se eu estiver viajando na ideia', '-'],
        ['me lembra aquela cafeteria do centro', '-'],
        ['me lembra de quando a gente falou de preço', '-'],
        ['o app manda lembretes todo dia às 8h', '-'],
        ['quero acordar às 5h pra trabalhar na ideia', '-'],
        ['lembrete por push é melhor que e-mail?', '-'],
        ['ok', '-'],
        ['adia a reunião pra sexta', '-'],
        ['pronto', '-'],
        ['às 10', '-'],
      ],
      { ...talk, ringing: ['lembrete'] },
    )
  })
})

describe('o que já está marcado', () => {
  test('ver', () => {
    table([
      ['quais são meus lembretes?', 'listar'],
      ['meus lembretes', 'listar'],
      ['lembretes', 'listar'],
      ['me mostra os lembretes', 'listar'],
      ['tenho algum lembrete pra amanhã?', 'listar lembrete [pra amanhã]'],
      ['quais lembretes eu tenho hoje?', 'listar [hoje]'],
      ['tem alarme pra amanhã?', 'listar alarme [pra amanhã]'],
      ['quais alarmes estão ligados?', 'listar alarme'],
      ['o que você vai me lembrar amanhã?', 'listar [amanhã]'],
      ['que horas toca o alarme?', 'listar alarme'],
      ['quanto falta pro timer?', 'listar timer'],
      ['quanto tempo falta no timer do bolo?', 'listar timer [do bolo]'],
      ['quando é o próximo lembrete?', 'listar próximo lembrete'],
    ])
  })

  test('cancelar, adiar e mudar', () => {
    table([
      ['cancela o lembrete da luz', 'cancelar lembrete [da luz]'],
      ['cancela o alarme das 7', 'cancelar alarme [das 7]'],
      ['apaga o lembrete de amanhã', 'cancelar lembrete [de amanhã]'],
      ['desliga o alarme', 'cancelar alarme'],
      ['para o timer', 'cancelar timer'],
      ['cancela todos os lembretes', 'cancelar todos'],
      ['apaga meus alarmes', 'cancelar todos alarme'],
      ['não precisa mais me lembrar da luz', 'cancelar [da luz]'],
      ['adia o lembrete da luz pra amanhã às 10', 'adiar lembrete [da luz] @ pra amanhã às 10'],
      ['adia o alarme 10 minutos', 'adiar alarme @ 10 minutos'],
      ['adia o lembrete da luz mais meia hora', 'adiar lembrete [da luz] @ mais meia hora'],
      ['muda o alarme das 10 pras 8', 'mudar alarme [das 10] @ pras 8'],
      ['muda o alarme pras 8', 'mudar alarme @ pras 8'],
      ['muda o alarme das 7 pras 8', 'mudar alarme [das 7] @ pras 8'],
      ['passa o lembrete de ligar pra Ana pra sexta às 10', 'mudar lembrete [de ligar pra Ana] @ pra sexta às 10'],
    ])
  })

  test('responder ao que está tocando', () => {
    table(
      [
        ['ok', 'feito'],
        ['tá bom, obrigado', 'feito'],
        ['já paguei', 'feito'],
        ['Jarvis, para', 'feito'],
        ['pode parar', 'feito'],
        ['mais 10 minutos', 'adiar @ mais 10 minutos'],
        ['só mais cinco minutos', 'adiar @ mais cinco minutos'],
        ['me lembra de novo em meia hora', 'adiar @ em meia hora'],
        ['daqui a 15 minutos', 'adiar @ daqui a 15 minutos'],
        ['amanhã às 9', 'adiar @ amanhã às 9'],
        ['soneca', 'adiar'],
        ['adia', 'adiar'],
        ['adia pra amanhã', 'adiar @ pra amanhã'],
        ['mais tarde', 'adiar'],
        // Um pedido novo continua sendo um pedido novo.
        ['me lembra de pagar a água amanhã às 9', 'lembrete [pagar a água] amanhã às 9'],
        ['abre o Spotify', '-'],
        ['timer de 5 minutos', 'timer [] de 5 minutos'],
        // Com um lembrete na tela, o alarme é outra coisa.
        ['me acorda amanhã às 7', 'alarme [] amanhã às 7'],
        ['desliga o alarme', 'cancelar alarme'],
      ],
      { ringing: ['lembrete'] },
    )
    table([['me acorda às 8', 'adiar @ às 8'], ['desliga o alarme', 'feito alarme'], ['me acorda em 10 minutos', 'adiar @ em 10 minutos']], { ringing: ['alarme'] })
  })

  test('corrigir o que acabou de ser marcado', () => {
    table(
      [
        ['às 10', 'mudar último @ às 10'],
        ['não, às 10', 'mudar último @ às 10'],
        ['melhor na sexta', 'mudar último @ na sexta'],
        ['muda pra depois de amanhã às 8', 'mudar último @ pra depois de amanhã às 8'],
        ['cancela', 'cancelar último'],
        ['deixa pra lá', 'cancelar último'],
        ['todo mês', 'mudar último @ todo mês'],
        ['não, é a água', 'mudar último = a água'],
        ['na verdade é o gás às 11', 'mudar último = o gás @ às 11'],
        ['e me lembra um dia antes também', 'lembrete [pagar a luz] amanhã às 9h um dia antes'],
        ['obrigado', '-'],
        ['não, obrigado', '-'],
        ['me dá 10 minutos', '-'],
        ['qual a capital da França?', '-'],
      ],
      { made: [{ kind: 'lembrete', text: 'pagar a luz', when: 'amanhã às 9h' }] },
    )
    // "Me lembra amanhã às 9", sem dizer de quê.
    table([['de pagar a luz', 'mudar último = pagar a luz'], ['pagar a luz', 'mudar último = pagar a luz'], ['que horas são?', '-'], ['abre o Spotify', '-']], {
      made: [{ kind: 'lembrete', text: '', when: 'amanhã às 9h' }],
    })
  })

  test('no conserto, o que não mudou continua', () => {
    const rows: [string, string, string][] = [
      ['pagar a luz', 'a água', 'pagar a água'],
      ['ligar pra Ana', 'pro João', 'ligar pro João'],
      ['falar com a Ana', 'com o Pedro', 'falar com o Pedro'],
      ['pagar a luz', 'comprar pão', 'comprar pão'],
      ['reunião', 'o dentista', 'dentista'],
      ['', 'a água', 'a água'],
      ['levar o carro na oficina', 'a moto', 'levar a moto na oficina'],
      ['mandar o contrato pro João', 'a proposta', 'mandar a proposta pro João'],
      ['mandar o contrato pro João', 'pra Maria', 'mandar o contrato pra Maria'],
      ['ligar pro João', 'a Maria', 'ligar pra Maria'],
      ['falar com a Ana sobre o contrato', 'o Pedro', 'falar com o Pedro sobre o contrato'],
      ['ir ao médico', 'o dentista', 'ir ao dentista'],
      ['ir ao médico', 'a farmácia', 'ir à farmácia'],
      ['ir à farmácia', 'o mercado', 'ir ao mercado'],
      ['levar a Ana ao médico', 'o João', 'levar o João ao médico'],
    ]
    expect(rows.map(([old, said]) => corrected(old, said))).toEqual(rows.map((r) => r[2]))
  })

  // Sem a palavra "lembrete", só vale o que está mesmo marcado: senão, "muda a luz" é outra coisa.
  const marked = (which: string) => /(?:luz|dentista|reuniao)$/.test(fold(which))
  test('pelo assunto, sem dizer "lembrete"', () => {
    table(
      [
        ['muda o da luz pra 10h', 'mudar [o da luz] @ pra 10h'],
        ['adia a reunião pra sexta', 'adiar [a reunião] @ pra sexta'],
        ['adia a reunião uma hora', 'adiar [a reunião] @ uma hora'],
        ['cancela a reunião', 'cancelar [a reunião]'],
        ['desmarca o dentista', 'cancelar [o dentista]'],
        ['quando é o dentista?', 'listar [o dentista]'],
        ['quanto falta pra reunião?', 'listar [reunião]'],
        ['já paguei a luz', 'feito [pagar a luz]'],
        ['muda o do cinema pra sexta às 20h', 'mudar [o do cinema] @ pra sexta às 20h'],
        ['já falei com o João', '-'],
        ['apaga a luz', '-'],
        ['muda o volume pra 10', '-'],
        ['quanto falta pro natal?', '-'],
        ['quanto falta?', '-'],
      ],
      { marked },
    )
    table([['quanto falta?', 'listar timer'], ['falta muito?', 'listar timer'], ['mais 5 minutos no timer', 'adiar timer @ mais 5 minutos']], { timing: true })
    table([['apaga todos', 'cancelar todos'], ['cancela tudo', 'cancelar todos']], { justShown: true })
    table([['cancela tudo', '-'], ['adia a reunião pra sexta', '-']])
  })

  test('o que tem num dia', () => {
    table([
      ['o que eu tenho amanhã?', 'listar [amanhã]'],
      ['tem alguma coisa marcada pra sábado?', 'listar [pra sábado]'],
      ['o que tem pra comer hoje?', '-'],
      ['marca dentista sexta às 10', 'lembrete [dentista] sexta às 10'],
      ['marca uma reunião com a Ana', '-'],
    ])
  })
})

describe('mais de um pedido na mesma frase', () => {
  test('cada um com a sua hora', () => {
    table([
      ['me lembra de pagar a luz amanhã às 9 e de ligar pro João às 10', 'lembrete [pagar a luz] amanhã às 9 + lembrete [ligar pro João] amanhã às 10'],
      ['me lembra de pagar a luz amanhã às 9, ligar pro João às 10 e comprar pão às 11', 'lembrete [pagar a luz] amanhã às 9 + lembrete [ligar pro João] amanhã às 10 + lembrete [comprar pão] amanhã às 11'],
      ['me lembra de pagar a luz amanhã às 9 e a água às 10', 'lembrete [pagar a luz] amanhã às 9 + lembrete [pagar a água] amanhã às 10'],
      ['me lembra amanhã às 9 de pagar a luz e às 10 de ligar pro João', 'lembrete [pagar a luz] amanhã às 9 + lembrete [ligar pro João] amanhã às 10'],
      ['me lembra de mandar parabéns pra Ana às 17h e pro Pedro às 18h', 'lembrete [mandar parabéns pra Ana] às 17h + lembrete [mandar parabéns pro Pedro] 24/12/2026 às 18h'],
      ['me lembra todo dia às 8 de tomar o remédio e às 10 de passear com o cachorro', 'lembrete [tomar o remédio] todo dia às 8 + lembrete [passear com o cachorro] todo dia às 10'],
      ['me lembra de beber água a cada 2 horas e de alongar às 5', 'lembrete [beber água] a cada 2 horas + lembrete [alongar] às 5'],
      ['me lembra da luz amanhã às 9 e me avisa do gás também', 'lembrete [luz] amanhã às 9 + lembrete [gás] amanhã às 9'],
      ['me lembra da reunião amanhã às 15h e 10 minutos antes também', 'lembrete [reunião] amanhã às 15h + lembrete [reunião] amanhã às 15h 10 minutos antes'],
      ['me acorda às 7 e me lembra de levar o guarda-chuva às 8', 'alarme [] às 7 + lembrete [levar o guarda-chuva] 25/12/2026 às 8'],
      ['põe um alarme pras 6 e outro pras 6 e 15', 'alarme [] pras 6 + alarme [] 25/12/2026 pras 6 e 15'],
      ['bota um timer de 10 minutos pro bolo e outro de 5 pro ovo', 'timer [bolo] de 10 minutos + timer [ovo] de 5 minutos'],
      ['bota um alarme pra amanhã às 7 e um timer de 10 minutos', 'alarme [] pra amanhã às 7 + timer [] de 10 minutos'],
    ])
    // O dia inteiro ditado de uma vez.
    const day = 'me lembra amanhã às 8 de sair, às 9 de ligar pro João, às 10 de pagar a luz, às 11 de comprar pão, às 12 de almoçar e às 13 de voltar'
    expect(reminderSteps(day, BASE)?.map((s) => s.args.texto)).toEqual(['sair', 'ligar pro João', 'pagar a luz', 'comprar pão', 'almoçar', 'voltar'])
  })

  test('o segundo alarme é do mesmo turno do primeiro', () => {
    const at = (h: number, m: number) => ({ now: new Date(2026, 11, 24, h, m) })
    table([['põe um alarme pras 6 e outro pras 6 e 15', 'alarme [] pras 6 + alarme [] 24/12/2026 pras 6 e 15 da tarde']], at(16, 30))
    table([['põe um alarme pras 6 e outro pras 6 e 15', 'alarme [] pras 6 + alarme [] 25/12/2026 pras 6 e 15']], at(15, 10))
    table([['põe um alarme pra 13h30 e outro pras 7', 'alarme [] pra 13h30 + alarme [] pras 7']], at(13, 0))
  })

  test('misturado com outros pedidos', () => {
    table([
      ['abre o Spotify e me lembra de pagar a luz amanhã às 9', 'abrir + lembrete [pagar a luz] amanhã às 9'],
      ['bota um timer de 20 minutos e abre o Spotify', 'timer [] de 20 minutos + abrir'],
      ['cancela o alarme das 7 e põe pras 8', 'cancelar alarme [das 7] + alarme [] pras 8'],
      ['cancela o alarme e o timer', 'cancelar alarme + cancelar timer'],
      ['cancela o timer e bota outro de 5 minutos', 'cancelar timer + timer [] de 5 minutos'],
      ['pesquisa pão e me lembra de comprar às 5', 'pesquisar_na_web + lembrete [comprar] às 5'],
      // A pergunta fica para o fim, senão ninguém sabe a que responder.
      ['me lembra de pagar a luz e abre o Spotify', 'abrir + lembrete [pagar a luz] ?'],
    ])
  })

  test('o que tem "e" no meio e é um só', () => {
    table([
      ['me lembra de comprar pão e leite às 6 e meia', 'lembrete [comprar pão e leite] às 6 e meia'],
      ['me lembra de pagar a luz, a água e o gás amanhã às 9', 'lembrete [pagar a luz, a água e o gás] amanhã às 9'],
      ['me lembra amanhã de pagar a luz e a água às 10', 'lembrete [pagar a luz e a água] amanhã às 10'],
      ['me lembra amanhã às 9 de ligar pro João e marcar a reunião das 15h', 'lembrete [ligar pro João e marcar a reunião das 15h] amanhã às 9'],
      ['me lembra de ligar pro João amanhã às 9 e perguntar se ele pode às 10', 'lembrete [ligar pro João e perguntar se ele pode às 10] amanhã às 9'],
      ['me lembra de sair às 5 pra chegar às 6', 'lembrete [sair pra chegar às 6] às 5'],
      ['me lembra do jantar com a Ana e o Pedro às 20h', 'lembrete [jantar com a Ana e o Pedro] às 20h'],
      ['me lembra de tomar o remédio às 8 e às 20', 'lembrete [tomar o remédio] às 8 e às 20'],
      ['timer de 1 hora e 20 minutos pro bolo', 'timer [bolo] de 1 hora e 20 minutos'],
      ['me acorda às 7 e me lembra de levar o guarda-chuva', 'alarme [levar o guarda-chuva] às 7'],
      ['me lembra da reunião amanhã às 15h, 10 minutos antes', 'lembrete [reunião] amanhã às 15h, 10 minutos antes'],
      ['eu esqueço tudo, me lembra de pagar a luz amanhã às 9', 'lembrete [pagar a luz] amanhã às 9'],
      // O texto é livre: o "alarme" de uma busca não é um pedido.
      ['pesquisa no Google alarme e timer', '-'],
      ['digita me lembra de pagar a luz amanhã às 9', '-'],
    ])
  })

  test('uma frase enorme não trava a conversa', () => {
    const list = Array.from({ length: 28 }, (_, i) => `coisa ${i} às ${(i % 12) + 1}`).join(', ')
    const start = performance.now()
    reminderSteps(`me lembra de fazer ${list} e depois a gente vê o resto`, BASE)
    expect(performance.now() - start).toBeLessThan(1500)
  })
})

describe('sem pedir, ele oferece', () => {
  test('só quando há o que fazer e uma hora', () => {
    table([
      ['tenho que ligar pro banco amanhã às 10', 'oferecer lembrete [ligar pro banco] amanhã às 10'],
      ['amanhã às 10 tenho que ligar pro banco', 'oferecer lembrete [ligar pro banco] amanhã às 10'],
      // Num compromisso, avisar na hora é tarde.
      ['tenho dentista sexta às 10', 'oferecer lembrete [dentista] sexta às 10 1 hora antes'],
      ['tenho que entregar o projeto amanhã às 10, como organizo meu dia?', '-'],
      ['tenho que abrir uma empresa', '-'],
      ['tenho reunião toda segunda às 9', '-'],
    ])
    table([['tenho que ligar pro banco amanhã às 10', '-']], { quick: false })
  })
})

describe('a resposta a uma pergunta dele', () => {
  const when = (over: Partial<Extract<Pending, { ask: 'quando' }>> = {}): Partial<Situation> => ({ pending: { ask: 'quando', kind: 'lembrete', text: 'pagar a luz', used: '', suggest: '', change: null, ...over } })

  test('"Quando?"', () => {
    table(
      [
        ['amanhã às 9', 'lembrete [pagar a luz] amanhã às 9'],
        ['às nove', 'lembrete [pagar a luz] às nove'],
        ['nove', 'lembrete [pagar a luz] às nove'],
        ['9', 'lembrete [pagar a luz] às 9'],
        ['nove e meia', 'lembrete [pagar a luz] às nove e meia'],
        ['pode ser amanhã às 9', 'lembrete [pagar a luz] amanhã às 9'],
        ['daqui a pouco', 'lembrete [pagar a luz] daqui a pouco'],
        ['todo dia 5', 'lembrete [pagar a luz] todo dia 5'],
        ['deixa pra lá', 'desistir'],
        ['esquece', 'desistir'],
        ['que horas são?', '-'],
        ['abre o Spotify', '-'],
        ['me lembra de outra coisa amanhã às 8', 'lembrete [outra coisa] amanhã às 8'],
      ],
      when(),
    )
    // "Hoje" já foi dito: falta a hora.
    table([['às 18h', 'lembrete [pagar a luz] hoje às 18h'], ['seis da tarde', 'lembrete [pagar a luz] hoje seis da tarde']], when({ used: 'hoje' }))
    table([['dez', 'timer [] dez minutos'], ['10 minutos', 'timer [] 10 minutos'], ['uns quinze minutos', 'timer [] uns quinze minutos']], when({ kind: 'timer', text: '' }))
    table([['sete', 'alarme [] sete'], ['sete e meia', 'alarme [] sete e meia'], ['às 7', 'alarme [] às 7']], when({ kind: 'alarme', text: '' }))
    table([['sim', 'lembrete [pagar a luz] amanhã às 10h'], ['pode ser', 'lembrete [pagar a luz] amanhã às 10h'], ['não, às 18h', 'lembrete [pagar a luz] às 18h']], when({ suggest: 'amanhã às 10h' }))
  })

  test('"De quê, e quando?"', () => {
    table(
      [
        ['pagar a luz amanhã às 9', 'lembrete [pagar a luz] amanhã às 9'],
        ['pagar a luz', 'lembrete [pagar a luz] ?'],
        ['amanhã às 9', 'lembrete [] amanhã às 9'],
        ['deixa pra lá', 'desistir'],
        ['abre o Spotify', '-'],
        ['que horas são?', '-'],
      ],
      when({ text: '' }),
    )
  })

  test('"Qual deles?"', () => {
    const which: Partial<Situation> = { pending: { ask: 'qual', act: 'cancelar', when: '', ids: ['a', 'b'] } }
    table(
      [
        ['o da luz', 'cancelar (a,b) [o da luz]'],
        ['o primeiro', 'cancelar (a,b) [o primeiro]'],
        ['os dois', 'cancelar todos (a,b)'],
        ['nenhum', 'desistir'],
      ],
      which,
    )
  })
})
