import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Database } from 'bun:sqlite'
import { EventBus } from '../server/events'
import { openDatabase } from '../server/db/database'
import { Repo } from '../server/db/repo'
import { ClaimGuard, EchoGuard, echoRules, promisesReminder, withoutEcho, type EchoRules } from '../server/jarvis/eco'
import { Engine } from '../server/jarvis/engine'
import { Ollama } from '../server/llm/ollama'
import type { Message, QuickAction } from '../shared/types'
import { FAKE_MODEL, startFakeOllama, type FakeOllama } from './fake-ollama'
import { noActions, noEyes } from './maos-de-mentira'

const LOJA = ['Eu queria montar uma loja de camisetas personalizadas aqui na minha cidade.', 'Eu tenho uns três mil reais e posso trabalhar nisso à noite.']
const REMEDIO = [
  'Tô pensando em fazer um aplicativo para ajudar os idosos a lembrar do remédio.',
  'Minha avó esquece direto e a gente só descobre depois.',
  'Eu sei programar um pouco, mas nunca publiquei nada.',
]

const small = (said: string[]): EchoRules => ({ said, strict: true })
const large = (said: string[]): EchoRules => ({ said, strict: false })

/** Passa a resposta pelo filtro em pedaços e diz em qual palavra apareceu algo. */
function stream(reply: string, rules: EchoRules, pieces: string[] = reply.match(/\s*\S+/g) ?? []) {
  const guard = new EchoGuard(rules)
  let shown = ''
  let firstAt = 0
  for (const [i, piece] of pieces.entries()) {
    shown += guard.push(piece)
    if (shown && !firstAt) firstAt = i + 1
  }
  return { shown: shown + guard.flush(), firstAt, dropped: guard.dropped }
}

describe('repetir a fala da pessoa', () => {
  test('em qualquer modelo, sai a cópia e a frase em que nada é novo', () => {
    const cases: [string[], string][] = [
      [LOJA, 'Eu tenho uns três mil reais e posso trabalhar nisso à noite.'],
      [LOJA, 'Você disse: "Eu tenho uns três mil reais e posso trabalhar nisso à noite".'],
      [LOJA, 'Você tem três mil reais e pode trabalhar à noite.'],
      [LOJA, 'Então, você quer montar uma loja de camisetas personalizadas na sua cidade.'],
      [REMEDIO, 'Você sabe programar, mas não tem experiência em publicar.'],
    ]
    for (const [said, echo] of cases) {
      for (const rules of [small(said), large(said)]) expect(stream(`${echo} Quem compraria?`, rules)).toMatchObject({ shown: 'Quem compraria?', dropped: `${echo} ` })
    }
    expect(stream('Entendi. Você tem três mil reais. Quem compraria?', small(LOJA)).shown).toBe('Entendi. Quem compraria?')
  })

  test('em modelo pequeno, sai também a abertura que só descreve a pessoa ou a ideia', () => {
    for (const echo of [
      'Você está pensando em mudar sua rotina e assumir uma posição mais autônoma.',
      'Você está criando algo novo, que resolva a falta de opções de roupas.',
      'Você está falando de uma loja.',
      'A ideia é criar um negócio próprio para ganhar autonomia e renda.',
      'A ideia é resolver o problema de quem procura roupa.',
      'Sua ideia é muito sólida.',
      'Você tem uma loja?',
    ]) {
      expect(stream(`${echo} Quem compraria?`, small(LOJA)).shown).toBe('Quem compraria?')
      expect(stream(`${echo} Quem compraria?`, large(LOJA)).shown).toBe(`${echo} Quem compraria?`)
    }
    const twice = 'Você está sonhando com uma loja. A ideia é vender camisetas.\n\nQuem compraria?'
    expect(stream(twice, small(LOJA)).shown).toBe('Quem compraria?')
  })

  test('o que diz algo dele, pergunta ou aconselha fica inteiro', () => {
    for (const reply of [
      'O furo é o cliente: ninguém pediu essa loja ainda.',
      'Três mil reais compram uma prensa usada e umas trinta camisetas. E depois?',
      'Você tem três mil reais, mas uma prensa nova custa quatro. Vai alugar?',
      'Você tem três mil reais e nenhum cliente.',
      'Você já pensou em quem compraria as camisetas?',
      'Você quer a loja ou trabalhar à noite?',
      'Você precisa testar com dez camisetas antes de gastar.',
      'Você pode vender as camisetas à noite.',
      'Você depende da máquina do seu primo.',
      'Você está apostando a loja inteira nessa cidade.',
      'Você está supondo que a cidade quer camisetas personalizadas.',
      'Você quer montar a loja sem saber quem compra.',
      'Seu plano é arriscado.',
      'Você tem um problema de prazo.',
      'Entendi. Qual é o seu destino?',
      'Entendi. Certo.',
    ]) {
      for (const rules of [small(LOJA), large(LOJA)]) expect(stream(reply, rules)).toMatchObject({ shown: reply, dropped: '' })
    }
  })

  test('o resultado não depende de como a resposta chega, e o texto comum não espera', () => {
    const reply = 'Você tem três mil reais. Quem compraria?'
    for (const pieces of [[reply], reply.split(''), reply.match(/.{1,7}/g) ?? []]) expect(stream(reply, small(LOJA), pieces).shown).toBe('Quem compraria?')
    expect(stream('O furo é o cliente: ninguém pediu essa loja ainda.', small(LOJA)).firstAt).toBeLessThanOrEqual(3)
    expect(stream('Você está apostando a loja inteira nessa cidade.', small(LOJA)).firstAt).toBeLessThanOrEqual(4)
    expect(stream('Você está pensando em loja física, e é aí que mora o risco.', large(LOJA)).firstAt).toBeLessThanOrEqual(7)
    // Sem fala da pessoa para comparar, nada é segurado.
    expect(stream('Você tem três mil reais.', small([])).firstAt).toBe(1)
  })

  test('resposta feita só de repetição não vira silêncio', () => {
    const reply = 'Entendi. Você tem três mil reais.'
    expect(stream(reply, small(LOJA))).toMatchObject({ shown: '', dropped: reply })
    expect(withoutEcho(reply, small(LOJA))).toBe(reply)
  })

  test('quem pede para ouvir de volta ouve; quem reclama da repetição, não', () => {
    const talk = (content: string, action: QuickAction | null = null) => [
      { role: 'user', content: LOJA[1] as string, action: null },
      { role: 'assistant', content: 'E o prazo?', action: null },
      { role: 'user', content, action },
    ] as Pick<Message, 'role' | 'content' | 'action'>[]
    const model = { billions: 1.7 }
    for (const asks of ['Resume o que a gente já tem?', 'O que você entendeu até agora?', 'Pode repetir o que eu falei?', 'Onde a gente parou?', 'Lembra o que eu te falei do dinheiro?', 'Qual é o meu destino mesmo?', 'Quanto eu tenho para investir?']) {
      expect(echoRules(talk(asks), model).said).toEqual([])
    }
    expect(echoRules(talk('', 'onde'), model).said).toEqual([])
    for (const other of ['Por que você fica repetindo o que eu falei?', 'Para de repetir o que eu digo.', 'Não repete tudo, por favor.', 'Quero vender à noite.']) {
      expect(echoRules(talk(other), model)).toEqual({ said: [LOJA[1] as string, other], strict: true })
    }
    // "Você consegue" responde esta; e, quando recontar é o trabalho dele, só a cópia conta.
    expect(echoRules(talk('Você acha que eu consigo?'), model).strict).toBe(false)
    expect(echoRules(talk('Quero vender à noite.'), model, true)).toEqual({ said: ['Quero vender à noite.'], strict: false })
    // Num modelo maior, ou de tamanho desconhecido, a regra é a mais leve.
    for (const billions of [8, 27, null]) expect(echoRules(talk('Quero vender à noite.'), { billions }).strict).toBe(false)
  })
})

describe('a repetição na conversa', () => {
  let fake: FakeOllama
  let dir: string
  let db: Database
  let repo: Repo
  let engine: Engine

  beforeAll(() => {
    fake = startFakeOllama()
    dir = mkdtempSync(join(tmpdir(), 'jarvis-eco-'))
    db = openDatabase(join(dir, 'jarvis.db'), join(dir, 'backups'))
    repo = new Repo(db)
    repo.updateSettings({ model: FAKE_MODEL, numCtx: 8192, userName: 'Cauã', setupDone: true })
    engine = new Engine({ repo: () => repo, eyes: noEyes, models: new Ollama(fake.url), events: new EventBus(), actions: noActions(), keepAlive: '1m' })
  })

  afterAll(() => {
    engine.stopAll()
    db.close()
    fake.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  const said = LOJA[1] as string
  async function ask(id: string, content: string, ...replies: string[]) {
    fake.replies.splice(0, fake.replies.length, ...replies)
    const from = fake.calls.length
    const shown: string[] = []
    const ctx = await engine.prepareReply(id, { mode: 'new', content, depth: 'rapido' })
    for await (const event of engine.streamReply(ctx)) if (event.type === 'content') shown.push(event.text)
    const asked = fake.calls.slice(from).filter((c) => c.path === '/api/chat' && !c.body?.format)
    return { shown: shown.join(''), saved: repo.listMessages(id).at(-1)?.content, asked }
  }

  test('a repetição não aparece nem fica salva', async () => {
    const id = repo.createSession('ideia').id
    const { shown, saved, asked } = await ask(id, said, 'Você tem três mil reais e pode trabalhar à noite. O que falta é o cliente.')
    expect(shown).toBe('O que falta é o cliente.')
    expect(saved).toBe('O que falta é o cliente.')
    expect(asked).toHaveLength(1)
  })

  test('se só vier repetição, outra resposta é pedida; se der no mesmo, ela aparece', async () => {
    const again = await ask(repo.createSession('ideia').id, said, 'Você tem três mil reais.', 'Quem compraria?')
    expect(again).toMatchObject({ shown: 'Quem compraria?', saved: 'Quem compraria?' })
    expect(again.asked).toHaveLength(2)
    const stuck = await ask(repo.createSession('ideia').id, said, 'Você tem três mil reais.', 'Você tem três mil reais.')
    expect(stuck).toMatchObject({ shown: 'Você tem três mil reais.', saved: 'Você tem três mil reais.' })
    expect(stuck.asked).toHaveLength(2)
  })

  test('uma repetição salva antes não serve de exemplo para o modelo', async () => {
    const id = repo.createSession('ideia').id
    await ask(id, said, 'Quem compraria?')
    const old = repo.listMessages(id).at(-1) as Message
    db.query('UPDATE messages SET content = ? WHERE id = ?').run('Você tem três mil reais e pode trabalhar à noite. Quem compraria?', old.id)
    const { asked } = await ask(id, 'Gente do meu bairro.', 'Quantas pessoas?')
    const reread = ((asked[0]?.body?.messages ?? []) as { role: string; content: string }[]).filter((m) => m.role === 'assistant')
    expect(reread.map((m) => m.content)).toEqual(['Quem compraria?'])
    // O que está salvo não muda.
    expect(repo.listMessages(id)[1]?.content).toContain('Você tem três mil reais')
  })
})

describe('dizer que fez sem ter feito', () => {
  /** O que sobra de uma resposta que chega em pedaços de três letras. */
  const shown = (reply: string, canAct = false) => {
    const guard = new ClaimGuard(canAct)
    let out = ''
    for (let i = 0; i < reply.length; i += 3) out += guard.push(reply.slice(i, i + 3), i + 3 >= reply.length)
    return out.trim()
  }

  test('a frase falsa e o que vem depois dela não aparecem', () => {
    for (const reply of ['Já adicionei a consulta na sua agenda. O horário está confirmado.', 'Claro! Vou te lembrar às 9.', 'A luz da sala já está acesa; o sistema detectou sua presença.', 'Pode deixar, eu te aviso amanhã.', 'Vou pesquisar para você agora mesmo.', 'Reguei as plantas do quintal conforme solicitado.', 'Pronto, já limpei a cozinha.']) {
      expect([reply, shown(reply)]).toEqual([reply, ''])
    }
    expect(shown('O mar acalma mesmo a gente. Já reservei um hotel.')).toBe('O mar acalma mesmo a gente.')
    // Com ferramentas, "vou abrir" pode ser verdade.
    expect(shown('Vou abrir o Spotify para você.', true)).toBe('Vou abrir o Spotify para você.')
    expect(shown('Abri o Spotify para você.', true)).toBe('')
  })

  test('nem com a ferramenta à mão ele diz que marcou um lembrete sem ter marcado', () => {
    for (const reply of [
      // As duas primeiras são de verdade, do qwen3.5:2b, sem nada marcado.
      'Anotado para segunda e quinta-feira, todos os dias: regar as plantas.',
      'Anotado para todos os dias: tomar vitamina depois do almoço.',
      'Certo! Marcado para amanhã às 9h.',
      'Lembrete criado com sucesso!',
      'Alarme para amanhã às 7h.',
      'Pronto, o seu timer de 10 minutos já foi iniciado.',
      'Te aviso amanhã às 9h.',
      'Pode deixar, vou te lembrar de pagar a luz.',
      'Cancelado: pagar a luz.',
    ]) {
      const guard = new ClaimGuard(true)
      expect([reply, guard.push(reply, true).trim(), guard.caught, guard.reminder]).toEqual([reply, '', true, true])
    }
    const other = new ClaimGuard(true)
    other.push('Abri o Spotify para você.', true)
    expect([other.caught, other.reminder]).toEqual([true, false])
  })

  test('numa conversa, só conta como promessa a que tem uma hora', () => {
    const rows: [string, boolean][] = [
      ['Boa ideia. Te lembro amanhã às 9h.', true],
      ['Vou te avisar na segunda, sem falta.', true],
      ['Criei um lembrete para hoje às 18h.', true],
      ['Te lembro que o prazo acaba amanhã.', false],
      ['Vou te lembrar disso quando falarmos de preço.', false],
      ['Quer que eu te lembre amanhã às 9?', false],
      ['O aplicativo pode mandar um lembrete todo dia às 8h.', false],
      ['Amanhã você fala com três clientes.', false],
    ]
    expect(rows.map(([text]) => [text, promisesReminder(text)])).toEqual(rows)
  })

  test('uma resposta comum passa inteira', () => {
    for (const reply of [
      'Quer que eu te lembre amanhã às 9?',
      'Te lembro que a feira fecha às 18h.',
      'Um alarme de incêndio detecta fumaça e avisa o prédio.',
      'Marcado por crises, o governo durou três anos.',
      'Lembretes ajudam, mas o hábito é que resolve.',
      'O alarme toca mesmo com o som baixo, porque ele aumenta o volume.',
      'A capital da Austrália é Canberra. Ela foi escolhida em 1908.',
      'Good morning.',
      'Sim.',
      'Dom Casmurro foi escrito por Machado de Assis. Quer uma indicação parecida?',
      'Se a reunião já está marcada, chegue dez minutos antes.',
      'Eu não venderia bolo só pela internet: entrega custa caro. Comece pelos vizinhos.',
      'Quer que eu pesquise o horário?',
      'Sei que é difícil, mas dá para começar pequeno.',
      'Gostei da ideia, porque ela resolve um problema real.',
      'Criei três opções: Pão Vivo, Sabor da Manhã e Trigo Bom.',
    ]) {
      expect([reply, shown(reply)]).toEqual([reply, reply])
    }
  })
})
