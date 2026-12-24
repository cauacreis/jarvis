// Pedidos comuns entendidos por regra: "abre o Spotify", "abaixa o volume", "cadê o pdf do
// contrato". Sem modelo, a resposta sai na hora e certa mesmo num computador fraco. A regra só
// vale quando a frase inteira é o pedido; na dúvida, devolve nulo e quem responde é o modelo.

import type { FileKind } from './arquivos'
import type { SearchPlace } from './programas'
import { keyCombo } from './teclas'
import { fold, percent, wordsOf } from './texto'

export interface Step {
  tool: string
  args: Record<string, unknown>
  /** Um modelo capaz faz melhor: pesquisa, lê o que apareceu e responde. A regra só abre a página. */
  prefersModel?: true
  /**
   * A frase diz "programa", "arquivo" ou parecido: só pode ser um pedido. Se não der certo, a
   * pessoa ouve o motivo. Sem isto, o modelo pequeno tentava no lugar, e fechava outra janela.
   */
  sure?: true
}

export interface OrderOptions {
  /** A conversa é de pedidos rápidos: "pausa" ou "próxima" sozinhos já são pedidos. */
  quick: boolean
  assistantName: string
}

const MAX_STEPS = 4
/** Fora dos pedidos rápidos, frase longa é conversa. */
const MAX_WORDS = 14

const POLITE_START =
  /^(?:(?:por favor|por gentileza|pfv|pf|entao|agora|ai|ta bom|ta|beleza|certo|ok|okay|olha|ei|oi|ola|opa|hey|o|(?:bom dia|boa tarde|boa noite|e ai|tudo (?:bem|bom|certo|joia)|valeu|(?:muito )?obrigad[oa]|legal|otimo|perfeito|show)(?=[,.!?]))(?:[ ,.!?:]+))+/
const ASKING = /^(?:(?:voce|vc|ce|tu) )?(?:pode|podia|poderia|consegue|conseguiria|da pra|daria pra|tem como)(?: (?:voce|vc|ce))?(?: por favor)?(?: me)? (?=\p{L}+[aei]r\b)/u
const WANTING = /^(?:eu )?(?:quero|queria|preciso|gostaria)(?: (?:que (?:voce|vc|ce)|de))? (?=\p{L}+(?:[aei]r|[ae])\b)/u
export const POLITE_END = /(?:[ ,.!]+(?:por favor|por gentileza|pfv|pf|pra mim|para mim|ai|agora|agora mesmo|rapidinho|ja|obrigad[oa]|valeu))+$/

/** Um pedaço da fala: a parte sem acento, para reconhecer, e a original, para aproveitar. */
export interface Piece {
  plain: string
  text: string
}
const cut = (p: Piece, from: number, to = p.plain.length): Piece => ({ plain: p.plain.slice(from, to), text: p.text.slice(from, to) })
function trim(p: Piece): Piece {
  const start = /^[\s,;:.!?…]*/.exec(p.plain)?.[0].length ?? 0
  const end = /[\s,;.!?…]*$/.exec(p.plain)?.index ?? p.plain.length
  return cut(p, start, Math.max(start, end))
}
export const without = (p: Piece, re: RegExp): Piece => {
  const m = re.exec(p.plain)
  if (!m) return p
  return trim(m.index === 0 ? cut(p, m[0].length) : cut(p, 0, m.index))
}

type Part = (name: string) => string
interface Rule {
  re: RegExp
  /** Só nos pedidos rápidos: numa conversa, a mesma frase pode ser sobre a ideia. */
  quick?: true
  make(part: Part, o: OrderOptions): Step | null
}

/** Imperativo, infinitivo e o jeito de falar: "abre", "abra", "abrir". */
const V = {
  open: 'abre|abra|abrir|abri',
  remove: 'apaga|apague|apagar|exclui|exclua|excluir|deleta|delete|deletar',
  start: 'inicia|inicie|iniciar|executa|execute|executar|roda|rode|rodar|liga|ligue|ligar',
  enter: 'entra|entre|entrar|acessa|acesse|acessar',
  close: 'fecha|feche|fechar|encerra|encerre|encerrar',
  up: 'aumenta|aumente|aumentar|sobe|suba|subir',
  down: 'abaixa|abaixe|abaixar|baixa|baixe|baixar|diminui|diminua|diminuir|reduz|reduza|reduzir',
  set: 'coloca|coloque|colocar|bota|bote|botar|poe|ponha|por|deixa|deixe|deixar|ajusta|ajuste|ajustar|muda|mude|mudar',
  search: 'pesquisa|pesquise|pesquisar|busca|busque|buscar|procura|procure|procurar|joga|jogue|jogar',
  find: 'procura|procure|procurar|acha|ache|achar|encontra|encontre|encontrar|localiza|localize|localizar|busca|busque|buscar|cade|onde (?:esta|ta|fica|foi parar)|mostra|mostre|mostrar',
}
const PC = '(?:(?:o|a|meu|minha|este|esse|esta|essa) )?(?:pc|computador|notebook|note|laptop|maquina|windows)'
const SOUND = '(?:volume|som|audio)'
const SONG = '(?:musica|faixa|video|player|som|audio)'
const A_LITTLE = /um pouco|um pouquinho|pouquinho|de leve/
const A_LOT = /bastante|muito|bem mais/

const KINDS: [RegExp, FileKind | null][] = [
  [/^arquivos?$/, null],
  [/^pastas?$/, 'pasta'],
  [/^pdfs?$/, 'pdf'],
  [/^(planilhas?|excel)$/, 'planilha'],
  [/^(documentos?|docs?|word)$/, 'documento'],
  [/^(apresentac(ao|oes)|slides?|power ?point)$/, 'apresentacao'],
  [/^(fotos?|imagens|imagem|prints?)$/, 'imagem'],
  [/^videos?$/, 'video'],
  [/^(musicas?|audios?)$/, 'musica'],
]
const FILE_WORD = 'arquivos?|pastas?|pdfs?|planilhas?|excel|documentos?|docs?|word|apresentac(?:ao|oes)|slides?|power ?point|fotos?|imagens|imagem|prints?|videos?|musicas?|audios?'
/** "Uma planilha" ou "um programa" é do computador; o resto que alguém quer abrir é um negócio. */
const PLAN_TO_OPEN = new RegExp(`^(?:abrir|montar) (?:(?:o |a )?(?:meu|minha) propri[oa]|uma?) (?!(?:site|pagina|programa|aplicativo|app|jogo|${FILE_WORD}|aba|janela|calculadora|bloco de notas|navegador)\\b)`)
const FOLDER = '(?:area de trabalho|desktop|documentos|downloads?|imagens|fotos|videos|musicas)'
const kindOf = (word: string): FileKind | null => KINDS.find(([re]) => re.test(word))?.[1] ?? null

const WHERE: [RegExp, SearchPlace][] = [
  [/youtube/, 'youtube'],
  [/imagens/, 'imagens'],
  [/map/, 'mapas'],
]
const searchPlace = (word: string): SearchPlace => WHERE.find(([re]) => re.test(word))?.[1] ?? 'google'
const PLACE_WORD = 'google imagens|imagens do google|google maps|google|youtube|internet|web|maps|mapa'
/** "Isso", "essa coisa aqui": o que é, só a conversa ou a foto sabe. */
const ONLY_POINTS = new RegExp(`^(?:n?isso|n?isto|n?ess[ea]s?|n?est[ea]s?|el[ea]s?)(?: (?:aqui|ai|negocio|coisa|treco|troco))*(?: (?:no|na|nas|nos|pelo|pela|em) (?:${PLACE_WORD}))?$`)
/** O que muda todo dia: o modelo não sabe, e um pequeno inventaria. "O que é bitcoin?" ele responde. */
const TODAY = [
  '(?:quanto|qual|como|a quanto|quantos)\\b.*\\b(?:dolar|euro|bitcoin|ibovespa|gasolina)\\b.*',
  '(?:.*\\b)?cotacao d[aeo]\\b.+',
  '.*\\bvai (?:chover|fazer (?:sol|frio|calor)|dar praia)\\b.*',
  '(?:.*\\b)?previsao do tempo\\b.*',
  '.*\\b(?:como (?:ta|esta|vai (?:ta|estar|ficar|ser)) o (?:tempo|clima)|quantos graus)\\b.*',
  '(?:.*\\b)?noticias? (?:de|do|da|sobre)\\b.*|(?:.*\\b)?(?:ultimas|principais) noticias\\b.*',
  '.*\\b(?:placar d[aeo]|quem (?:ganhou|venceu) (?:o |a )?(?:jogo|partida|corrida|final)|que horas (?:e|vai ser|comeca) o jogo)\\b.*',
  '(?:(?:a )?que horas?|quando) (?:abre|fecha|funciona)\\b.+|.*\\b(?:ta|esta) aberto (?:hoje|agora)\\b.*',
].join('|')
const search = (texto: string, onde: SearchPlace): Step | null => (ONLY_POINTS.test(fold(texto)) ? null : { tool: 'pesquisar_na_web', args: { texto, onde } })

const ORDINALS: Record<string, number> = { primeiro: 1, primeira: 1, segundo: 2, segunda: 2, terceiro: 3, terceira: 3, quarto: 4, quarta: 4, quinto: 5, quinta: 5 }

/** Sobe ou desce: "um pouco" muda menos, "bastante" muda mais, "em 20" muda exatamente isso. */
function change(direction: 1 | -1, part: Part): number {
  const by = part('by') ? percent(part('by')) : null
  if (by !== null) return direction * by
  const how = `${part('how')} ${part('how2')}`
  return direction * (A_LITTLE.test(how) ? 6 : A_LOT.test(how) ? 25 : 10)
}
const HOW = 'um pouco|um pouquinho|pouquinho|de leve|bastante|muito|bem mais|mais'
const NUMBER = '\\d{1,3}(?: ?%| por cento)?|(?:o |no )?(?:maximo|minimo|talo)|(?:a |na )?metade|(?:vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa)(?: e (?:um|dois|tres|quatro|cinco|seis|sete|oito|nove))?(?: por cento)?|(?:zero|cinco|dez|quinze|cem)(?: por cento)?'

function levels(what: string, tool: 'volume' | 'brilho'): Rule[] {
  const o = `(?:o |do |a |da )?${what}`
  const exact = (verb: string, quick?: true): Rule => ({
    re: new RegExp(`^${verb}${o} (?:(?:para|pra|em|a|ao|no|na|de) )?(?<n>${NUMBER})$`, 'd'),
    quick,
    make: (part) => {
      const n = percent(part('n'))
      return n === null ? null : { tool, args: { nivel: n } }
    },
  })
  const move = (verbs: string, direction: 1 | -1): Rule => ({
    re: new RegExp(`^(?:${verbs})(?: (?<how>${HOW}))* ${o}(?: em (?<by>${NUMBER}))?(?: (?<how2>${HOW}))*$`, 'd'),
    make: (part) => ({ tool, args: { mudar: change(direction, part) } }),
  })
  return [
    exact(`(?:${V.set}) `),
    // Sem verbo, numa conversa, "volume 30" pode ser a resposta a uma pergunta.
    exact('', true),
    {
      re: new RegExp(`^(?:${V.up}|${V.down}) ${o} (?:para|pra|ate|ao|no) (?<n>${NUMBER})$`, 'd'),
      make: (part) => {
        const n = percent(part('n'))
        return n === null ? null : { tool, args: { nivel: n } }
      },
    },
    move(V.up, 1),
    move(V.down, -1),
    { re: new RegExp(`^(?:qual(?: e)?|quanto (?:ta|esta)|como (?:ta|esta)) ${o}$`, 'd'), make: () => ({ tool, args: {} }) },
  ]
}

/** "Quanto tem de bateria", "como tá a bateria do notebook", "quanta bateria falta". */
const HOW_MUCH = '(?:quanto|quanta|qual|como)(?: (?:e|esta|ta|anda|tem|tenho|eu tenho|falta|resta|sobra|sobrou))?(?: (?:o nivel|a porcentagem|a carga|o tanto))?(?: (?:de|da|a|do|o))?'
const LEFT = '(?: (?:livre|disponivel|sobrando))?(?: (?:(?:eu )?(?:ainda )?(?:tem|tenho|falta|resta|sobra|sobrou|esta|ta)))?(?: (?:livre|disponivel|sobrando))?'
const HERE = '(?: (?:de|do|da|no|na|neste|nesse|deste|desse) (?:pc|computador|notebook|note|laptop|maquina|windows))'

const fixed = (re: RegExp, tool: string, args: Record<string, unknown>, quick?: true): Rule => ({ re, quick, make: () => ({ tool, args: { ...args } }) })

/**
 * O que se pede a um assistente e este ainda não faz. O modelo pequeno, sem uma ferramenta para
 * isso, dizia "já adicionei a consulta na sua agenda".
 */
type NotYet = 'agenda' | 'mensagem' | 'casa' | 'compra' | 'emergencia'
const DEVICE = '(?:luz(?:es)?|lampadas?|abajur|ar(?: condicionado)?|ventilador(?:es)?|tv|televisao|cortinas?|portao|portas?|torneiras?|geladeira|fogao|forno|cafeteira|aquecedor|tomadas?|chuveiro)'
const SOMEONE = '(?!mim\\b|gente\\b|eu\\b)\\p{L}+'
const NOT_YET: [NotYet, ...string[]][] = [
  ['emergencia', '.*\\b(?:lig(?:a|ue|ar)|cham(?:a|e|ar))\\b.*\\b(?:samu|ambulancia|bombeiros?|policia|emergencia|resgate|19[023])\\b.*'],
  [
    'agenda',
    '(?:adicion|coloc|bot|poe|ponha|por|marc|anot|cri|inclu|registr|ve|olh|mostr|diz|o que|que|quais?|tem|tenho)\\w*\\b.*\\b(?:na (?:minha )?|da minha )agenda\\b.*',
    '(?:marc|agend|desmarc|cancel)(?:a|ar|ue|e) (?:um |uma |o |a |meu |minha )?(?:evento|compromisso|reuniao|consulta|horario|encontro|dentista|medic[oa]|exame|corte)\\b.*',
    '(?:quais (?:sao )?(?:os )?meus(?: proximos)?|qual (?:e )?(?:o )?meu(?: proximo)?|(?:eu )?tenho (?:algum )?) ?compromissos?\\b.*',
  ],
  [
    'mensagem',
    '(?:mand|envi|respond|pass)\\w* (?:uma? |o |a |ess[ea] |outr[oa] )?(?:mensagem|msg|zap|whats(?:app)?|e-?mail|sms|recado|audio|direct)\\b.*',
    '(?:mand|envi)\\w* .*\\b(?:n[oa]|pel[oa]|por) (?:whats(?:app)?|zap|telegram|e-?mail|insta(?:gram)?|messenger|teams|discord)\\b.*',
    `(?:avis|fal|diz|diga|pergunt)\\w* (?:pr[oa]|para [oa]|[oa]) ${SOMEONE} (?:que|se)\\b.*`,
    `(?:lig(?:a|ue|ar)|telefon(?:a|e|ar)) (?:pr[oa]|para(?: [oa])?|(?:pra|para) (?:minha|meu)) ${SOMEONE}.*`,
  ],
  ['casa', `(?:acend|apag|lig|deslig|aument|abaix|diminu|fech|abr|tranc|destranc)\\w* (?:[oa]s? )?(?:minhas? |meus? )?${DEVICE}(?: d[aoe] .+)?`],
  [
    'compra',
    '(?:compr(?:a|e)|encomend(?:a|e)) (?!ou\\b|e\\b|de\\b|colet).+',
    '(?:ped(?:e|ir)|peca|cham(?:a|e|ar)) (?:um |uma |o |a )?(?:uber|99|taxi|pizza|comida|lanche|ifood|hamburguer|sushi|marmita|delivery|motoboy)\\b.*',
    'pag(?:a|ue) (?:[oa]s?|minhas?|meus?|ess[ea]s?|uma?|pr[oa]) .+',
    'transf\\w+ .*\\b(?:reais|real|dinheiro)\\b.*|(?:faz|faca|fazer|mand|envi)\\w* (?:um |o )?pix\\b.*',
    'reserv(?:a|e|ar) (?:um |uma |o |a )?(?:mesa|hotel|passagem|voo|quarto|lugar|restaurante|carro)\\b.*',
  ],
]


const RULES: Rule[] = [
  // O que ele ainda não faz. Um modelo capaz pode achar um jeito, menos numa emergência.
  ...NOT_YET.map(([what, ...forms]): Rule => ({
    re: new RegExp(`^(?:${forms.join('|')})$`, 'u'),
    quick: true,
    make: () => ({ tool: 'ainda_nao', args: { o_que: what }, ...(what === 'emergencia' ? {} : { prefersModel: true as const }) }),
  })),

  // Hora e data
  fixed(/^(?:me )?(?:(?:diz|fala|diga|fale) )?(?:que horas? (?:sao|e|tem)|as horas|que hora e)$/, 'hora', { qual: 'hora' }),
  fixed(/^(?:hoje e que dia|que dia(?: da semana)? (?:e )?hoje|que dia(?: da semana)? e|qual(?: e)? (?:a data|o dia)(?: de)?(?: hoje)?|que data e hoje)$/, 'hora', { qual: 'data' }),

  // Bateria, memória e disco
  fixed(new RegExp(`^${HOW_MUCH} bateria${LEFT}${HERE}?$`), 'estado_do_computador', { qual: 'bateria' }),
  fixed(new RegExp(`^${HOW_MUCH} (?:memoria ram|ram|memoria(?=.* (?:livre|pc|computador|notebook|note|laptop|maquina|windows)$))${LEFT}${HERE}?$`), 'estado_do_computador', { qual: 'memoria' }),
  fixed(new RegExp(`^${HOW_MUCH} espaco(?: (?:livre|disponivel|em disco))?${LEFT}(?:${HERE}| (?:de|do|no|em) (?:hd|ssd|disco))$`), 'estado_do_computador', { qual: 'disco' }),
  fixed(/^(?:a )?bateria$/, 'estado_do_computador', { qual: 'bateria' }, true),
  fixed(new RegExp(`^(?:como (?:esta|ta|anda)|mostra|ve|veja|qual(?: e)?)(?: o estado d[oe]| o)? ${PC}$`), 'estado_do_computador', {}, true),

  // Ler a janela da frente
  {
    re: /^(?:(?:le|leia|ler|ve|veja|olha|olhe)(?: (?:para|pra))?(?: o que (?:esta|ta|tem|ha|diz)(?: escrito)?)?|(?:o )?que (?:e que )?(?:esta|ta|tem|ha|diz)(?: escrito)?)(?: (?:a|essa|esta|na|nessa|nesta|minha|aqui|ai))*(?: (?:tela|janela|pagina))$/,
    quick: true,
    make: () => ({ tool: 'ler_tela', args: {}, prefersModel: true }),
  },

  // Som e brilho
  ...levels(SOUND, 'volume'),
  ...levels('(?:brilho|claridade)(?: da tela)?', 'brilho'),
  fixed(new RegExp(`^(?:muta|mute|mutar|silencia|silencie|silenciar|tira|tire|tirar|desliga|desligue|desligar|corta|corte) (?:o )?${SOUND}(?: d[oe] ${PC})?$`), 'volume', { mudo: true }),
  fixed(new RegExp(`^(?:muta|mute|mutar|silencia|silencie|silenciar) ${PC}$`), 'volume', { mudo: true }),
  fixed(new RegExp(`^(?:desmuta|desmute|desmutar|volta|volte|voltar|liga|ligue|ligar|ativa|ative|ativar|devolve|devolva)(?: com)? (?:o )?${SOUND}(?: d[oe] ${PC})?$`), 'volume', { mudo: false }),
  fixed(/^(?:muta|mute|mudo|silencio|sem som)$/, 'volume', { mudo: true }, true),
  fixed(/^(?:desmuta|desmute)$/, 'volume', { mudo: false }, true),
  fixed(new RegExp(`^(?:${V.up})(?: mais)?(?: um pouco| um pouquinho)?$`), 'volume', { mudar: 10 }, true),
  fixed(new RegExp(`^(?:abaixa|abaixe|abaixar|diminui|diminua)(?: mais)?(?: um pouco| um pouquinho)?$`), 'volume', { mudar: -10 }, true),

  // Música
  fixed(/^(?:(?:pula|pule|pular|passa|passe|passar|toca|toque|tocar|coloca|bota|vai|poe)(?: (?:para|pra))?(?: a)? )?(?:proxima)(?: (?:musica|faixa|video))$/, 'musica', { fazer: 'proxima' }),
  fixed(/^(?:pula|pule|pular|passa|passe|passar)(?: (?:a|essa|esta))? (?:musica|faixa)$/, 'musica', { fazer: 'proxima' }),
  fixed(/^(?:proxima|pula|pula essa)$/, 'musica', { fazer: 'proxima' }, true),
  fixed(/^(?:(?:volta|volte|voltar|toca|toque|coloca|bota)(?: (?:para|pra))?(?: a)? )?(?:musica|faixa) (?:anterior|passada|de antes)$/, 'musica', { fazer: 'anterior' }),
  fixed(/^(?:volta|volte|voltar)(?: (?:a|uma|essa))? (?:musica|faixa)$/, 'musica', { fazer: 'anterior' }),
  fixed(new RegExp(`^(?:pausa|pause|pausar|despausa|despause|da play|dar play|da um play)(?: (?:a|o|na|no|essa|esse|em))? ${SONG}$`), 'musica', { fazer: 'tocar-pausar' }),
  // "Para vídeo" também responde "para qual formato?".
  fixed(new RegExp(`^(?:para|pare|parar|continua|continue|retoma|retome|solta|solte|toca|toque)(?: (?:a|o|na|no|essa|esse|de tocar a|de tocar))? ${SONG}$`), 'musica', { fazer: 'tocar-pausar' }, true),
  fixed(/^(?:pausa|pause|despausa|despause|play|da play|da um play)$/, 'musica', { fazer: 'tocar-pausar' }, true),

  // Energia
  fixed(new RegExp(`^(?:bloqueia|bloqueie|bloquear|trava|trave|travar|tranca|tranque|trancar) (?:${PC}|a tela|minha tela)$`), 'energia', { fazer: 'bloquear' }),
  fixed(new RegExp(`^(?:suspende|suspenda|suspender|hiberna|hiberne|hibernar) ${PC}$`), 'energia', { fazer: 'suspender' }),
  fixed(new RegExp(`^(?:${V.set}) ${PC} (?:pra|para) (?:dormir|descansar)$`), 'energia', { fazer: 'suspender' }),
  fixed(new RegExp(`^(?:desliga|desligue|desligar) ${PC}$`), 'energia', { fazer: 'desligar' }),
  fixed(new RegExp(`^(?:reinicia|reinicie|reiniciar) ${PC}$`), 'energia', { fazer: 'reiniciar' }),
  fixed(/^(?:cancela|cancele|cancelar|aborta|aborte) (?:o |a )?(?:desligamento|reinicializacao|reinicio)$/, 'energia', { fazer: 'cancelar' }),
  fixed(new RegExp(`^nao (?:desliga|desligue|reinicia|reinicie)(?: mais)?(?: ${PC})?$`), 'energia', { fazer: 'cancelar' }),
  fixed(/^(?:cancela|cancele|cancelar)$/, 'energia', { fazer: 'cancelar' }, true),

  // Print
  fixed(/^(?:tira|tire|tirar|faz|faca|fazer|bate|bata|bater)(?: (?:um|uma|o))? (?:prints?|printscreen|print screen|screenshot|captura|captura de tela|foto da tela)(?: (?:da|de|na)(?: minha)? tela)?$/, 'captura_de_tela', {}),
  fixed(/^(?:printa|printe|printar|captura|capture|capturar)(?: a)?(?: minha)? tela$/, 'captura_de_tela', {}),

  // Pesquisa. "Pesquisa isso" não diz o quê: quem sabe é a conversa.
  {
    re: new RegExp(`^(?:${V.search})(?: (?:por|sobre))? (?<q>.+) (?:no|na|nas|nos|pelo|pela|em) (?<w>${PLACE_WORD})$`, 'd'),
    make: (part) => search(part('q'), searchPlace(fold(part('w')))),
  },
  {
    re: new RegExp(`^(?:${V.search}) (?:no|na|nas|nos|pelo|pela) (?<w>${PLACE_WORD})(?: (?:por|sobre))?[ ,:]+(?<q>.+)$`, 'd'),
    make: (part) => search(part('q'), searchPlace(fold(part('w')))),
  },
  {
    re: /^(?:pesquisa|pesquise|pesquisar)(?: (?:por|sobre))? (?<q>.+)$/d,
    quick: true,
    make: (part) => {
      const step = search(part('q'), 'google')
      return step && { ...step, prefersModel: true }
    },
  },
  {
    // Não é um pedido, mas a resposta só está na internet de hoje. Um modelo capaz pesquisa e lê.
    re: new RegExp(`^(?<q>${TODAY})$`, 'd'),
    quick: true,
    make: (part) => ({ tool: 'pesquisar_na_web', args: { texto: part('q'), onde: 'google' }, prefersModel: true }),
  },

  // Achar arquivos
  {
    // "Tem algum PDF de contrato nos meus documentos?" Numa conversa, só quando ela diz onde.
    re: new RegExp(
      `^(?:tem|existe|ha|(?:eu )?(?:tenho|salvei|guardei|baixei))(?: (?:algum|alguma|alguns|algumas|um|uma|o|a))? (?<k>${FILE_WORD})(?: (?:chamad[oa]s?|com o nome(?: de)?|do|da|de|dos|das|sobre|com) (?<q>.+?))?(?: (?:salv|guardad|baixad)[oa]s?)?(?: (?:aqui )?(?:em|n[oa]s?|la n[oa]s?)(?: (?:meu|minha|meus|minhas))? (?:(?<w>${FOLDER})|(?<p>computador|pc|notebook))| aqui)?$`,
      'd',
    ),
    make: (part, o) => {
      const [kind, folder] = [kindOf(fold(part('k'))), part('w')]
      if ((!part('q') && !kind) || (!o.quick && !folder && !part('p'))) return null
      return { tool: 'procurar_arquivos', args: { nome: part('q'), ...(kind ? { formato: kind } : {}), ...(folder ? { pasta: folder } : {}) } }
    },
  },
  {
    re: new RegExp(`^(?<v>${V.find})(?: (?<whose>o|a|os|as|um|uma|meu|minha|meus|minhas|aquele|aquela|aqueles|aquelas))? (?<k>${FILE_WORD})(?: (?:chamad[oa]s?|com o nome(?: de)?|com nome(?: de)?|de nome|que (?:se )?chama|do|da|de|dos|das|sobre|com))?(?: (?:o |a )?(?<q>.+))?$`, 'd'),
    make: (part, o) => {
      const kind = kindOf(fold(part('k')))
      const name = part('q')
      if (!name && !kind) return null
      // "Procura um vídeo de bolo" é da internet; "cadê o vídeo" e "acha meu vídeo" são daqui.
      const here = /^(?:cade|onde)/.test(fold(part('v'))) || /^(?:me|mi|aq)/.test(fold(part('whose')))
      if ((kind === 'video' || kind === 'musica') && !here) return o.quick && name ? { tool: 'pesquisar_na_web', args: { texto: name, onde: 'youtube' } } : null
      return { tool: 'procurar_arquivos', args: { nome: name, ...(kind ? { formato: kind } : {}) } }
    },
  },

  // Apagar: só com a palavra "arquivo", "pasta" ou parecida, e sempre com a pergunta antes.
  {
    re: new RegExp(`^(?:${V.remove})(?: (?:o|a|meu|minha|esse|essa|este|esta|aquele|aquela))? (?<k>arquivo|pasta|pdf|planilha|documento|apresentacao|foto|imagem|print|video|musica|audio)(?: (?:chamad[oa]|com o nome(?: de)?|com nome(?: de)?|de nome))? (?<q>.+?)(?: (?:que (?:esta|ta|fica) )?(?:d[eoa]s?|n[oa]s?|em|la n[oa]s?) (?:(?:meus?|minhas?) )?(?<w>${FOLDER}))?$`, 'd'),
    make: (part) => {
      const [kind, folder] = [kindOf(fold(part('k'))), part('w')]
      return { tool: 'apagar', args: { caminhos: [part('q')], ...(kind ? { formato: kind } : {}), ...(folder ? { pasta: folder } : {}) }, prefersModel: true, sure: true }
    },
  },

  // Janelas
  fixed(
    /^(?:me )?(?:(?:mostra|mostre|lista|liste|diz|diga|fala|ve|veja) )?(?:quais|que|as|o que)(?: (?:janelas?|programas?|aplicativos?|apps?))?(?: que)? (?:estao|tao|esta|ta|tem|eu tenho|tenho)?(?: (?:janelas?|programas?|aplicativos?|apps?))? ?abert[oa]s?(?: (?:no|nesse|neste|aqui no|no meu) (?:computador|pc|notebook|note))?$/,
    'janela',
    { fazer: 'listar' },
    true,
  ),
  fixed(/^(?:minimiza|minimize|minimizar|esconde|esconda|esconder)(?: tudo| todas(?: as janelas)?| as janelas)$/, 'janela', { fazer: 'minimizar', qual: 'todas' }),
  fixed(/^(?:mostra|mostre|mostrar|vai pra|vai para|ir para)(?: a| minha)? area de trabalho$/, 'janela', { fazer: 'minimizar', qual: 'todas' }),
  fixed(/^(?:fecha|feche|fechar) (?:essa|esta|a) (?:aba|guia)$/, 'teclas', { teclas: 'ctrl+w' }),
  {
    re: /^(?<v>minimiza|minimize|minimizar|maximiza|maximize|maximizar|fecha|feche|fechar)(?: (?:(?:essa|esta|a) (?:janela|tela)|isso|isto))?$/d,
    quick: true,
    make: (part) => ({ tool: 'janela', args: { fazer: moveNamed(part('v')) } }),
  },
  {
    re: /^(?<v>minimiza|minimize|minimizar|maximiza|maximize|maximizar)(?: (?:a janela (?:do|da|de)|(?<art>o|a|os|as)))? (?<t>.+)$/d,
    make: (part, o) => ({ tool: 'janela', args: { fazer: moveNamed(part('v')), qual: part('t'), artigo: fold(part('art')), ...onlyPrograms(o) } }),
  },
  {
    re: new RegExp(`^(?:${V.close})(?: (?:(?<k>a janela (?:do|da|de)|(?:o|a) (?:programa|aplicativo|app|site)(?: d[oa])?)|(?:o|a) jogo(?: d[oa])?|(?<art>o|a|os|as)))? (?<t>.+)$`, 'd'),
    make: (part, o) => ({ tool: 'janela', args: { fazer: 'fechar', qual: part('t'), artigo: fold(part('art')), ...onlyPrograms(o) }, ...(part('k') ? { sure: true as const } : {}) }),
  },
  {
    re: /^(?:traz|traga|trazer|volta|volte|vai|muda|mude|troca|troque|foca|foque|mostra|mostre)(?: (?:pro|pra|para o|para a|no|na|o|a))? (?<t>.+?)(?<f> (?:pra|para a?) ?frente)?$/d,
    quick: true,
    make: (part) => ({ tool: 'janela', args: { fazer: 'trazer', qual: part('t') } }),
  },

  // Abrir
  {
    re: /^(?:abre|abra|abrir)(?: (?:o|a))? (?<n>primeir[oa]|segund[oa]|terceir[oa]|quart[oa]|quint[oa])(?: (?:arquivo|pasta|item))?$/d,
    make: (part) => ({ tool: 'abrir_achado', args: { numero: ORDINALS[fold(part('n'))] ?? 1 } }),
  },
  fixed(/^(?:abre|abra|abrir)(?: (?:ele|ela|esse|essa|este|esta|isso))?$/, 'abrir_achado', { numero: 1 }, true),
  {
    re: new RegExp(`^(?:${V.open}|${V.enter})(?<some> (?:um|uma))? (?:(?<art>o|a|os|as|no|na|nos|nas|meu|minha|meus|minhas|aquel[ea]s?|em) )?(?:(?<k>site|pagina|programa|aplicativo|app|jogo|${FILE_WORD})(?: (?:do|da|de|dos|das|chamad[oa]))? )?(?<t>.+)$`, 'd'),
    make: (part, o) => open(part, o),
  },
  {
    re: new RegExp(`^(?:${V.start}) (?:(?<art>o|a|os|as) )?(?:(?<k>programa|aplicativo|app|jogo)(?: (?:do|da|de))? )?(?<t>.+)$`, 'd'),
    quick: true,
    make: (part, o) => open(part, o),
  },

  // Teclado
  {
    re: /^(?:aperta|aperte|apertar|pressiona|pressione|pressionar|tecla|tecle)(?: (?:a|o|na|no))?(?: (?:tecla|botao))? (?<k>.+)$/d,
    quick: true,
    make: (part) => {
      const combo = keyCombo(part('k'))
      return combo ? { tool: 'teclas', args: { teclas: combo } } : null
    },
  },
]

const moveNamed = (verb: string) => (/^mini/i.test(verb) ? 'minimizar' : /^maxi/i.test(verb) ? 'maximizar' : 'fechar')
/** Fora dos pedidos rápidos vale só o nome do programa: "fecha o caixa" não fecha a caixa de entrada, nem "minimiza o risco" uma página. */
const onlyPrograms = (o: OrderOptions) => (o.quick ? {} : { so_programa: true })

function open(part: Part, o: OrderOptions): Step | null {
  // "O arquivo de orçamento que eu mexi ontem": o nome acaba antes do "que".
  const [name, word, art] = [part('t').replace(/ que (?:eu|a gente|você|vc|tá|está) .+$/i, ''), fold(part('k')), fold(part('art'))]
  const plain = fold(name)
  // "Abre uma cafeteria" é uma ideia; "abre a mente" e "abre mão" são jeitos de falar.
  if ((part('some') && !word && !o.quick) || /^(?:mao|mente|jogo|espaco|caminho|conversa|parenteses|nova? |outr[oa] )/.test(plain)) return null
  const kind = /^(?:site|pagina)$/.test(word) ? 'site' : /^(?:programa|aplicativo|app|jogo)$/.test(word) ? 'programa' : /^pastas?$/.test(word) ? 'pasta' : word ? 'arquivo' : null
  const format = kind === 'arquivo' ? kindOf(word) : null
  // "Abre meus documentos": o nome é a própria pasta.
  if (kind === 'arquivo' && !format && !name) return null
  const article = /^(?:no|na|nos|nas)$/.test(art) ? art.replace(/^n/, '') : /^[oa]s?$/.test(art) ? art : ''
  if (!o.quick && !art && !kind && !/[.\\/]/.test(name) && plain.split(' ').length > 2) return null
  const sure = !!kind && !part('some') && word !== 'jogo'
  return { tool: 'abrir', args: { alvo: name, artigo: article, ...(kind ? { tipo: kind } : {}), ...(format ? { formato: format } : {}) }, ...(sure ? { sure: true as const } : {}) }
}

/** "Digita bom dia": o que vem depois vai do jeito que foi dito. */
const TYPE = /^(?:(?:digita|digite|digitar)(?: ai| aqui)?[ ,:]+|(?:escreve|escreva|escrever) (?:ai|aqui)[ ,:]+)(?<q>.+)$/ds

function single(p: Piece, o: OrderOptions): Step | null {
  for (const rule of RULES) {
    if (rule.quick && !o.quick) continue
    const m = rule.re.exec(p.plain)
    if (!m) continue
    const part: Part = (name) => {
      const at = m.indices?.groups?.[name]
      return at ? p.text.slice(at[0], at[1]).trim() : ''
    }
    const step = rule.make(part, o)
    if (step) return step
  }
  return null
}

const SEPARATOR = /\s*[,;]\s*(?:e |depois |e depois |ai )?|\s+(?:e(?: depois| entao| ai| tambem)?|depois)\s+/g
/** Verbos que a pessoa não repete: "abre o Chrome e o Spotify". */
const SHARED = new RegExp(`^(?:(?:${V.open}|${V.close}|minimiza|minimize|minimizar|maximiza|maximize|maximizar)) `)

function several(p: Piece, o: OrderOptions): Step[] | null {
  const parts: Piece[] = []
  let from = 0
  for (const m of p.plain.matchAll(SEPARATOR)) {
    parts.push(trim(cut(p, from, m.index)))
    from = (m.index ?? 0) + m[0].length
  }
  parts.push(trim(cut(p, from)))
  if (parts.length < 2 || parts.length > MAX_STEPS) return null
  const steps: Step[] = []
  let verb = ''
  for (const part of parts) {
    const typed = o.quick ? typing(part) : null
    let step = typed ?? single(part, o)
    const shared = SHARED.exec(part.plain)?.[0]
    if (shared) verb = shared
    else if (!step && verb) step = single({ plain: verb + part.plain, text: verb + part.text }, o)
    if (!step) return null
    steps.push(step)
  }
  return steps
}

function typing(p: Piece): Step | null {
  const at = TYPE.exec(p.plain)?.indices?.groups?.q
  return at ? { tool: 'escrever', args: { texto: p.text.slice(at[0], at[1]).trim() } } : null
}

/** A fala sem o chamado e a cortesia em volta: "Jarvis, por favor, abre o Chrome pra mim" vira "abre o Chrome". */
export function core(text: string, o: OrderOptions): Piece | null {
  const flat = text.normalize('NFC').trim()
  let p = trim({ plain: fold(flat), text: flat })
  const name = wordsOf(o.assistantName).join('[^\\p{L}\\p{N}]*')
  const calls = name ? new RegExp(`^(?:(?:ei|hey|oi|ola|o|e ai|ok|okay|opa) )?${name}(?:[ ,.!:?]+|$)`, 'u') : null
  if (calls) p = without(p, calls)
  p = without(p, POLITE_START)
  // "Bom dia, Jarvis! Abre o Spotify"
  if (calls) p = without(p, calls)
  const asking = without(p, ASKING)
  // Numa conversa, "abrir uma loja" conta um plano; quem pede diz "abre" ou "pode abrir".
  if (!o.quick && asking === p && /^\p{L}{2,}[aei]r\b/u.test(p.plain)) return null
  p = asking
  if (o.quick) {
    const wanted = without(p, WANTING)
    // "Quero abrir uma cafeteria" é a ideia de alguém, não um pedido ao computador.
    if (wanted !== p && PLAN_TO_OPEN.test(wanted.plain)) return null
    p = wanted
  }
  p = without(p, /^me (?=mostra|fala|diz|abre|acha|procura|encontra)/)
  return p
}

const THANKS = '(?:(?:ob)?rigad(?:[oa]|ao)|brigad(?:[oa]|ao)|valeu|vlw|agradecid[oa])'
const BYE = '(?:tchau|ate (?:mais|logo|depois|amanha|breve)|falou|fui)'
const AROUND = '(?:muito|mesmo|demais|ta(?: bom)?|ok|beleza|blz|certo|perfeito|otimo|show|legal|ah|entao|viu|cara|mano|pela ajuda|por tudo|por enquanto|por hoje|(?:era )?so isso|nao(?: precisa)?|precisa nao)'
const COURTESY = new RegExp(`^(?=(?:.* )?(?:${THANKS}|${BYE})(?: |$))(?:(?:${THANKS}|${BYE}|${AROUND})(?: |$))+$`)
/** "Valeu, Jarvis!", "tchau": a resposta já está pronta. Um modelo pequeno levou 6 s para responder a um "valeu". */
function courtesy(text: string, o: OrderOptions): Step | null {
  const plain = ` ${wordsOf(text).join(' ')} `.replace(` ${wordsOf(o.assistantName).join(' ')} `, ' ').trim()
  if (!COURTESY.test(plain)) return null
  return { tool: 'cortesia', args: { qual: new RegExp(`(?:^| )${BYE}(?: |$)`).test(plain) ? 'tchau' : /(?:^| )nao(?: |$)/.test(plain) ? 'dispensa' : 'obrigado' } }
}

export function parseOrders(text: string, o: OrderOptions): Step[] | null {
  if (!text.trim() || text.length > 600) return null
  const polite = o.quick && courtesy(text, o)
  if (polite) return [polite]
  const whole = core(text, o)
  if (!whole) return null
  if (o.quick) {
    const typed = typing(whole)
    // O reconhecimento de voz põe ponto final em tudo; a pergunta e a exclamação são da frase.
    const end = /[!?…]+$/.exec(text.trim())?.[0] ?? ''
    if (typed) return [{ ...typed, args: { texto: `${String(typed.args.texto)}${end}` } }]
  }
  const p = without(whole, POLITE_END)
  if (!p.plain || (!o.quick && p.plain.split(/\s+/).length > MAX_WORDS)) return null
  // Uma busca pode ter "e" no meio: "pesquisa no Google pão e bolo" é um pedido só.
  const search = new RegExp(`^(?:${V.search}) `).test(p.plain) && single(p, o)
  if (search) return [search]
  const steps = several(p, o) ?? []
  if (steps.length) return steps
  const step = single(p, o)
  return step ? [step] : null
}

/** Uma conversa em que a pessoa quer que ele mexa no computador, ainda que a regra não entenda o quê. */
const ON_FILES =
  /\b(?:abr[aei]|fech[ae]|procur|ach[ae]|encontr|cade|le|leia|ler|olh[ae]|ve|vej|ver|mostr|list[ae]|cri[ae]|mov[ae]|copi[ae]|apag|exclu|renome|salv[ae]|resum|analis|junt[ae]|organiz)\p{L}*(?: \S+){0,4}? (?:arquivos?|pastas?|pdfs?|planilhas?|documentos?|excel|word|prints?)\b/u
const IN_PLACES = /\b(?:em|na|no|nos|da|do|dos) (?:minha |meus? )?(?:downloads?|desktop|area de trabalho|lixeira)\b|\b(?:em|nos|dos) meus (?:documentos|arquivos)\b|\.(?:pdf|docx?|xlsx?|pptx?|txt|md|csv)\b/
const ON_SCREEN = /\b(?:(?:abr[aei]|fech[ae]|minimiz[ae]|maximiz[ae])r? (?:o|a|os|as) (?:programa|aplicativo|app|site|navegador|janela)|(?:na|a|minha) (?:minha )?tela|janela aberta|(?:no|do|neste|deste|meu) (?:meu )?(?:computador|pc|notebook))\b/
export function asksForComputer(text: string): boolean {
  const plain = fold(text)
  return ON_SCREEN.test(plain) || ON_FILES.test(plain) || IN_PLACES.test(plain)
}

const POLITE = '^(?:(?:e|ai|entao|agora|me|por favor|pode|podia|voce pode|voce consegue|consegue|da pra|quero que voce|preciso que voce) )*'
const DOES =
  '(?:abr(?:e|a|ir)|fech(?:a|e|ar)|minimiz\\w+|maximiz\\w+|paus(?:a|e|ar)|toc(?:a|ar)|toque|clic(?:a|ar)|clique|digit(?:a|e|ar)|pesquis(?:a|e|ar)|procur(?:a|e|ar)|busc(?:a|ar)|busque|renomei\\w+|mov(?:e|a|er)|copi(?:a|e|ar)|col(?:a|e|ar)|salv(?:a|e|ar)|anot(?:a|e|ar)|guard(?:a|e|ar)|imprim(?:e|a|ir)|mand(?:a|e|ar)|envi(?:a|e|ar)|baix(?:a|e|ar)|instal(?:a|e|ar)|desinstal(?:a|e|ar)|apag(?:a|ar)|apague|exclu(?:i|a|ir)|delet(?:a|e|ar)|rod(?:a|e|ar)|execut(?:a|e|ar)|lig(?:a|ar)|ligue|deslig(?:a|ar)|desligue|aument(?:a|e|ar)|abaix(?:a|e|ar)|diminu(?:i|a|ir)|coloc(?:a|ar)|coloque|bot(?:a|e|ar)|poe|ponha)'
const ACTS = new RegExp(`${POLITE}${DOES}\\b`)
const ON_HAND =
  /\b(?:janelas?|abas? abertas?|(?:programas?|aplicativos?|apps?) (?:que )?(?:estao |tao |esta |ta )?(?:abertos?|instalados?|rodando)|(?:tem|existe|cade|onde|quais|alguma?|meus?|minhas?) (?:\S+ )?(?:arquivos?|pdfs?|planilhas?|documentos?|pastas?)|area de trabalho|downloads|lixeira|(?:o|esse|nesse|do|no) som|wi-?fi|bluetooth|volume|brilho|bateria|na internet|no google|no youtube)\b/
/** Ele ofereceu fazer algo, ou perguntou qual: a resposta da pessoa completa o pedido. */
const OFFERED = /(?:\b(?:quer que eu|posso|devo) (?:pesquis|procur|abr|cri|mov|apag|fech|salv|anot|le|copi)\w*|\b(?:qual|que|quais) (?:\S+ )?(?:arquivos?|pastas?|programas?|janelas?|sites?)\b).*\?\s*$/

/**
 * Num pedido rápido, a frase é para fazer algo no computador? Com as ferramentas à mão, um modelo
 * pequeno usa uma para tudo: medido, abriu o navegador até para "o que você acha de vender bolo?".
 */
export function asksForTools(text: string, saidBefore = ''): boolean {
  const plain = fold(text).trim()
  return asksForComputer(text) || ACTS.test(plain) || ON_HAND.test(plain) || OFFERED.test(fold(saidBefore))
}
