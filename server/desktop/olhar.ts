// "Olha isso aqui": reconhecer, sem gastar o modelo, que a pessoa está mostrando algo e quer que
// ele olhe pela câmera. Errar para mais abre a câmera sem ninguém ter pedido, então a regra só
// diz sim quando a frase aponta para algo que está ali, na mão ou na frente dela.

import { fold, wordsOf } from './texto'

export interface LookOptions {
  /** Um chamado rápido ou uma ligação com a câmera aberta: "o que é isso?" fala do que está na frente. */
  near: boolean
  /** Uma foto da câmera foi mostrada há pouco: "e esse aqui?" quer dizer outra. */
  shown: boolean
  /** Os dois acabaram de falar de algo que não é uma foto: "isso" pode ser o que ele disse. */
  talking: boolean
  assistantName: string
}

const re = (...parts: string[]) => new RegExp(parts.join('|'))

const THIS = '(?:n|d)?(?:isso|isto|ess[ea]s?|est[ea]s?)'
const LOOK = '(?:olha|olhe|olhar|olhada|veja|ve|ver|repara|repare|espia|observa|observe|enxerga|confere|confira|examina|examine)'
const READ = '(?:le|leia|ler|traduz|traduza|traduzir|transcreve|transcreva|decifra|decifre)'
const TELL = '(?:identifica|identifique|reconhece|reconheca|descreve|descreva|adivinha|adivinhe)'
const I_AM = '(?:eu )?(?:to|tou|estou|tava|estava)'

/** O que ele acharia no computador, e não na frente da câmera. */
const ON_THE_COMPUTER = re(
  '\\b(?:telas?|janelas?|paginas?|sites?|abas?|links?|pastas?|arquivos?|pdfs?|planilhas?|documentos?|slides?|e-?mails?|mensage(?:m|ns)|navegador|videos?|musicas?|filmes?|series?|som|audios?|prints?|programas?|aplicativos?|apps?|area de trabalho|desktop|erros?|codigos?|conversas?)\\b',
)
/** Do que se fala sem mostrar. */
const ABSTRACT =
  '(?:ideias?|nichos?|cenarios?|planos?|caminhos?|opc(?:ao|oes)|propostas?|negocios?|projetos?|mercados?|numeros?|contas?|calculos?|textos?|respostas?|perguntas?|problemas?|situac(?:ao|oes)|pontos?|lados?|argumentos?|historias?|papo|possibilidades?|estrategias?|modelos?|exemplos?|casos?|dados?|valor(?:es)?|precos?|quest(?:ao|oes)|temas?|assuntos?|coisas? (?:toda|que)|parada toda|dias?|horas?|data|mes|mese?s|anos?|semanas?|vez(?:es)?|momentos?|motivos?|razao|parte|tipos?|jeito|forma|frases?|palavras?|metas?|decis(?:ao|oes)|etapas?|passos?|riscos?|tarefas?|resultados?|barulhos?|cheiros?)'
/** Pedido para mexer no computador: "fecha isso aqui" não é para olhar. */
const DO_SOMETHING =
  /^(?:abre|abra|abrir|fecha|feche|apaga|apague|exclui|exclua|deleta|copia|copie|cola|cole|salva|salve|manda|mande|envia|envie|digita|digite|escreve|escreva|minimiza|maximiza|move|mova|renomeia|renomeie|baixa|baixe|instala|instale|pesquisa|pesquise|procura|procure|busca|busque|toca|toque|pausa|pause|aumenta|diminui|clica|clique|seleciona|imprime|cria|crie|coloca|coloque|bota|guarda|lembra|esquece|anota|anote|resume|resuma)\b/

const CAMERA = '(?:camera|webcam|web cam)'
/** A câmera deste computador, e não a do celular que a pessoa quer comprar. */
const MY_CAMERA = `(?:a |na |pela |da |minha |a minha |na minha |pela minha |sua |a sua |na sua |pela sua )*${CAMERA}(?! (?:d[aeo]s?|que|ip|digital|profissional|frontal|traseira|de) (?!computador|notebook|note|pc|laptop))`

const BY_CAMERA = re(
  // "usa a câmera", "liga a câmera e me diz o que você vê", "olha na câmera"
  `\\b(?:usa|use|usar|usando|liga|ligue|ligar|ativa|ative|ativar|acessa|acesse|acessar|${LOOK.slice(3, -1)}|vendo|olhando) (?:so |ai |aqui |bem )?${MY_CAMERA}`,
  `\\b(?:abre|abra|abrir) ${MY_CAMERA},? (?:e|pra|para) (?:me )?(?:${LOOK}|${READ}|${TELL}|diz|diga|fala|fale|dizer|falar|conta|conte|responde)`,
  // "o que você vê na câmera?", "lê pela câmera", "tô mostrando na câmera"
  `\\b(?:o que|quem|quant[oa]s?|qual|que cor|${LOOK}|${READ}|${TELL}|vendo|enxergando|mostrando|segurando|aparec\\w+|${THIS}|aqui)\\b.{0,40}\\b(?:pela|na|da) (?:minha |sua )?${CAMERA}(?! (?:d[aeo]s?|que) (?!computador|notebook|note|pc|laptop))`,
  `\\b(?:pela|na) (?:minha |sua )?${CAMERA}\\b.{0,30}\\b(?:o que|${THIS}|aqui|${READ}|${LOOK})\\b`,
)
/** "Abre a câmera" sozinho é o aplicativo; "a câmera não abre" e "desliga a câmera" não são pedidos para olhar. */
const NOT_BY_CAMERA = re(
  `\\b(?:desliga|desligue|fecha|feche|tampa|tampe|bloqueia|bloqueie|para de|pare de|nao (?:quero|precisa|usa|use|olha|olhe|liga|ligue|abre|abra|funciona|esta|ta|liga|aparece))\\b.{0,30}\\b${CAMERA}`,
  `\\b${CAMERA}\\b.{0,20}\\b(?:nao|parou|quebrou|quebrada|ruim|travou|desligad[ao])\\b`,
  `\\b(?:compr\\w+|vend\\w+|preco|quanto custa|quanto e)\\b.{0,30}\\b${CAMERA}`,
)

/** Não deixa dúvida: a coisa está na mão, na frente dela, ou é ela mesma. */
const RIGHT_HERE = re(
  '\\bna(?:s)? minhas? maos?\\b.*',
  `\\b(?:o que|quant[oa]s?|que|qual)\\b.{0,30}\\b${I_AM} (?:segurando|mostrando|vestindo|vestid[ao]|usando|com na mao)\\b`,
  `\\b${I_AM} (?:te |lhe )?(?:mostrando|segurando) (?:${THIS}|aqui|um|uma|o que)\\b`,
  '\\b(?:que|o que) eu tenho (?:aqui )?na mao\\b',
  '\\bquantos dedos\\b',
  // "Tá me vendo?", "consegue me ver?", "o que você tá vendo?"
  '\\b(?:ta|esta|consegue|da pra|voce) me (?:vendo|ver|enxergando|enxergar)\\b',
  '\\b(?:ta|esta) me vendo\\b',
  '\\bme ve\\?$',
  '^(?:e )?(?:me (?:diz|fala|conta) )?o que (?:e que )?(?:voce |vc |ce |tu )?(?:ta |esta |consegue |ve |enxerga )?(?:vendo|ver|enxergando|enxergar|ve|enxerga)(?: (?:ai|aqui|agora|na minha frente|em mim))*\\??$',
  // "Olha pra mim", "olha minha cara", "como eu tô hoje?"
  `\\b${LOOK} (?:pra|para|em) mim\\b`,
  `\\b${LOOK} (?:so |bem )?(?:pra |para |n?o |n?a )?(?:o |a )?(?:meu|minha) (?:rosto|cara|roupa|cabelo|barba|camisa|camiseta|mao|dente|pele|olho|braco|mesa|quarto|sala|oculos|vestido|blusa|look|tatuagem)\\b`,
  `^como (?:e que )?(?:eu )?(?:to|tou|estou)(?: (?:hoje|vestid[ao]|na foto|de roupa|com essa roupa))*\\??$`,
  `\\bque (?:roupa|camisa|camiseta|blusa|cor de \\w+) ${I_AM}\\b`,
  `\\b(?:tira|tire|tirar|bate|bata|bater) (?:uma |outra )?fot(?:o|inho|inha)s?\\b`,
)

/** Aponta para algo com "aqui": "olha isso aqui", "lê esse rótulo aqui", "que planta é essa aqui?" */
const THIS_HERE = new RegExp(`\\b${THIS}(?: (?!${ABSTRACT}\\b)\\p{L}+){0,2} aqui\\b(?! (?:que|e que|na|no|em|do|da)\\b)`, 'u')
/** Pede para olhar, ler ou dizer o que é uma coisa: "olha essa planta", "que bicho é esse?" */
const LOOK_AT = re(
  `\\b${LOOK} (?:so |bem |ai |aqui |uma |a )*${THIS}\\b(?! (?:${ABSTRACT}|que|e|ai que|aqui que)\\b)`,
  `\\b(?:da|de|dar) uma (?:olhada|olhadinha|espiada) (?:aqui )?(?:${THIS}|aqui)\\b(?! ${ABSTRACT}\\b)`,
  `\\b${LOOK} (?:so |bem )?aqui\\b(?! (?:que|no|na|em)\\b)`,
  `\\b(?:${READ}|${TELL}) (?:pra mim |para mim )?(?:o que (?:esta|ta) escrito|${THIS})\\b(?! (?:${ABSTRACT}|que)\\b)`,
  '\\bo que (?:esta|ta) escrito (?:aqui|n?isso|n?ess[ea]|n?est[ea])\\b',
  `\\b(?:que|qual|quais) (?!${ABSTRACT}\\b)\\p{L}+(?: \\p{L}+)? (?:e|sao|seria) ${THIS}(?: aqui)?\\??$`,
  `\\bo que (?:e|sao|seria) ${THIS}(?: (?!${ABSTRACT}\\b)\\p{L}+)? aqui\\b`,
  `\\bo que (?:e|sao|seria) (?:ess[ea]s?|est[ea]s?) (?!${ABSTRACT}\\b)\\p{L}+\\??$`,
  `\\b(?:ta|esta|consegue|da pra) (?:vendo|ver|enxergando|enxergar|ler) (?:${THIS}|aqui)\\b(?! (?:${ABSTRACT}|que)\\b)`,
)
const LOOK_AT_U = new RegExp(LOOK_AT.source, 'u')
const A_THING = new RegExp(`\\b(?:n|d)?(?:ess[ea]s?|est[ea]s?) (?!${ABSTRACT}\\b)\\p{L}{3,}`, 'u')
/** "Essa roupa combina com a festa?" fala de uma coisa que ele só saberia vendo. */
export const pointsAtThing = (text: string) => A_THING.test(fold(text))

/** Só vale com a câmera por perto: "o que é isso?", "quanto vale isso?", "qual desses é melhor?" */
const THIS_ALONE = new RegExp(
  `\\b(?:o que|que|qual|quais|quem|quant[oa]s?|como|pra que|para que|serve|isso e|e bom|e boa)\\b(?! ${ABSTRACT}\\b).{0,40}\\b${THIS}(?: (?!${ABSTRACT}\\b)\\p{L}+)?\\??$|\\bqual d(?:ess|est)[ea]s\\b(?! ${ABSTRACT}\\b)|\\b${THIS} negocio aqui\\b`,
  'u',
)
/** "Como você vê isso?" pede opinião. */
const OPINION = /\b(?:como|onde) (?:e que )?(?:voce|vc|ce|tu) (?:ve|enxerga|olha)\b/
/** Depois de uma foto: "e isso?", "e agora?", "olha de novo", "agora esse". */
const ANOTHER = new RegExp(
  `^(?:(?:e|agora|entao) )*(?:${THIS}(?: (?:aqui|outr[oa]))*|agora|assim|(?:o |a )?outr[oa]|(?:o |a )?outro lado|do outro lado|atras)\\??$|\\b(?:${LOOK}|tenta|tente|tira|tire|foto)\\b.{0,12}\\b(?:de novo|outra vez|novamente|agora|outra)\\b|\\b(?:virei|troquei|cheguei mais perto|aproximei|melhorou|ficou melhor|e agora)\\b`,
  'u',
)

const MAX_WORDS = { near: 22, far: 12 }

/** A pessoa quer que ele olhe pela câmera agora? */
export function asksToLook(text: string, o: LookOptions): boolean {
  // Texto colado, ou uma mensagem longa, fala de outra coisa.
  if (/\n/.test(text.trim()) || /:\s*\S+(?:\s+\S+){4}/.test(text)) return false
  const name = wordsOf(o.assistantName).join(' ')
  const plain = ` ${fold(text)
    .replace(/[^\p{L}\p{N}?\s-]+/gu, ' ')
    .replace(/\s*\?+/g, '? ')
    .replace(/\s+/g, ' ')
    .trim()} `
    .replace(name ? new RegExp(` (?:(?:ei|hey|oi|ola|o|ok|opa) )?${name}(?= |\\?)`, 'u') : /$^/, ' ')
    .replace(/^ (?:(?:por favor|entao|ai|ta(?! me | vendo| escrito)|ta bom|beleza|certo|ok|ei|oi|ola|opa|hey|agora sim|pera ai|pera|calma) )+/, ' ')
    .replace(/ (?:por favor|(?<!\bolh[ae] |\bve )(?:pra|para) mim|rapidinho|obrigad[oa]|valeu)(?=\??\s*$)/g, '')
    .trim()
  const words = plain.split(' ').length
  if (!plain || words > (o.near || o.shown ? MAX_WORDS.near : MAX_WORDS.far)) return false

  if (new RegExp(`\\b${CAMERA}\\b`).test(plain)) return !NOT_BY_CAMERA.test(plain) && BY_CAMERA.test(plain)
  if (ON_THE_COMPUTER.test(plain) || DO_SOMETHING.test(plain) || OPINION.test(plain)) return false
  if (RIGHT_HERE.test(plain)) return true
  if (o.shown && ANOTHER.test(plain)) return true
  if (LOOK_AT_U.test(plain)) return true
  if (!o.near && !o.shown) return false
  return THIS_HERE.test(plain) || (!o.talking && THIS_ALONE.test(plain))
}

const MEDICINE =
  /\b(?:remedios?|medicament\w*|medicac\w+|comprimidos?|drageas?|xaropes?|antibiotic\w*|anti-?inflamatori\w*|posologia|bula|uso (?:oral|adulto|pediatrico)|via oral|vacinas?|insulina)\b/
/** Também está em rótulo de comida: "sódio 120 mg", "cápsulas de café". */
const MAYBE_MEDICINE = /\b(?:capsulas?|\d+(?:[.,]\d+)? ?(?:mg|mcg|ui))\b/
const FOOD = /\b(?:sodio|kcal|calorias?|carboidrat\w*|proteinas?|gorduras?|valor energetico|porcao|ingredientes|nutriciona\w+|cafe|bebida)\b/
/** Perguntas cuja resposta errada faz mal: para que serve, se pode tomar, quanto e com o quê. */
const HOW_TO_USE = /\b(?:serve\w*|tom(?:a|o|e|ar|ando|em)|bom|boa|dar|dou|uso|usa|usar|dose|quant[oa]s? (?:vezes|gotas)|mistur\w+|junto|faz mal|efeitos?|crianca|gravida|alergi\w+|dor|febre|pressao|adianta|ajuda|funciona|trata\w*|cura\w*)\b/

/** A foto é de um remédio? E a pergunta é sobre como usar? */
export function medicineIn(written: string, asked: string): { shown: boolean; use: boolean } {
  const said = fold(asked)
  const label = fold(written)
  const shown = MEDICINE.test(label) || MEDICINE.test(said) || (MAYBE_MEDICINE.test(label) && !FOOD.test(label))
  return { shown, use: shown && HOW_TO_USE.test(said) }
}

/** Pede opinião, ou o que fazer com a coisa: quem responde bem é a conversa, que conhece a pessoa e a ideia. */
const JUDGES =
  /\b(?:ach(?:a|ou|aria)|opiniao|vale a pena|(?:re)?vend\w+|aproveit\w+|sirva|serviria|serve (?:pr[ao]|para) (?:o |a )?(?:mim|gente|minha|meu|nossa|nosso)|us(?:ar|aria) (?:n?iss?o|n?ess[ea]s?|n?el[ea]s?|n[ao]s?|pr[ao]|para|como))\b/
/** Assunto da conversa, e não do que se vê: "qual o próximo passo?" depois de mostrar uma foto. */
const BACK_TO_TOPIC =
  /\b(?:ideias?|planos?|projetos?|negocios?|nichos?|mercados?|clientes?|concorren\w+|publico|destinos?|caminhos?|etapas?|passos?|metas?|decis(?:ao|oes)|riscos?|investi\w*|fatur\w+|lucr\w+|gente|por onde|comec\w+)\b/
/** Aqui não há dúvida, nem com "essa" na frente: "essa ideia é boa?" */
const LEAVES_PHOTO = /\b(?:ideias?|assuntos?|conversas?|voltando)\b/
const FILLERS = '^(?:(?:e|mas|entao|ok|certo|legal|bom|ta|olha|cara|ah) )*'
const ASKS = new RegExp(
  `${FILLERS}(?:qua(?:l|is)|quant[oa]s?|o que|que|quem|onde|quando|como|por ?que|pra que|para que|sera|tem|da pra|vale|serve|funciona|pode|posso|e bom|e boa|quer(?:o|ia) saber)\\b`,
)
/** "Quero abrir uma loja, o que você acha?" pergunta, mas traz outro assunto. */
const BRINGS_UP = new RegExp(`${FILLERS}(?:eu )?(?:quero|queria|gostaria|tenho|to|tou|estou|pensei|penso|preciso|vou|vamos|acho|trabalho|sou|fiz|comecei)\\b`)
/** "Não, o da esquerda", "tem certeza?", "conta de novo", "a de cima". */
const SHORT_REPLY = /^(?:nao|errou|errado|ta errado|esta errado|tem certeza|conta|conte|de novo|outra vez|quase|e )\b|^[oa]s? /

const POINTS = /^(?:[nd]?iss?t?o|[nd]?ess[ea]s?|[nd]?est[ea]s?|[nd]?el[ea]s?|fotos?|imagem|imagens|cor|cores|escrit[oa]s?|marca|aqui)$/
const POINTS_OR_LOOKS = new RegExp(`${POINTS.source}|^(?:aparece|aparecem|le|leia|olha|olhe|ve|veja|ai)$`)
/** Só quem vê a foto responde. */
const NEEDS_EYES = /^(?:fotos?|imagem|imagens|cor|cores|escrit[oa]s?|le|leia|desenho|aparecem?)$/

const stem = (word: string) => word.replace(/s$/, '')
/** Palavras compridas que servem para qualquer assunto. */
const COMMON =
  /^(?:quando|quanto|quantas?|queria|gostaria|preciso|precisa|melhor|comprar|comecar|comeca|pensar|pensei|pensando|depois|porque|tambem|pessoa|alguma|algum|muito|mesmo|nenhum|outra|coisa|cidade|centro|dinheiro|funciona|consigo|consegue|ajudar|exemplo|agora|ainda|sempre|primeiro|primeira)$/
/** "Na loja", "do bar", "minha horta": só assim uma palavra curta diz de que se fala. */
const LEADS = /^(?:n[ao]s?|d[aeo]s?|pr[ao]s?|para|minhas?|meus?|nossas?|nossos?|num|numa|uma?|pel[ao]s?)$/
const SHORT_COMMON =
  /^(?:que|quem|qual|meu|minha|mim|dia|hora|vez|ano|mes|lado|parte|coisa|gente|cor|mais|bem|todo|toda|tudo|esse|essa|este|esta|isso|isto|outro|outra|tipo|nada|mao|foto|frente|cima|baixo|meio|hoje|agora|aqui|mesa|caixa|pouco|bom|boa|ela|ele|novo|nova|real|reai|mil)$/

/** As palavras e os números que dizem de que se fala. As curtas entram com a marca de que pedem companhia. */
function telling(texts: string[]): string[] {
  return texts.flatMap((text) => {
    const words = wordsOf(text)
    return words.flatMap((word, i) => {
      const w = stem(word)
      if (/^\d{2,}$/.test(w) || (w.length >= 6 && !COMMON.test(w))) return w
      return w.length >= 3 && w.length < 6 && LEADS.test(words[i - 1] ?? '') && !LEADS.test(word) && !SHORT_COMMON.test(w) && !/\d/.test(w) ? `~${w}` : []
    })
  })
}

/** De que se falava antes da foto, sem o que também está nela. */
export function topicBefore(before: string[], photo: string[]): Set<string> {
  const topic = new Set(telling(before))
  const inPhoto = new Set(photo.flatMap(wordsOf).map(stem))
  for (const word of topic) if (inPhoto.has(word.replace('~', ''))) topic.delete(word)
  return topic
}

const touches = (text: string, topic: ReadonlySet<string>) => telling([text]).some((w) => topic.has(w))

/**
 * A fala que vem com a foto junta o que se vê e o assunto da conversa? "Isso serve pra minha ideia?",
 * "dá pra vender na cafeteria?" O modelo pequeno, só com a foto, responde qualquer coisa.
 */
export function mixesTopic(text: string, topic: ReadonlySet<string> = new Set()): boolean {
  const plain = wordsOf(text).join(' ')
  return LEAVES_PHOTO.test(plain) || BACK_TO_TOPIC.test(plain) || JUDGES.test(plain) || touches(text, topic)
}

const READS = /^(?:le|leia|ler|transcrev\w+|escrit[oa]s?)$/
/** O que acompanha o pedido sem mudar o que se quer. */
const WITH_READING =
  /^(?:e|mas|entao|agora|ai|ali|aqui|la|o|a|os|as|que|esta|ta|estao|tao|tem|tudo|todo|toda|de|novo|por|favor|pra|para|mim|me|voce|vc|ce|pode|podia|consegue|conseguiria|da|do|das|dos|no|na|nos|nas|nel[ea]|quero|queria|eu|n?isso|n?isto|n?ess[ea]s?|n?est[ea]s?|papel|papeis|papelzinho|bilhete|bilhetinho|recado|aviso|nota|anotac(?:ao|oes)|texto|textinho|letra|letras|placa|cartaz|rotulo|etiqueta|embalagem|caixa|folha|pagina|livro|caderno|cartao|receita|lista|foto|imagem|quadro|mensagem|tela|exatamente|certinho|voz|alta|so|olh[ae]|olhada|uma|ve|veja|camera|pela|minha|sua|tir[ae]|us[ae]|lig(?:a|ue)|abr[ae])$/
/** "Me diz o que está escrito" pede para ler; "lê e me diz o que é" pede mais do que isso. */
const TELL_WRITTEN = / (?:me )?(?:diz|diga|fala|fale|conta|conte) o que (?:esta|ta|tem) escrito(?= )/
const SAYS =
  /^(?:e )?(?:o )?que (?:e que )?(?:(?:ta |esta )?(?:diz|dizendo|fala|falando)(?: (?:ai|aqui|n?isso|n?ess[ea]|n?est[ea]|n[ao])(?: \w+)?)?|(?:isso|ess[ea] \w+|est[ea] \w+|[oa] \w+) (?:ta |esta )?(?:diz|dizendo|fala|falando)(?: ai| aqui)?)$/

/** Só quer ouvir o que está escrito, tudo: "lê isso pra mim". "Lê só a data" e "lê e traduz" são outra coisa. */
export function asksToRead(text: string, assistantName = ''): boolean {
  const name = wordsOf(assistantName).join(' ')
  const plain = ` ${wordsOf(text).join(' ')} `.replace(name ? ` ${name} ` : /$^/, ' ').replace(TELL_WRITTEN, ' le').trim()
  const words = plain.split(' ')
  return SAYS.test(plain) || (words.length <= 14 && words.some((w) => READS.test(w)) && words.every((w) => READS.test(w) || WITH_READING.test(w)))
}

const NOTES = /^(?:anot|salv|guard|registr)(?:a|e|ar)$/
/** Só com o lugar dito: "escreve uma legenda" e "passa a receita" são outra coisa. */
const NOTES_THERE = /^(?:digit(?:a|e|ar)|escrev(?:e|a|er)|cri(?:a|e|ar)|pass(?:a|e|ar)|coloc(?:a|ar)|coloque|bot(?:a|e|ar)|jog(?:a|ar)|jogue)$/
const COPIES = /^copi(?:a|e|ar)$/
const SEARCHES = /^(?:pesquis(?:a|e|ar)|procur(?:a|e|ar)|busc(?:a|ar)|busque)$/
/** Ninguém responde a isso com texto, e com uma foto ele não sabe fazer. */
const CANT = /^(?:mand(?:a|e|ar)|envi(?:a|e|ar)|compartilh(?:a|e|ar)|imprim(?:e|a|ir)|abr(?:e|a|ir)|fech(?:a|e|ar)|apag(?:a|ar)|apague|baix(?:a|e|ar)|instal(?:a|e|ar)|post(?:a|e|ar))$/
/** "Fecha aquele negócio de editar imagem que tá na tela", logo depois de uma foto, é sobre o computador. */
const OPENS = /^(?:abr(?:e|a|ir)|fech(?:a|e|ar))$/
const ON_SCREEN = /^(?:tela|janelas?|programas?|aplicativos?|app|abas?|navegador|pastas?|jogos?)$/
const IN_A_FILE = /^(?:arquivos?|arquivinho|notas?|bloco|computador|pc|notebook|documentos?|desktop|area|trabalho|limpo)$/
const FILE_FILLER = /^(?:pro|pros|ao|num|numa|um|uma|em|com|txt|ele|como|novo|nova|telefones?|numeros?|enderecos?|contatos?|dados|informac(?:ao|oes)|ja|depois|google|internet|web|youtube|mapas?|maps|imagens|la)$/
/** "Olha isso aqui e anota": o começo só pede para ver. */
const LOOKS_FIRST = /^(?:(?:olh[ae]|ve|veja|le|leia|tir[ae]) (?:(?:so|bem|ai|aqui|uma|foto|disso|o que (?:esta|ta) escrito|n?isso|n?isto|n?ess[ea]s?|n?est[ea]s?) )*(?:(?!e |ai |depois |pra |para )\p{L}+ )?(?:aqui )?(?:e|ai|depois|pra|para) (?:ai |depois |me |ja )*)/u

/** O que fazer com o que a pessoa mostrou. "nada": ela pediu algo que, com uma foto, ele não sabe fazer. */
export interface PhotoOrder {
  do: 'anotar' | 'copiar' | 'pesquisar' | 'nada'
  /** A frase começa pedindo para olhar: "olha isso aqui e anota". */
  looks: boolean
  /** O nome que ela deu ao arquivo. */
  name?: string
  where?: 'google' | 'youtube' | 'imagens' | 'mapas'
}

/**
 * "Anota isso", "olha isso aqui e salva num arquivo", "copia esse texto", "pesquisa isso no Google".
 * Um modelo pequeno não age no computador enquanto olha uma foto, e diria que anotou.
 */
export function orderOnPhoto(text: string, assistantName = ''): PhotoOrder | null {
  const own = wordsOf(assistantName).join(' ')
  // O nome do arquivo sai como a pessoa escreveu, com acento e maiúscula.
  const called = /\s(?:chamad[oa]|com (?:o )?nome(?: de)?|de nome)\s+/.exec(fold(text))
  const name = called ? text.normalize('NFC').slice(called.index + called[0].length).trim() : ''
  const whole = ` ${wordsOf(called ? fold(text).slice(0, called.index) : text).join(' ')} `
    .replace(own ? ` ${own} ` : /$^/, ' ')
    .replace(/ (?:por favor|obrigad[oa]|valeu)(?= )/g, '')
    .trim()
  const looks = LOOKS_FIRST.test(whole)
  const plain = whole.replace(LOOKS_FIRST, '').replace(/^(?:(?:entao|agora|e|ai|me|pode|voce|vc|ce|consegue) )+/, '')
  const [verb = '', ...rest] = plain.split(' ')
  if (rest.length > 12) return null
  const there = rest.some((w) => IN_A_FILE.test(w))
  const picture = rest.some((w) => /^(?:fotos?|imagem)$/.test(w))
  // Uma palavra de fora do pedido ("na lista de compras", "que preciso comprar leite") muda o que se quer.
  const only = rest.every((w) => WITH_READING.test(w) || READS.test(w) || IN_A_FILE.test(w) || FILE_FILLER.test(w))
  // "Abre o Chrome", logo depois de uma foto, não é sobre ela.
  if (OPENS.test(verb) && !looks && rest.some((w) => ON_SCREEN.test(w))) return null
  if (CANT.test(verb) ? looks || rest.some((w) => POINTS.test(w)) : NOTES.test(verb) && picture) return { do: 'nada', looks }
  if (!only) return null
  if (NOTES.test(verb) || (NOTES_THERE.test(verb) && there)) return { do: 'anotar', looks, ...(name ? { name } : {}) }
  if (COPIES.test(verb)) return { do: 'copiar', looks }
  if (!SEARCHES.test(verb)) return null
  const where = /\byoutube\b/.test(plain) ? 'youtube' : /\bimagens\b/.test(plain) ? 'imagens' : /\bmap/.test(plain) ? 'mapas' : 'google'
  return { do: 'pesquisar', looks, where }
}

/** O modelo dizendo que não há o que ler. */
export const NOTHING_WRITTEN = /^\W*(?:n[ãa]o (?:h[áa]|tem|consigo|consegui|d[áa]|existe|vejo|aparece)|nenhum texto|sem texto|a (?:imagem|foto)|na (?:imagem|foto)|desculp)/i

/** O nome do arquivo sai da primeira linha: é por ela que a pessoa vai reconhecer a nota. */
export function noteName(text: string, now = new Date()): string {
  const first = text.split('\n').find((line) => (line.match(/[\p{L}\p{N}]/gu) ?? []).length >= 3) ?? ''
  const clean = first.replace(/[\\/:*?"“”<>|\p{C}]+/gu, ' ').replace(/\s+/g, ' ').trim().replace(/\.txt$/i, '')
  const short = clean.length <= 40 ? clean : clean.slice(0, 41).replace(/\s+\S*$/, '').slice(0, 40)
  const name = short.replace(/[.\s]+$/, '')
  const two = (n: number) => String(n).padStart(2, '0')
  return name.length >= 3 ? `${name}.txt` : `Nota de ${two(now.getDate())}-${two(now.getMonth() + 1)} às ${now.getHours()}h${two(now.getMinutes())}.txt`
}

/** Onde está a conversa: só se falou da foto; a foto veio com uma pergunta sobre a ideia; ou o assunto já voltou. */
export type PhotoTalk = 'foto' | 'ideia' | 'voltou'

/**
 * Depois de uma foto, a fala ainda é sobre ela? Numa conversa de ideias, a pessoa logo volta ao
 * assunto; mas, enquanto só se falou da foto, uma pergunta curta continua sendo sobre ela.
 * "topic" são as palavras do assunto de antes: quem toca nelas voltou a ele. Opinião também é da
 * conversa, que já sabe da foto pelo que ele disse dela.
 */
export function aboutThePhoto(text: string, topic: ReadonlySet<string> = new Set(), talk: PhotoTalk = 'voltou'): boolean {
  const words = wordsOf(text)
  const plain = words.join(' ')
  if (words.length > 25 || LEAVES_PHOTO.test(plain) || JUDGES.test(plain) || touches(text, topic)) return false
  // "E quanto custa montar isso?" já é da ideia, e não do que está na foto.
  if (talk === 'ideia') return words.some((w) => NEEDS_EYES.test(w))
  if (talk === 'foto' && words.length <= 14 && !BACK_TO_TOPIC.test(plain)) {
    if (ASKS.test(plain)) return true
    if (/\?\s*$/.test(text) && words.length <= (BRINGS_UP.test(plain) ? 5 : 9)) return true
    if (words.length <= 6 && SHORT_REPLY.test(plain)) return true
  }
  // "Olha, eu pensei em vender marmita" não pede para olhar.
  const points = BRINGS_UP.test(plain) ? POINTS : POINTS_OR_LOOKS
  return words.some((w) => points.test(w))
}
