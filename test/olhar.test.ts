import { describe, expect, test } from 'bun:test'
import { aboutThePhoto, asksToLook, asksToRead, medicineIn, mixesTopic, noteName, orderOnPhoto, pointsAtThing, topicBefore, type LookOptions } from '../server/desktop/olhar'

// Abrir a câmera sem ninguém ter pedido é o pior erro: metade desta tabela é do que ele não deve fazer.

const anywhere: LookOptions = { near: false, shown: false, talking: false, assistantName: 'JARVIS' }
/** Um chamado rápido, ou uma ligação com a câmera aberta. */
const near: LookOptions = { ...anywhere, near: true }
/** Uma foto acabou de ser mostrada, e ele falou dela. */
const shown: LookOptions = { ...near, shown: true, talking: true }

/** As frases que não deram o resultado esperado. */
const wrong = (phrases: string[], o: LookOptions, expected: boolean) => phrases.filter((p) => asksToLook(p, o) !== expected)

const CLEAR = [
  'olha isso aqui',
  'Jarvis, olha isso aqui',
  'Olha só isso aqui',
  'olha aqui',
  'olha pela câmera',
  'olha na câmera',
  'liga a câmera',
  'usa a câmera e me diz o que você vê',
  'abre a câmera e me diz que cor é essa camisa',
  'o que você vê na câmera?',
  'o que eu tô mostrando na câmera?',
  'o que você tá vendo?',
  'o que você está vendo agora?',
  'me diz o que você tá vendo',
  'tá me vendo?',
  'consegue me ver?',
  'você consegue ver isso?',
  'O que eu tô segurando?',
  'o que tem na minha mão?',
  'o que é isso na minha mão?',
  'o que é isso aqui?',
  'tô te mostrando isso, o que é?',
  'quantos dedos tem aqui?',
  'quanto eu tô mostrando com a mão? quantos dedos',
  'que planta é essa?',
  'que marca é essa?',
  'que bicho é esse aqui?',
  'olha essa planta',
  'olha esse produto',
  'veja isso',
  'dá uma olhada nisso aqui',
  'lê isso aqui pra mim',
  'traduz esse rótulo',
  'o que está escrito aqui?',
  'descreve isso',
  'identifica essa peça',
  'olha pra mim',
  'olha o meu cabelo',
  'como eu tô hoje?',
  'tira uma foto',
]

const POINTING = [
  'o que você acha disso?',
  'o que é isso?',
  'quanto vale isso?',
  'pra que serve isso?',
  'isso aqui tá maduro?',
  'como conserta isso aqui?',
  'isso aqui é de comer?',
  'esse remédio aqui serve pra quê?',
  'qual desses é melhor?',
  'como eu monto esse negócio aqui',
]

const NEVER = [
  'abre a câmera',
  'fecha a câmera',
  'desliga a câmera',
  'a câmera não funciona',
  'não quero que você use a câmera',
  'quero comprar uma câmera',
  'qual a melhor câmera do iPhone?',
  'quanto custa uma câmera de segurança?',
  'câmera de vídeo na mão é mais barato',
  'olha, eu acho que não',
  'olha a hora',
  'olha essa ideia',
  'olha isso que você falou',
  'olha isso que eu pensei ontem',
  'veja esse cenário',
  'ver esse mercado crescer me anima',
  'você vê futuro nisso?',
  'como você vê isso?',
  'que horas são',
  'que dia é esse?',
  'que ideia é essa?',
  'que música é essa?',
  'que erro é esse?',
  'o que é MVP?',
  'isso faz sentido?',
  'o que tem na tela?',
  'olha essa janela',
  'olha esse vídeo',
  'lê essa página',
  'lê esse arquivo',
  'tira um print',
  'tira uma foto da tela',
  'mostra a foto da viagem',
  'fecha isso aqui',
  'apaga isso aqui',
  'copia isso',
  'vou te mostrar minha ideia',
  'quero abrir uma cafeteria',
  'lê isso: a empresa fechou o ano com lucro de dez por cento sobre a receita',
]

describe('quando olhar pela câmera', () => {
  test('a pessoa mostra algo, ou pede para ele olhar', () => {
    expect(wrong(CLEAR, anywhere, true)).toEqual([])
    expect(wrong(CLEAR, near, true)).toEqual([])
  })

  test('"o que é isso?" só vale com a câmera por perto', () => {
    expect(wrong(POINTING, near, true)).toEqual([])
    expect(wrong(['o que você acha disso?', 'o que é isso?', 'pra que serve isso?', 'isso aqui muda tudo no plano', 'esse aqui é o melhor caminho', 'e agora?'], anywhere, false)).toEqual([])
    // Os dois estavam falando de outra coisa: "isso" é o que ele acabou de dizer.
    expect(wrong(['o que é isso?', 'pra que serve isso?', 'como eu faço isso?', 'quanto custa isso?'], { ...near, talking: true }, false)).toEqual([])
  })

  test('depois de uma foto, "e esse aqui?" pede outra', () => {
    expect(wrong(['e isso?', 'e agora?', 'e esse aqui?', 'e esse outro?', 'agora esse', 'olha de novo', 'virei, e agora?', 'tira outra', 'e do outro lado?'], shown, true)).toEqual([])
    expect(wrong(['quanto custa?', 'e serve pra quê?', 'onde eu compro?', 'é caro?', 'obrigado'], shown, false)).toEqual([])
  })

  test('o resto da conversa nunca abre a câmera', () => {
    expect(wrong(NEVER, anywhere, false)).toEqual([])
    expect(wrong(NEVER, near, false)).toEqual([])
  })

  test('a conversa volta ao assunto depois da foto', () => {
    for (const about of ['e essa marca é boa?', 'que cor é?', 'o que está escrito nela?', 'lê de novo a parte de baixo dela']) expect(aboutThePhoto(about)).toBe(true)
    for (const other of ['quero abrir uma cafeteria no centro', 'qual o próximo passo do plano?', 'obrigado']) expect(aboutThePhoto(other)).toBe(false)
  })

  test('enquanto só se falou da foto, uma pergunta curta ainda é sobre ela', () => {
    const topic = topicBefore(['Quero abrir uma cafeteria no centro', 'Uns 30 mil para o cardápio e o balcão'], ['Cafeteira Italiana 6 xícaras', 'É uma cafeteira, boa para o balcão.'])
    const missed = (phrases: string[], expected: boolean) => phrases.filter((p) => aboutThePhoto(p, topic, 'foto') !== expected)
    expect(
      missed(
        [
          'E quantos comprimidos vêm na caixa?',
          'quando vence?',
          'serve para dor de cabeça',
          'pode tomar com café?',
          'quanto custa um igual?',
          'como limpa?',
          'não, o da esquerda',
          'a de cima',
          'tem certeza?',
          'conta de novo',
          'e o preço',
          'preciso de receita?',
          'minha mãe pode tomar?',
          'combina com a parede azul?',
          'cabe no balcão?',
          'quero saber quando vence',
        ],
        true,
      ),
    ).toEqual([])
    expect(
      missed(
        [
          'qual o próximo passo do plano?',
          'voltando à cafeteria, quanto custa o ponto?',
          'e os concorrentes?',
          'como a gente chega nos clientes?',
          'quero vender pela internet',
          'Quero abrir uma cafeteria no centro da cidade, o que você acha?',
          'Tenho 10 mil, dá pra começar?',
          'olha, eu pensei em vender marmita',
          'quanto custa montar uma cafeteria?',
          'e o cardápio, como fica?',
          'e dá pra vender alguma coisa com elas na cafeteria?',
          'Certo. Por onde eu começo com esses 30 mil?',
          'essa ideia é boa?',
          'o que você acha dela?',
          'dá pra usar isso pra decorar?',
          'vale a pena comprar uma igual?',
          'obrigado',
          'eu trabalho com isso desde 2015 e já tentei abrir duas lojas antes, só que faltou dinheiro no começo e tive que fechar as duas em menos de um ano',
        ],
        false,
      ),
    ).toEqual([])
    // Sem ser logo depois da foto, a mesma pergunta é da conversa.
    expect(aboutThePhoto('quanto custa um igual?')).toBe(false)
    // A foto veio com uma pergunta sobre a ideia: "isso" agora é a ideia, e só o que se vê volta a ela.
    for (const other of ['e quanto custa montar isso?', 'olha, e se eu fizer isso em casa?', 'quais são os riscos dela?']) expect(aboutThePhoto(other, topic, 'ideia')).toBe(false)
    for (const seen of ['que cor é mesmo?', 'o que está escrito embaixo?', 'o que mais aparece na foto?']) expect(aboutThePhoto(seen, topic, 'ideia')).toBe(true)
  })

  test('a pergunta que vem com a foto pode ser dela e da ideia ao mesmo tempo', () => {
    const topic = topicBefore(['Quero abrir uma loja de plantas no centro', 'Uns 30 mil, na garagem de casa'], [''])
    const missed = (phrases: string[], expected: boolean) => phrases.filter((p) => mixesTopic(p, topic) !== expected)
    expect(
      missed(['isso serve pra minha ideia?', 'dá pra vender isso na loja?', 'o que você acha disso?', 'combina com plantas?', 'cabe na garagem?', 'isso ajuda no negócio?', 'dá pra usar isso como vitrine?', 'serve pra gente?'], true),
    ).toEqual([])
    expect(
      missed(['o que é isso aqui?', 'quantas são?', 'lê isso pra mim', 'que cor é essa?', 'isso serve pra quê?', 'quanto custa um igual?', 'olha a foto', 'o que tem na foto?', 'tá quebrado?', 'olha essa aqui de casaco'], false),
    ).toEqual([])
    // Numa conversa nova ainda não há assunto, mas pedir opinião continua sendo da conversa.
    expect(mixesTopic('dá pra vender isso?')).toBe(true)
    expect(mixesTopic('o que é isso na loja?')).toBe(false)
  })

  test('"lê isso pra mim" quer o texto como está; "lê só a data" e "lê e traduz" são perguntas', () => {
    const missed = (phrases: string[], expected: boolean) => phrases.filter((p) => asksToRead(p, 'JARVIS') !== expected)
    expect(
      missed(
        ['lê isso pra mim', 'leia', 'Jarvis, lê isso aqui pra mim por favor', 'o que está escrito aqui?', 'o que tá escrito nesse papel?', 'consegue ler isso?', 'o que diz esse bilhete?', 'o que essa placa diz?', 'transcreve esse texto', 'lê tudo de novo', 'dá pra ler o que está escrito?', 'o que diz aqui?', 'olha isso aqui e lê pra mim', 'liga a câmera e lê isso', 'me diz o que está escrito aqui', 'dá uma olhada aqui e me fala o que tá escrito'],
        true,
      ),
    ).toEqual([])
    expect(
      missed(
        ['lê só a data', 'lê e traduz pra mim', 'lê a segunda linha', 'o que é isso?', 'me diz o que é isso', 'lê isso e me fala se vale a pena', 'traduz o que está escrito', 'quando vence?', 'isso tá escrito certo?', 'o que você acha do texto?', 'quem escreveu isso?', 'me fala o que é isso aqui', 'lê isso e me diz o que é', 'olha isso aqui e me diz o que é', 'olha isso e me fala se tá escrito certo'],
        false,
      ),
    ).toEqual([])
  })

  test('"anota", "copia" e "pesquisa isso" viram uma ação com o que está na foto', () => {
    const order = (text: string) => orderOnPhoto(text, 'JARVIS')
    for (const text of ['anota isso', 'Jarvis, anota isso pra mim', 'olha isso aqui e anota', 'salva esse texto num arquivo']) expect([text, order(text)?.do]).toEqual([text, 'anotar'])
    expect(order('anota isso num arquivo chamado Recado da Vó')).toMatchObject({ do: 'anotar', name: 'Recado da Vó' })
    for (const text of ['copia isso', 'copia esse texto']) expect([text, order(text)?.do]).toEqual([text, 'copiar'])
    expect(order('pesquisa isso no Google')).toMatchObject({ do: 'pesquisar' })
    expect(order('pesquisa isso aqui no YouTube')).toMatchObject({ do: 'pesquisar', where: 'youtube' })
    // O que ele não sabe fazer com uma foto, ele diz, em vez de fingir que fez.
    for (const text of ['manda isso pro Pedro', 'salva essa foto']) expect([text, order(text)?.do]).toEqual([text, 'nada'])
    for (const text of ['fecha aquele negócio de editar imagem que tá na minha tela', 'abre essa pasta aí']) expect([text, order(text)]).toEqual([text, null])
    for (const text of ['anota que eu preciso comprar leite', 'escreve uma legenda pra essa foto', 'traduz isso', 'abre a calculadora', 'quanto custa isso?', 'o que é isso?']) expect([text, order(text)]).toEqual([text, null])
  })

  test('o nome da nota vem da primeira linha, sem o que o Windows não aceita', () => {
    const now = new Date(2026, 11, 24, 12, 19)
    expect(noteName('Lista de compras\nPão\nLeite', now)).toBe('Lista de compras.txt')
    expect(noteName('Preço: R$ 10/kg?', now)).not.toMatch(/[\\/:*?"<>|]/)
    expect(noteName('---', now)).toBe('Nota de 24-12 às 12h19.txt')
    expect(noteName('a'.repeat(200), now).length).toBeLessThanOrEqual(44)
  })

  test('"essa roupa" é uma coisa que ele só saberia vendo; "essa ideia" não', () => {
    for (const text of ['Essa roupa combina com a festa?', 'será que esse casaco serve?', 'o que eu faço com esta peça?']) expect([text, pointsAtThing(text)]).toEqual([text, true])
    for (const text of ['essa ideia é boa?', 'e nesse caso?', 'isso faz sentido?', 'me dá uma ideia de nome', 'nessa semana eu descanso']) expect([text, pointsAtThing(text)]).toEqual([text, false])
  })

  test('foto de remédio é reconhecida, e a pergunta sobre como usar também', () => {
    const box = 'Medicamento genérico\nDipirona monoidratada\n500 mg\n10 comprimidos\nVal.: 08/2027'
    for (const use of ['Para que serve?', 'posso tomar pra dor de cabeça?', 'é bom pra febre?', 'quantas gotas eu dou pra criança?', 'dá pra misturar com cerveja?'])
      expect([use, medicineIn(box, use)]).toEqual([use, { shown: true, use: true }])
    expect(medicineIn(box, 'quando vence?')).toEqual({ shown: true, use: false })
    expect(medicineIn('Losartana 50mg', 'o que é isso?')).toEqual({ shown: true, use: false })
    // Sem ler o rótulo, a pergunta já diz.
    expect(medicineIn('', 'pra que serve esse remédio?')).toEqual({ shown: true, use: true })
    for (const other of ['Biscoito integral\nPorção 30 g\nSódio 120 mg', '10 cápsulas de café', 'Leite 1 L']) expect(medicineIn(other, 'para que serve?').shown).toBe(false)
  })
})
