import { describe, expect, test } from 'bun:test'
import type { Dossier } from '../shared/types'
import {
  applyEdit,
  DossierEditError,
  dossierToText,
  emptyDossier,
  keepWhatPersonSaid,
  mergeDossier,
  nameFromPhoto,
  normalize,
  normalizeDossierShape,
  parseExtraction,
} from '../server/jarvis/dossier'

const said = (seq: number, role: 'user' | 'assistant', content: string) => ({ seq, role, content })
/** A pessoa mostrou uma foto junto com a fala. */
const shown = (seq: number, content: string, written = '') => ({ ...said(seq, 'user', content), image: { id: 'f', camera: true, width: 1280, height: 720 }, written })

function extraction(fields: Record<string, unknown> = {}) {
  return JSON.stringify({
    titulo: 'Título',
    etapa: 'ideia',
    ideia: { texto: '', fala: 1 },
    destino: { texto: '', fala: 1 },
    fatos: [],
    premissas: [],
    perguntas: [],
    caminhos: [],
    decisoes: [],
    proximosPassos: [],
    ...fields,
  })
}

function parsed(fields: Record<string, unknown> = {}, maxSeq = 10) {
  const result = parseExtraction(extraction(fields), maxSeq)
  if (!result) throw new Error('extração inválida')
  return result
}

describe('parseExtraction', () => {
  test('recusa o que não é um objeto JSON', () => {
    expect(parseExtraction('{quebrado', 5)).toBeNull()
    expect(parseExtraction('[]', 5)).toBeNull()
    expect(parseExtraction('"texto"', 5)).toBeNull()
  })

  test('fala fora da conversa vira rastro vazio', () => {
    const result = parsed({
      fatos: [
        { texto: 'a', fala: 99 },
        { texto: 'b', fala: 0 },
        { texto: 'c', fala: 2.5 },
        { texto: 'd', fala: 3 },
      ],
    })
    expect(result.facts.map((f) => f.source)).toEqual([null, null, null, 3])
  })

  test('tira itens vazios e repetidos, ignorando acento e caixa', () => {
    const result = parsed({ fatos: [{ texto: 'Orçamento curto', fala: 1 }, { texto: 'orcamento CURTO', fala: 2 }, { texto: '   ', fala: 1 }] })
    expect(result.facts).toHaveLength(1)
  })

  test('limita cada seção a 15 itens', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ texto: `Fato ${i}`, fala: 1 }))
    expect(parsed({ fatos: many }).facts).toHaveLength(15)
  })

  test('status e etapa desconhecidos não passam', () => {
    const result = parsed({ etapa: 'qualquer', caminhos: [{ texto: 'X', fala: 1, status: 'talvez', motivo: '' }] })
    expect(result.phase).toBeNull()
    expect(result.paths[0]?.status).toBe('em-analise')
  })

  test('destino vazio não vira item', () => {
    expect(parsed().destination).toBeNull()
    expect(parsed({ destino: { texto: 'Viver disso', fala: 2 } }).destination?.text).toBe('Viver disso')
  })
})

describe('mergeDossier', () => {
  function base(): Dossier {
    return {
      ...emptyDossier(),
      idea: { id: 'i1', text: 'Ideia editada', source: 1, pinned: false, edited: true },
      facts: [
        { id: 'f1', text: 'Fato fixado', source: 1, pinned: true, edited: false },
        { id: 'f2', text: 'Fato comum', source: 1, pinned: false, edited: false },
      ],
      removed: [normalize('Fato apagado')],
    }
  }

  test('não mexe no que a pessoa fixou ou editou', () => {
    const merged = mergeDossier(base(), parsed({ ideia: { texto: 'Ideia nova do modelo', fala: 2 }, fatos: [{ texto: 'Outro fato', fala: 2 }] }))
    expect(merged.idea?.text).toBe('Ideia editada')
    expect(merged.facts.map((f) => f.text)).toEqual(['Fato fixado', 'Outro fato'])
  })

  test('não traz de volta o que a pessoa apagou', () => {
    const merged = mergeDossier(base(), parsed({ fatos: [{ texto: 'Fato apagado', fala: 1 }, { texto: 'Fato comum', fala: 1 }] }))
    expect(merged.facts.map((f) => f.text)).toEqual(['Fato fixado', 'Fato comum'])
  })

  test('item igual mantém o id', () => {
    const merged = mergeDossier(base(), parsed({ fatos: [{ texto: 'fato comum', fala: 1 }] }))
    expect(merged.facts.find((f) => normalize(f.text) === 'fato comum')?.id).toBe('f2')
  })

  test('título e etapa vazios mantêm os anteriores', () => {
    const previous = { ...base(), title: 'Antigo', phase: 'caminhos' as const }
    const merged = mergeDossier(previous, { ...parsed({ etapa: 'x' }), title: '' })
    expect(merged.title).toBe('Antigo')
    expect(merged.phase).toBe('caminhos')
  })
})

describe('applyEdit', () => {
  test('adicionar, editar, fixar e remover', () => {
    let dossier = applyEdit(emptyDossier(), { op: 'add', section: 'facts', text: 'Novo fato' })
    const id = dossier.facts[0]!.id
    expect(dossier.facts[0]?.edited).toBe(true)
    dossier = applyEdit(dossier, { op: 'edit', section: 'facts', id, text: 'Fato corrigido' })
    expect(dossier.facts[0]?.text).toBe('Fato corrigido')
    dossier = applyEdit(dossier, { op: 'pin', section: 'facts', id, pinned: true })
    expect(dossier.facts[0]?.pinned).toBe(true)
    dossier = applyEdit(dossier, { op: 'remove', section: 'facts', id })
    expect(dossier.facts).toHaveLength(0)
    expect(dossier.removed).toContain(normalize('Fato corrigido'))
  })

  test('o texto corrigido não volta na próxima extração', () => {
    let dossier = applyEdit(emptyDossier(), { op: 'add', section: 'facts', text: 'Tem 6 meses de reserva' })
    dossier = applyEdit(dossier, { op: 'edit', section: 'facts', id: dossier.facts[0]!.id, text: 'Tem 8 meses de reserva' })
    const merged = mergeDossier(dossier, parsed({ fatos: [{ texto: 'Tem 6 meses de reserva', fala: 1 }] }))
    expect(merged.facts.map((f) => f.text)).toEqual(['Tem 8 meses de reserva'])
    const accents = applyEdit(dossier, { op: 'edit', section: 'facts', id: dossier.facts[0]!.id, text: 'tem 8 meses de RESERVA' })
    expect(accents.removed).toEqual(dossier.removed)
  })

  test('destino e ideia são um item só', () => {
    let dossier = applyEdit(emptyDossier(), { op: 'add', section: 'destination', text: 'Viver disso' })
    dossier = applyEdit(dossier, { op: 'add', section: 'destination', text: 'Viver disso em um ano' })
    expect(dossier.destination?.text).toBe('Viver disso em um ano')
  })

  test('caminho muda de status com motivo', () => {
    let dossier = applyEdit(emptyDossier(), { op: 'add', section: 'paths', text: 'Franquia' })
    const id = dossier.paths[0]!.id
    dossier = applyEdit(dossier, { op: 'status', id, status: 'descartado', reason: 'Caro demais' })
    expect(dossier.paths[0]).toMatchObject({ status: 'descartado', reason: 'Caro demais', edited: true })
  })

  test('item inexistente é erro', () => {
    expect(() => applyEdit(emptyDossier(), { op: 'edit', section: 'facts', id: 'nada', text: 'x' })).toThrow(DossierEditError)
    expect(() => applyEdit(emptyDossier(), { op: 'status', id: 'nada', status: 'escolhido', reason: '' })).toThrow(DossierEditError)
  })

  test('não altera o dossiê original', () => {
    const original = emptyDossier()
    applyEdit(original, { op: 'add', section: 'facts', text: 'x' })
    expect(original.facts).toHaveLength(0)
  })
})

test('fato só vale se vier de uma fala da pessoa', () => {
  const result = keepWhatPersonSaid(
    parsed({ fatos: [{ texto: 'Da pessoa', fala: 1 }, { texto: 'Do JARVIS', fala: 2 }, { texto: 'Sem fala', fala: 50 }] }),
    [said(1, 'user', 'Oi'), said(2, 'assistant', 'Olá'), said(3, 'user', 'Tudo bem')],
  )
  expect(result.facts.map((f) => f.text)).toEqual(['Da pessoa'])
})

test('destino inventado não entra; dito ou aceito pela pessoa, entra', () => {
  const kept = (texto: string, fala: number, messages: ReturnType<typeof said>[]) =>
    keepWhatPersonSaid(parsed({ destino: { texto, fala } }), messages).destination?.text ?? null
  const opening = [said(1, 'user', 'Quem participa disso e onde a gente vai começar?')]
  expect(kept('Testar a plataforma com 10 restaurantes e chegar a 20 em 12 meses', 1, opening)).toBeNull()
  // Com outras palavras e com o número por extenso, continua sendo o que ela disse.
  expect(kept('Faturar R$ 10 mil por mês com o negócio', 1, [said(1, 'user', 'quero ganhar dez mil por mês com isso')])).not.toBeNull()
  // Ela aceitou o que o assistente resumiu.
  const accepted = [...opening, said(2, 'assistant', 'O destino é vinte encomendas por semana, sem sair da garagem?'), said(3, 'user', 'Isso mesmo.')]
  expect(kept('Vinte encomendas por semana na garagem', 3, accepted)).not.toBeNull()
  expect(kept('Vinte encomendas por semana na garagem', 1, accepted)).toBeNull()
})

test('o que o modelo pequeno escreve só para preencher não entra', () => {
  const item = (...texts: string[]) => texts.map((texto) => ({ texto, fala: 1 }))
  const texts = (items: { text: string }[]) => items.map((i) => i.text)
  const result = parsed({
    ideia: { texto: 'Pessoa: Quero abrir uma cafeteria', fala: 1 },
    fatos: item('O usuário quer abrir uma cafeteria no centro.', 'Nada de empréstimo', 'Não há concorrentes no bairro', 'A pessoa que cuida do caixa é a irmã'),
    premissas: item('Nenhuma', 'Não informado', 'Nenhum sócio'),
    caminhos: ['Analisar', 'Pensar melhor', 'Delivery', 'Analisar o bairro por uma semana'].map((texto) => ({ texto, fala: 1, status: 'em-analise', motivo: '' })),
    decisoes: item('Não decidir ainda.', 'Nada decidido ainda', 'Começar pela garagem'),
    proximosPassos: item('JARVIS: Você quer abrir uma cafeteria com apenas 30 mil?', 'Perguntar ao usuário quem são os clientes', 'Perguntar o preço do ponto'),
  })
  expect(result.idea?.text).toBe('Quero abrir uma cafeteria')
  expect(texts(result.facts)).toEqual(['Quer abrir uma cafeteria no centro.', 'Nada de empréstimo', 'Não há concorrentes no bairro', 'A pessoa que cuida do caixa é a irmã'])
  expect(texts(result.assumptions)).toEqual(['Nenhum sócio'])
  expect(texts(result.paths)).toEqual(['Delivery', 'Analisar o bairro por uma semana'])
  expect(texts(result.decisions)).toEqual(['Começar pela garagem'])
  expect(texts(result.nextSteps)).toEqual(['Perguntar o preço do ponto'])
})

test('num modelo pequeno, o destino só vale depois que a pessoa fala dele', () => {
  const small = { small: true, known: false }
  const read = (messages: ReturnType<typeof said>[], doubt = small) => {
    const { destination, phase } = keepWhatPersonSaid(parsed({ etapa: 'contexto', destino: { texto: 'Uma cafeteria funcional e rentável no centro', fala: 1 } }), messages, doubt)
    return [destination?.text ?? null, phase]
  }
  const idea = said(1, 'user', 'Quero abrir uma cafeteria no centro da cidade, com uns 30 mil.')
  const asks = said(2, 'assistant', 'Qual é o cenário final que você quer em 12 meses?')
  // A ideia enfeitada não é destino, e a conversa não pula a pergunta.
  expect(read([idea, said(2, 'assistant', 'Para quem é?')])).toEqual([null, 'destino'])
  // Já perguntou, e a pessoa mudou de assunto ou não sabe: não insiste.
  expect(read([idea, asks, said(3, 'user', 'E por onde eu começo?')])).toEqual([null, 'contexto'])
  expect(read([idea, asks, said(3, 'user', 'Não sei ainda')])).toEqual([null, 'contexto'])
  const kept = ['Uma cafeteria funcional e rentável no centro', 'contexto']
  expect(read([idea, asks, said(3, 'user', 'Uma cafeteria que se pague sozinha')])).toEqual(kept)
  expect(read([said(1, 'user', 'Quero abrir uma cafeteria no centro e faturar 20 mil por mês')])).toEqual(kept)
  // Num modelo grande, e com um destino já anotado, vale o que ele leu.
  expect(read([idea], { small: false, known: false })).toEqual(kept)
  expect(read([idea], { small: true, known: true })).toEqual(kept)
})

test('a descrição que o modelo fez da foto não vira fato dito pela pessoa', () => {
  const facts = (texto: string, ...messages: ReturnType<typeof said>[]) => keepWhatPersonSaid(parsed({ fatos: [{ texto, fala: 1 }] }), messages).facts.length
  expect(facts('Produto: quatro maçãs vermelhas', shown(1, 'dá pra vender na cafeteria?'))).toBe(0)
  expect(facts('Vai vender na cafeteria', shown(1, 'quero vender isso na cafeteria'))).toBe(1)
  // O que está escrito nela foi a pessoa que mostrou.
  expect(facts('Aluguel de R$ 2.500 por mês', shown(1, 'é esse o ponto, serve pra ideia?', 'ALUGA-SE\nR$ 2.500 por mês'))).toBe(1)
})

test('uma conversa que começa por uma foto ganha o nome do que ele viu', () => {
  for (const [answer, name] of [
    ['É uma guitarra elétrica estilizada, com corpo rosa e corda roxa.', 'Guitarra elétrica estilizada'],
    ['São quatro maçãs vermelhas com caules verdes sobre um fundo bege.', 'Quatro maçãs vermelhas'],
    ['Olá, Cauã! Essa foto mostra três caixas coloridas. A vermelha é a maior.', 'Três caixas coloridas'],
    ['É um aviso de erro do Windows dizendo que não conseguiu instalar.', 'Aviso de erro do Windows'],
    ['Está escrito:\n\n> Windows Update  \n> Não foi possível instalar', 'Windows Update'],
    ['Dipirona monoidratada, 500 mg por comprimido.', 'Dipirona monoidratada'],
    ['Olha! É uma bicicleta infantil vermelha com rodas de apoio.', 'Bicicleta infantil vermelha'],
    ['Nossa, que legal! Olha só: é um filhote de golden.', 'Filhote de golden'],
    ['Que legal! Um gato dormindo na janela.', 'Gato dormindo na janela'],
    ['Olha pela câmera! É uma bicicleta infantil vermelha com rodas de apoio.', 'Bicicleta infantil vermelha'],
    ['**Isso é** o painel de controle de uma máquina de lavar roupa bem antiga', 'Painel de controle de uma máquina de'],
    ['Não consigo identificar o que é.', ''],
    ['', ''],
  ] as const)
    expect(nameFromPhoto(answer)).toBe(name)
})

test('dossiê guardado com defeito é lido sem quebrar', () => {
  const dossier = normalizeDossierShape({ title: 1, facts: [{ id: 'a', text: 'ok' }, { text: 'sem id' }, null], paths: 'x', phase: 'nada' })
  expect(dossier.facts).toHaveLength(1)
  expect(dossier.paths).toEqual([])
  expect(dossier.phase).toBe('ideia')
})

test('o texto do dossiê leva o rastro de cada item', () => {
  const dossier = applyEdit(emptyDossier(), { op: 'add', section: 'facts', text: 'Sem origem' })
  dossier.facts.push({ id: 'z', text: 'Com origem', source: 4, pinned: false, edited: false })
  const text = dossierToText(dossier)
  expect(text).toContain('- Com origem [fala 4]')
  expect(text).toContain('- Sem origem\n')
  expect(dossierToText(emptyDossier())).toBe('')
})
