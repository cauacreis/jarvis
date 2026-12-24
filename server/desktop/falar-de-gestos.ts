// O que se diz a ele sobre os gestos: "que gesto é esse?", "liga os gestos", "quando eu fizer paz e
// amor, abre o Spotify". É tudo por regra: um modelo pequeno contaria gestos que ele não conhece.

import { GESTURE_NAMES } from '../../shared/gestos'
import { FREE_GESTURES, LIMITS, type FreeGesture, type GestureName, type GestureSettings } from '../../shared/types'
import type { Args, Context, Done, Plan, Tool } from './catalogo'
import { Refusal } from './maos'
import { core, type OrderOptions, parseOrders, POLITE_END, type Step, without } from './ordens'
import { fold } from './texto'

/** Os gestos, para quem fala deles. */
export interface GestureDesk {
  readonly settings: GestureSettings
  /** As ações no computador estão ligadas: sem elas, os gestos livres e os da música não fazem nada. */
  readonly acts: boolean
  /** O programa perto do relógio, que é quem vê os gestos, está aberto. */
  readonly watched: boolean
  change(next: Partial<GestureSettings>): void
  /** Enquanto ele olha o que a pessoa mostra, a mão dela é o assunto, e não uma ordem. */
  still<T>(run: () => Promise<T>): Promise<T>
}

// As frases

/** Como as pessoas chamam cada gesto. */
const CALLED: Record<GestureName, string> = {
  paz: 'paz e amor|paz(?! e amor)|v d[ae] vitoria|vitoria|(?:dois|2) dedos',
  ok: 'ok|okay',
  rock: 'rock(?: and roll| n roll)?|roque|chifrinhos?|chifres?',
  tres: '(?:tres|3) dedos',
  quatro: '(?:quatro|4) dedos',
  punho: 'punho fechado|punho(?! fechado)|mao fechada|soco|soquinho|(?<=\\bfechar (?:a |o |minha ))(?:mao|punho)',
  um: '(?:um|1) dedo(?: levantado| (?:pra|para) cima| em pe|(?! levantado| pra cima| para cima| em pe))|(?:dedo )?indicador',
  joinha: 'joinha|joia|positivo|(?:polegar|dedao) (?:pra|para) cima|like',
  negativo: 'negativo|(?:polegar|dedao) (?:pra|para) baixo|d[ei]slike',
  mao: 'mao aberta|palma da mao|palma(?! da mao)|(?:cinco|5) dedos|(?<=\\babrir (?:a |minha ))mao',
  acenar: 'aceno|acenar|tchau(?:zinho)?|oi com a mao',
  ligar: 'telefone|telefoninho|hang ?loose|me liga',
  silencio: 'silencio|psiu|dedo (?:nos labios|na boca|no labio|no nariz)',
}
/** Também são palavras de conversa: "quando eu der ok, segue em frente" não combina gesto nenhum. */
const EVERYDAY = /^(?:ok|okay|paz|vitoria|rock|roque|positivo|negativo|like|joia|silencio|telefone|me liga|tchau|palma|soco|indicador|punho)$/
/** "Fechar a mão com os gastos", "levantar um dedo pra ajudar": numa conversa, só valem com um pedido que a regra conhece. */
const IDIOM = /^(?:mao|um dedo)$/
/** O começo de um pedido. "Quando eu fizer um joinha, o cliente sabe que deu certo" é conversa. */
const REQUEST =
  /^(?:nao )?(?:me )?(?:abr[aei]|abrir|fech[aeo]|fechar|toc[ae]|toque|tocar|paus[ae]|pausar|continu[ae]|continuar|pul[ae]|pular|pass[ae]|passar|volt[ae]|voltar|par[ae]|parar|aument[ae]|aumentar|abaix[ae]|abaixar|diminu[ia]|diminuir|deslig[ae]|desligue|desligar|lig[ae]|ligue|ligar|bloquei[ae]|bloquear|trav[ae]|travar|suspend[ae]|suspender|reinici[ae]|reiniciar|minimiz[ae]|minimizar|maximiz[ae]|maximizar|tir[ae]|tirar|salv[ae]|salvar|cri[ae]|criar|anot[ae]|anotar|escrev[ae]|escrever|digit[ae]|digitar|copi[ae]|copiar|col[ae]|colar|le|leia|ler|cont[ae]|contar|fal[ae]|falar|diz|diga|dizer|respond[ae]|responder|pesquis[ae]|pesquisar|procur[ae]|procurar|busc[ae]|busque|buscar|mostr[ae]|mostrar|rod[ae]|rodar|execut[ae]|executar|mand[ae]|mandar|envi[ae]|enviar|silenci[ae]|silenciar|mut[ae]|mutar|coloc[ae]|coloque|colocar|bot[ae]|botar|poe|ponha|mud[ae]|mudar|troc[ae]|troque|trocar|lembr[ae]|lembrar|avis[ae]|avisar|acord[ae]|acordar|cham[ae]|chamar|explic[ae]|explique|explicar|resum[ae]|resumir|faz|faca|fazer|olh[ae]|olhar|que horas|que dia|qual|quais|quant[oa]s?|cade|onde|como (?:ta|esta)|o que)\b/

const NAMED = `(?:${Object.entries(CALLED).map(([gesture, said]) => `(?<${gesture}>${said})`).join('|')})`
const WHEN = '(?:(?:toda|cada) vez que|sempre que|quando|se)'
const I_DO = '(?:(?:eu|voce me vir|voce vir) )?(?:fizer|fazer|faco|mostrar|levantar|erguer|der|fechar|abrir)'
const ARTICLE = '(?:(?:o|a|os|as|um|uma|meu|minha) )?'
const SIGN = '(?<marca>gesto|sinal|simbolo)(?: d[aeo]s?| com)?'
const TO_CAMERA = '(?: (?:com (?:a |as |minha |minhas )?maos?|com os? dedos?|(?:na|pra|para a|pela) camera|(?:pra|para) voce|aqui))*'
/** O que vem antes do pedido em si: "você abre", "quero que abra", "é pra abrir". */
const LEADS = '(?:(?:voce|vc|ce|entao|ai|(?:eu )?quero que(?: voce| vc)?|(?:e )?(?:pra|para)(?: voce| vc)?|pode)[ ,:]+)*'

const DOING = (gesture: string) => `${ARTICLE}(?:${SIGN} )?${ARTICLE}${gesture}(?<onde>${TO_CAMERA})`
const TEACH = [
  new RegExp(`^(?:(?:a partir de agora|de agora em diante)[ ,]+)?${WHEN} ${I_DO} ${DOING(NAMED)}[ ,:]+${LEADS}(?<pedido>\\S.*)$`, 'd'),
  new RegExp(`^(?<pedido>\\S.*?)[ ,]+${WHEN} ${I_DO} ${DOING(NAMED)}$`, 'd'),
  new RegExp(`^(?:(?:configura|programa|ajusta|deixa|coloca|bota|usa|use) )?${ARTICLE}${SIGN} ${ARTICLE}${NAMED} (?:(?:e|serve|vai ser) )?(?:pra|para) (?:voce |vc )?(?<pedido>\\S.*)$`, 'd'),
]
/** "Quando eu fizer esse gesto, abre o Spotify", com a mão no ar. */
const TEACH_THIS = new RegExp(`^${WHEN} ${I_DO} (?:esse|este) (?:gesto|(?<sinal>sinal))${TO_CAMERA}[ ,:]+${LEADS}(?<pedido>\\S.*)$`, 'd')
const TEACH_UNKNOWN = new RegExp(`^${WHEN} ${I_DO} ${ARTICLE}(?:gesto|(?<sinal>sinal)) d[aeo]s? [^,]{2,30}, *${LEADS}(?<pedido>\\S.*)$`, 'd')
const FORGET = new RegExp(
  `^(?:esquec[ae]|esqueca|apag[ae]|apague|tir[ae]|remov[ae]|cancel[ae]|desfaz|desfaca|limp[ae]) (?:o que (?:eu |a gente )?(?:combinei|combinou|combinamos|ensinei) (?:pr[oa]|para o|com o|no|do) (?:(?:gesto|sinal)(?: d[aeo]s?)? )?|${ARTICLE}(?:gesto|sinal|combinado)(?: d[aeo]s?)? )${ARTICLE}${NAMED}$`,
)

const I_AM = '(?:(?:que )?(?:e que )?(?:eu )?(?:to|tou|estou|tava|estava) (?:te |lhe )?(?:fazendo|mostrando))'
const IS_THIS = '(?:e|era|seria)(?: que)? (?:esse|este|isso|o meu)'
const forms = (...all: string[]) => new RegExp(`^(?:${all.join('|')})${TO_CAMERA}(?: agora)?$`)

const WHICH = forms(
  `(?:que|qual)(?: e)?(?: o)? gesto (?:${IS_THIS}(?: ${I_AM})?|${I_AM})`,
  'qual (?:e )?(?:o meu|esse|este) gesto',
  // "Que sinal é esse?" sozinho pode ser uma placa ou uma pinta.
  `(?:que|qual)(?: e)?(?: o)? (?:sinal|simbolo) (?:${IS_THIS} )?(?:${I_AM}|com a mao)`,
  `(?:o )?que ${I_AM} com (?:a |as |minha |a minha |os |o )?(?:maos?|dedos?)`,
  `(?:adivinh[ae]|reconhec[ae]|reconheca|identific[ae]|identifique|interpret[ae]|diz|diga|ve|veja|olh[ae]|le|leia) (?:(?:que|qual)(?: e)? )?(?:(?:o|esse|este|meu|o meu) )?gesto(?: (?:e|era) (?:esse|este))?(?: ${I_AM})?`,
  `(?:(?:voce|vc|ce) )?(?:(?:ta|esta|consegue) )?(?:vendo|ver|ve|viu|entendendo|entender|entende|entendeu|reconhecendo|reconhecer|reconhece) (?:(?:o |esse |este |meu |o meu )gesto(?: ${I_AM})?|(?:a )?minha mao)`,
)
/** "E agora?", "e esse?": a mesma pergunta, com a mão de outro jeito. */
const AGAIN = /^(?:e (?:agora|ess[ea]|est[ea]|assim|isso)(?: aqui| agora| gesto| sinal)*|(?:olha|ve|conta) (?:de novo|agora|outra vez)|de novo|outra vez)$/
const UP = '(?:levantados?|abertos?|erguidos?|esticados?|de pe)'
const HOW_MANY = forms(
  `(?:cont[ae] )?quantos dedos(?: agora|(?: sao)? (?:esses|estes)|(?: (?:e que )?(?:eu )?(?:to|tou|estou|tava|estava|tenho)(?: (?:te |lhe )?(?:mostrando|fazendo|levantando|segurando|com))?(?: ${UP})?| (?:eu )?(?:levantei|abri|mostrei|ergui)| (?:tem|ha|sao|tao|estao|aparecem)(?: ${UP})?| (?:que )?(?:(?:voce|vc|ce|tu) )?(?:(?:ta|esta|consegue) )?(?:ve|vendo|ver|conta|contar|contando|enxerga|enxergando|enxergar)))?`,
  `cont[ae] (?:os |meus |os meus )dedos(?: (?:que )?(?:eu )?(?:to|tou|estou) (?:mostrando|levantando))?`,
)
const YOU_KNOW = '(?:(?:voce|vc|ce|tu) )?(?:ja )?(?:consegue )?(?:entender?|conhecer?|sabe|reconhecer?|aceita|ve|ver|ler?|faz)'
const ALL_OF_THEM = forms(
  `(?:que|quais)(?: (?:e que )?(?:sao|tem))?(?: os| esses| seus)? gestos(?: (?:que )?(?:${YOU_KNOW}|existem|funcionam|tem|(?:eu )?posso (?:fazer|usar)|da (?:pra|para) (?:fazer|usar)))?`,
  'como (?:e que )?(?:funcionam?|us[ao]|eu uso|faco|sao)(?: com)?(?: os| esses| seus)? gestos',
  '(?:me )?(?:ensin[ae]|explic[ae]|mostr[ae]|list[ae]|diz|fal[ae])(?: quais sao)?(?: todos)?(?: os| seus) gestos',
  '(?:o )?que (?:e que )?(?:(?:faz )?cada gesto|os gestos|esses gestos|seus gestos)(?: faz| fazem)?',
  `${YOU_KNOW}(?: os)?(?: meus)? gestos`,
)
const GESTURES = '(?:(?:o reconhecimento|o controle|a leitura|o modo|os comandos|a camera)(?: d[eo]s?| por)? )?(?:os |meus |os meus |esses )?gestos'
const SEEING = '(?:ver|olhar|ler|entender|reconhecer|vigiar)'
const TURN_ON = forms(`(?:lig(?:a|ue|ar)|ativ(?:a|e|ar)|habilit(?:a|e|ar)) ${GESTURES}`, `(?:volt[ae]|comec[ae]|comece|pass[ae]) a ${SEEING} ${GESTURES}`)
const TURN_OFF = forms(
  `(?:deslig(?:a|ue|ar)|desativ(?:a|e|ar)|desabilit(?:a|e|ar)) ${GESTURES}`,
  `(?:para|pare|parar) (?:de|com) (?:${SEEING} )?${GESTURES}`,
  `(?:nao (?:quero|precisa) mais|chega de) (?:${SEEING} )?${GESTURES}`,
  `nao (?:olh[ae]|ve|veja|le|leia) mais ${GESTURES}`,
)
const WATCHING = '(?:olh(?:ar|a|e)|ver|veja|film(?:ar|a|e)|vigi(?:ar|a|e)|grav(?:ar|a|e)|espi(?:ar|a|e)|observ(?:ar|a|e)|encar(?:ar|a|e))'
const AT_ME = '(?:pra mim|para mim|pela camera|na camera|com a camera|pela webcam)'
const CLOSE_EYES = forms(`(?:deslig|apag|desativ)(?:a|ar|ue|e|ue)(?: (?:a|sua|minha|essa|luz da|luzinha da))* (?:camera|webcam)`, `(?:para|pare) de (?:me ${WATCHING}(?: ${AT_ME})?|${WATCHING} ${AT_ME})`, `nao (?:me ${WATCHING}(?: mais)?(?: ${AT_ME})?|${WATCHING}(?: mais)? ${AT_ME}(?: mais)?)`)
/** Com os gestos desligados, "fecha a câmera" é o programa Câmera do Windows. */
const CLOSE_CAMERA = forms('fech(?:a|e|ar)(?: (?:a|sua|minha|essa))* (?:camera|webcam)')

const step = (fazer: string, more: Record<string, unknown> = {}): Step => ({ tool: 'gestos', args: { fazer, ...more }, sure: true })
const words = (plain: string) => plain.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const named = (m: RegExpExecArray): GestureName | null => (Object.keys(CALLED) as GestureName[]).find((g) => m.groups?.[g] !== undefined) ?? null

/** O que ele acabou de responder sobre a mão da pessoa. */
export type Looked = 'ver' | 'contar' | null

/** A frase é sobre os gestos? Então o que fazer. "on": eles estão ligados. "last": a pergunta de antes. */
export function aboutGestures(text: string, o: OrderOptions & { on: boolean; last?: Looked }): Step | null {
  if (text.length > LIMITS.gestureOrder * 2 || /\n/.test(text.trim())) return null
  const whole = core(text, o)
  if (!whole) return null
  if (o.last && AGAIN.test(words(whole.plain))) return step(o.last)
  const p = without(whole, POLITE_END)
  /** O que fazer quando o gesto vier. Nulo: não é um pedido, e a frase é conversa. */
  const taken = (m: RegExpExecArray): string | null => {
    const [from, to] = m.indices?.groups?.pedido ?? [0, 0]
    const order = p.text.slice(from, to).trim()
    return REQUEST.test(fold(order)) || parseOrders(order, { ...o, quick: true }) ? order : null
  }
  for (const re of TEACH) {
    const m = re.exec(p.plain)
    const gesture = m && named(m)
    if (!m || !gesture) continue
    const order = taken(m)
    const said = m.groups?.[gesture] ?? ''
    const usual = IDIOM.test(said) ? !order || !parseOrders(order, { ...o, quick: false }) : EVERYDAY.test(said)
    const clear = o.quick || !!m.groups?.marca || !!m.groups?.onde || !usual
    return clear && order ? step('combinar', { gesto: gesture, pedido: order }) : null
  }
  // Numa conversa sobre a ideia, "o sinal" costuma ser dinheiro: "quando eu fizer o sinal de 50%, manda o contrato".
  const [shown, unknown] = [TEACH_THIS, TEACH_UNKNOWN].map((re) => re.exec(p.plain)).map((m) => (m && (o.quick || !m.groups?.sinal) ? taken(m) : null))
  if (shown) return step('combinar', { pedido: shown })
  if (unknown) return step('combinar', { gesto: '?' })

  const plain = words(p.plain).replace(/^e (?:agora )?/, '')
  const forgotten = FORGET.exec(plain)
  if (forgotten) return step('esquecer', { gesto: named(forgotten) })
  if (WHICH.test(plain)) return step('ver')
  if (HOW_MANY.test(plain)) return step('contar')
  if (TURN_ON.test(plain)) return step('ligar')
  if (TURN_OFF.test(plain)) return step('desligar')
  if (CLOSE_EYES.test(plain) || (o.on && CLOSE_CAMERA.test(plain))) return step('desligar', { camera: true })
  return ALL_OF_THEM.test(plain) ? step('quais') : null
}

// As respostas

interface Hand {
  /** Vazio: há uma mão ali, mas o gesto não é nenhum dos conhecidos. */
  gesto: string
  dedos: number
}

/** Como ele diz cada gesto que viu, e quantos dedos ele levanta. O "dois" ele vê, mas não usa para nada. */
interface Seen {
  say: string
  fingers: number
  many?: true
}
const SEEN: Partial<Record<string, Seen>> = {
  acenar: { say: 'um aceno', fingers: 5 },
  ligar: { say: 'um telefone com a mão', fingers: 2 },
  mao: { say: 'a mão aberta', fingers: 5 },
  joinha: { say: 'um joinha', fingers: 1 },
  negativo: { say: 'o polegar para baixo', fingers: 1 },
  silencio: { say: 'o dedo nos lábios', fingers: 1 },
  paz: { say: 'paz e amor', fingers: 2 },
  ok: { say: 'um ok', fingers: 3 },
  rock: { say: 'o sinal do rock', fingers: 2 },
  tres: { say: 'três dedos', fingers: 3, many: true },
  quatro: { say: 'quatro dedos', fingers: 4, many: true },
  punho: { say: 'o punho fechado', fingers: 0 },
  um: { say: 'um dedo levantado', fingers: 1 },
  dois: { say: 'dois dedos juntos', fingers: 2, many: true },
} satisfies Record<GestureName | 'dois', Seen>
const USES: Record<Exclude<GestureName, FreeGesture>, string> = {
  acenar: 'já serve para me chamar',
  ligar: 'já serve para me chamar',
  mao: 'já serve para me fazer parar',
  silencio: 'já serve para me fazer parar',
  joinha: 'já é o seu sim',
  negativo: 'já é o seu não',
}
const NUMBERS = ['nenhum', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez']
const CHOICES = 'paz e amor, ok, rock, punho fechado, ou um, três ou quatro dedos'
const NO_HAND = 'Não vi nenhuma mão. Mostre ela inteira para a câmera.'

const isFree = (gesture: string): gesture is FreeGesture => FREE_GESTURES.includes(gesture as FreeGesture)

const seen = (h: Hand): Seen | undefined => (Object.hasOwn(SEEN, h.gesto) ? SEEN[h.gesto] : undefined)

export function sayGesture(hands: Hand[]): string {
  if (!hands.length) return NO_HAND
  const [one, other] = hands.flatMap((h) => seen(h) ?? [])
  if (!one) return 'Estou vendo a sua mão, mas não reconheço esse gesto.'
  const is = one.many ? 'São' : 'É'
  if (!other) return `${is} ${one.say}.`
  return one === other ? `${is} ${one.say} em cada mão.` : `Numa mão, ${one.say}; na outra, ${other.say}.`
}

export function sayFingers(hands: Hand[]): string {
  if (!hands.length) return NO_HAND
  // Pelo gesto a conta sai certa; só pelos pontos da mão, erra quase metade das vezes.
  const sure = hands.every(seen)
  const each = hands.map((h) => seen(h)?.fingers ?? h.dedos)
  const all = each.reduce((sum, n) => sum + n, 0)
  if (!all) return sure ? (hands.length > 1 ? 'Nenhum: as duas mãos estão fechadas.' : 'Nenhum: a mão está fechada.') : 'Não vi nenhum dedo levantado.'
  const total = all === 1 ? 'é um dedo' : `são ${NUMBERS[all] ?? all} dedos`
  if (!sure) return `Acho que ${total}, mas não tenho certeza.`
  const [a = 0, b = 0] = each
  const split = a && b ? `: ${NUMBERS[a]} numa mão e ${NUMBERS[b]} na outra` : ''
  return `${total.charAt(0).toUpperCase()}${total.slice(1)}${split}.`
}

function sayAll({ settings, acts }: GestureDesk): string {
  const always = settings.when === 'sempre'
  const own = FREE_GESTURES.flatMap((g) => (settings.orders[g] ? `${GESTURE_NAMES[g]}: ${settings.orders[g]}.` : []))
  return [
    always ? 'Acene para me chamar.' : '',
    'Joinha é sim e polegar para baixo é não.',
    always && acts ? 'Mão aberta me faz parar, e também pausa a música.' : 'Mão aberta me faz parar.',
    own.length ? `Os que você combinou: ${own.join(' ')}` : 'Você pode combinar outros comigo, assim: "quando eu fizer paz e amor, abre o Spotify".',
    settings.on ? 'A lista toda está em Ajustes, em Gestos.' : 'Eles estão desligados agora. Para ligar, diga "liga os gestos".',
  ]
    .filter(Boolean)
    .join(' ')
}

/** O que falta para o gesto combinado valer. */
function missing({ settings, acts }: GestureDesk): string {
  if (!acts) return ' Mas as ações no computador estão desligadas em Ajustes, e sem elas ele não faz nada.'
  if (!settings.on) return ' Falta ligar os gestos: é só pedir.'
  return settings.when === 'sempre' ? '' : ' Para valer, a câmera precisa ficar aberta o tempo todo. Dá para mudar em Ajustes.'
}

const plan = (title: string, run: () => Done | Promise<Done>, risk: Plan['risk'] = 'leve'): Plan => ({ title, risk, run: async () => run() })
const see = async (c: Context): Promise<Hand[]> => (await c.gestures.still(() => c.hands.ask<{ maos: Hand[] }>('gesto'))).maos
function look(c: Context, answer: (hands: Hand[]) => string): Plan {
  if (!c.camera.on && !c.gestures.settings.on) throw new Refusal('Olhar pela câmera está desligado. Dá para ligar em Ajustes.')
  return plan(LOOKING, async () => ({ say: answer(await see(c)) }), 'camera')
}
const LOOKING = 'Olhar a mão pela câmera'

function teach(args: Args, c: Context): Plan {
  const { settings, change } = c.gestures
  const order = String(args.pedido ?? '').trim()
  if (order.length > LIMITS.gestureOrder) throw new Refusal('Essa frase é comprida demais para um gesto.')
  const keep = (gesture: string): Done => {
    if (isFree(gesture)) {
      change({ orders: { ...settings.orders, [gesture]: order } })
      return { say: `Combinado. ${GESTURE_NAMES[gesture]}: ${order.replace(/[.!]+$/, '')}.${missing(c.gestures)}` }
    }
    const taken = USES[gesture as keyof typeof USES]
    throw new Refusal(`${taken ? `${GESTURE_NAMES[gesture as GestureName]} ${taken}` : 'Esse gesto eu não reconheço'}. Você pode escolher ${CHOICES}.`)
  }
  if (args.gesto) return plan('Combinar um gesto', () => keep(String(args.gesto)))
  const first = look(c, () => '')
  return { ...first, run: async () => {
    const gesture = (await see(c)).find((h) => h.gesto)?.gesto
    if (!gesture) throw new Refusal(`Não reconheci o gesto. Você pode escolher ${CHOICES}.`)
    return keep(gesture)
  } }
}

function forget(args: Args, { gestures: { settings, change } }: Context): Plan {
  const gesture = args.gesto as GestureName
  return plan('Desfazer um gesto', () => {
    if (!isFree(gesture)) throw new Refusal(`${GESTURE_NAMES[gesture]} ${USES[gesture]}, e isso não muda.`)
    if (!settings.orders[gesture]) return { say: `${GESTURE_NAMES[gesture]} já não fazia nada.` }
    const { [gesture]: _, ...orders } = settings.orders
    change({ orders })
    return { say: `Pronto. ${GESTURE_NAMES[gesture]} não faz mais nada.` }
  })
}

function turn(on: boolean, args: Args, c: Context): Plan {
  const { settings, change, watched } = c.gestures
  if (on === settings.on) return plan('', () => ({ say: on ? 'Os gestos já estão ligados.' : args.camera ? closed(c, 'A câmera já está fechada.') : 'Os gestos já estão desligados.' }), 'leitura')
  return plan(on ? 'Ligar os gestos' : 'Desligar os gestos', () => {
    change({ on })
    if (!on) return { say: closed(c, 'Gestos desligados, e a câmera fechou.') }
    if (!watched) return { say: 'Liguei, mas quem vê os gestos é o programa perto do relógio, e ele está fechado.' }
    return { say: settings.when === 'sempre' ? 'Gestos ligados. A luz da câmera fica acesa enquanto eu olho, e nada é gravado.' : 'Gestos ligados. A câmera só abre quando eu estiver com você.' }
  })
}
/** Na ligação da janela, quem abriu a câmera foi a pessoa, e só ela fecha. */
const closed = (c: Context, say: string) => (c.camera.live ? 'Eu não olho mais os gestos. A câmera desta ligação você fecha no botão dela.' : say)

export const GESTURE_TOOL = {
  description: '',
  parameters: { type: 'object', properties: {}, required: [] },
  label: (a: Args) => (a.fazer === 'ver' || a.fazer === 'contar' ? LOOKING : ''),
  plan: async (a: Args, c: Context): Promise<Plan> => {
    switch (a.fazer) {
      case 'ver':
        return look(c, sayGesture)
      case 'contar':
        return look(c, sayFingers)
      case 'ligar':
        return turn(true, a, c)
      case 'desligar':
        return turn(false, a, c)
      case 'combinar':
        return teach(a, c)
      case 'esquecer':
        return forget(a, c)
      default:
        return plan('', () => ({ say: sayAll(c.gestures) }), 'leitura')
    }
  },
} satisfies Tool
