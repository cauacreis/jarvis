import { REMINDER_KINDS, type ReminderKind } from '../../shared/types'
import { core, type OrderOptions, parseOrders, type Piece, POLITE_END, type Step, without } from '../desktop/ordens'
import { fold } from '../desktop/texto'
import { readDelay, readWhen, tidy, type Reading } from './quando'

// O pedido inteiro, por regra: "me lembra de pagar a luz amanhã às 9", "cancela o alarme das 7",
// "mais 10 minutos". Fora dos pedidos rápidos, "cria um lembrete" pode ser sobre a ideia: ali só
// vale o que tem cara de pedido e diz quando.

/** O que ele perguntou, esperando a resposta na mesma conversa. */
export type Pending =
  /** "Quando?". `used` é o que já se sabe da data; `suggest`, o que um "sim" aceita. */
  | { ask: 'quando'; kind: ReminderKind; text: string; used: string; suggest: string; change: { id: string; act: 'mudar' | 'adiar' } | null }
  | { ask: 'qual'; act: Act; when: string; ids: string[] }

export const ACTS = ['listar', 'cancelar', 'adiar', 'mudar', 'feito'] as const
export type Act = (typeof ACTS)[number]

export interface Situation extends OrderOptions {
  now: Date
  /** O que está avisando agora: "ok" e "mais 10 minutos", sem dizer de quê, são para isso. */
  ringing: readonly ReminderKind[]
  pending: Pending | null
  /** O que ele acabou de marcar nesta conversa: "às 10", dito em seguida, muda esse. */
  made: readonly Made[]
  /** Ele acabou de mostrar os marcados: "apaga todos" é sobre eles. */
  justShown: boolean
  /**
   * Há algo marcado com esse assunto, ou nesse dia ou hora? "Muda o da luz pra 10h" só é um pedido se
   * houver. Nulo numa conversa sobre uma ideia: ali "adia a reunião pra sexta" pode ser do plano dela.
   */
  marked: ((which: string, bySubject?: boolean) => boolean) | null
  /** Um timer está correndo: "quanto falta?" é sobre ele. */
  timing: boolean
  /** A frase é só de lembretes, como a que se escreve na tela deles: ali "abre o Spotify" é assunto. */
  only?: true
}
export interface Made {
  kind: ReminderKind
  text: string
  /** Quando avisa, num jeito que quando.ts entende: "amanhã às 9h". */
  when: string
}
/** Nada marcado, nada tocando, nada perguntado. */
export const AT_REST = { ringing: [], pending: null, made: [], justShown: false, marked: null, timing: false } as const satisfies Partial<Situation>

const N = '(?:\\d+|uma?|dois|duas|tres|quatro|cinco|dez|quinze|vinte|trinta|meia)'
const MAKE =
  '(?:cri(?:a|e|ar)|poe|ponha|por|coloc(?:a|ar)|coloque|bot(?:a|e|ar)|program(?:a|e|ar)|marc(?:a|ar)|marque|ativ(?:a|e|ar)|lig(?:a|ar)|ligue|faz|faca|fazer|defin(?:e|a|ir)|ajust(?:a|e|ar)|inici(?:a|e|ar)|comec(?:a|e|ar)|adicion(?:a|e|ar)|anot(?:a|e|ar)|registr(?:a|e|ar)|configur(?:a|e|ar)|arm(?:a|e|ar)|abr(?:e|a|ir)|agend(?:a|e|ar)|quero|queria|preciso de|me (?:da|de|faz|faca|poe|cria|coloca|bota))'
const A = '(?: (?:ai|aqui|pra mim|um|uma|o|a|outr[oa]|mais uma?|nov[oa]|meu|minha))*'
const TIMER = '(?:timer|temporizador|cronometro|contagem(?: regressiva)?)'
const ALARM = '(?:alarme|despertador)'

interface Form {
  kind: ReminderKind | 'aviso'
  /** Só no começo de um pedido rápido: "alarme às 7". */
  bare?: true
  /** "Cria um lembrete": numa conversa, pode ser sobre o produto da pessoa. */
  made?: true
  /** Só com a hora ou o dia: "bota pra tocar uma música" é outra coisa. */
  timed?: true
  /** "Marca dentista sexta às 10": na agenda ele não mexe, mas lembrar ele pode. */
  calendar?: true
  re: RegExp
}
const EVENT_NAMES =
  '(?:evento|compromisso|reuniao|consulta|horario|encontro|dentista|medic[oa]|exame|corte|aula|prova|entrevista|viagem|voo|jantar|almoco|call|visita|treino|academia|festa|aniversario|apresentacao|sessao|terapia|psicolog[oa]|vacina|revisao|barbeiro|manicure|salao)'
const form = (kind: Form['kind'], source: string, extra: Omit<Form, 'kind' | 're'> = {}): Form => ({ kind, re: new RegExp(`(?<![\\p{L}\\d])(?:${source})(?![\\p{L}\\d])`, 'u'), ...extra })
const FORMS: Form[] = [
  form('lembrete', '(?:me|nos) lembr(?:a|e|ar)|lembr(?:a|e|ar)(?:[- ]me| (?:eu|a gente))|nao (?:me )?deix(?:a|e|ar) (?:que )?(?:eu )?(?:me )?(?:esquec(?:er|a)|perder|perca)'),
  form('alarme', '(?:me|nos) (?:acord|despert)(?:a|e|ar)|(?:acord|despert)(?:a|e|ar) (?:eu|a gente)'),
  form('aviso', 'me (?:avis(?:a|e|ar)|cham(?:a|e|ar)|cutuc(?:a|ar)|cutuque)|avis(?:a|e|ar)[- ]me|(?:me )?(?:da|de|dar) um (?:toque|grito|alo)(?: em mim)?'),
  form('lembrete', `${MAKE}${A} lembretes?`, { made: true }),
  form('alarme', `${MAKE}${A} ${ALARM}`, { made: true }),
  form('timer', `${MAKE}${A} ${TIMER}`, { made: true }),
  form('timer', `cronometr(?:a|e|ar)|(?:marc(?:a|ar)|marque|cont(?:a|e|ar))(?: ai)?(?= ${N} (?:min|hor|seg))`, { made: true }),
  form('lembrete', 'lembrar(?= (?:de|que|d[ao]s?) )|lembr[ae](?= (?:de|d[ao]s?) \\p{L}+[aei]r\\b)|lembretes?', { bare: true }),
  form('alarme', `(?:(?:eu )?(?:tenho (?:que|de)|vou) )?acordar|${ALARM}`, { bare: true }),
  form('alarme', `(?:acord|despert)[ae]|${MAKE}(?: ai)? (?:pra|para) (?:me )?(?:acordar|despertar)`, { bare: true, timed: true }),
  form('timer', TIMER, { bare: true }),
  form('aviso', `${MAKE}(?: ai)? (?:pra|para) (?:tocar|apitar|me avisar)`, { bare: true, timed: true }),
  form('lembrete', 'nao (?:posso|quero|queria|vou) (?:me )?esquecer(?= d[aeo]s? )', { bare: true }),
  form('aviso', '(?:(?:quero|queria|preciso|gostaria de) )?ser (?:avisad|lembrad)[oa]', { bare: true }),
  form('alarme', '(?:(?:quero|queria|preciso|gostaria de) )?ser (?:acordad|despertad)[oa]', { bare: true }),
  form('aviso', 'me (?:mand|envi)(?:a|e|ar) (?:um |uma )?(?:lembrete|aviso|alerta|notificacao)', { timed: true }),
  // "Daqui a 10 minutos me fala pra desligar o forno", "bota pra eu tomar o remédio às 8".
  form('aviso', '(?:me )?(?:fal|diz|dig|mand)(?:a|e) (?:pra|para)(?: eu| mim)?(?= \\p{L}*[aei]r )', { bare: true, timed: true }),
  form('lembrete', `${MAKE}(?: ai)? (?:pra|para) (?:eu|mim)(?= \\p{L}*[aei]r )`, { bare: true, timed: true }),
  form('lembrete', `(?:marc(?:a|ar)|marque|agend(?:a|e|ar))(?: ai)?(?: (?:uma?|o|a|meu|minha|mais uma?))?(?= ${EVENT_NAMES}(?!\\p{L}))`, { bare: true, timed: true, calendar: true }),
]
/** "Bota 10 minutos no timer" é "timer de 10 minutos". */
const ON_TIMER = new RegExp(`^(?:${MAKE}(?: ai)? )?(?<d>.+?) (?:n[oa]|de|d[oa]) ${TIMER}(?!\\p{L})`, 'u')
/** "Timer 10", "timer de 5 pro ovo": sem dizer do quê, são minutos. */
const JUST_NUMBER = /^[\s,:]*(?:(?:de|pra|para|com|em) )?(?:\d{1,3}|(?:vinte|trinta|quarenta|cinquenta)(?: e \p{L}+)?|quinze|dez|doze|cinco|dois|duas|tres|quatro|seis|sete|oito|nove|um)(?=$| (?:pr[ao]s?|para|d[ao]s?|n[ao]s?)(?!\p{L}))/u
/** "Me lembra de uma coisa": o quê, ele ainda vai dizer. */
const SOMETHING = /^(?:uma?s? (?:coisas?|negocios?|parada)|algo|alguma coisa|uns negocios)$/

/** O que vem antes do pedido e não muda nada. */
const BEFORE = /^(?:(?:voce|vc|ce|tu|ve se|veja se|nao (?:se )?esquec(?:e|a) de|(?:eu )?(?:quero|queria|preciso|gostaria) que|se der|quando puder|e|mas|entao|ai|agora|depois|tambem)[\s,]+)+/
/** O que ele pede para lembrar é uma resposta, e não um lembrete: "me lembra o que eu falei". */
const RECALL = /^[\s,]*(?:d?o que|qual|quais|quem|com quem|como|onde|por ?que|quant[oa]s?|quando (?:e|era|foi|vai|sera|que))(?!\p{L})/u
const WHETHER = /^[\s,]*se(?!\p{L})/u
/** Avisar quando algo acontecer, ele não sabe. */
const EVENT = /^[\s,]*(?:quando|assim que|na hora que|se|caso|logo que)(?!\p{L})/u
/** Um lembrete para os outros é a ideia da pessoa: "cria um lembrete pro cliente todo dia às 9". */
const OTHERS = /(?<!\p{L})(?:(?:client|usuari|pacient|alun|funcionari|morador|assinant|vendedor|aplicativ)\p{L}*|(?:equipe|app|sistema|site|tela|produto|plataforma|robo|bot)s?)(?!\p{L})/u
const REFUSES = /(?<!\p{L})(?:nao|nunca|sem) (?:precisa|quero(?! (?:me )?esquecer)|e (?:pra|para)|adianta|deu|vai|tem)(?!\p{L})/u

const LEAD = /^(?:(?:tambem|tbm?|de|d[ao]s?|que|pr[ao]s?|para|eu(?= \p{L}+[aei]r(?!\p{L}))|sobre|com o nome(?: de)?|chamad[oa](?: de)?|escrito|dizendo|e|ai|la|n[ao]|por favor|tipo assim)(?!\p{L})[\s,:]*|[\s,;:.–—-]+)+/u
const MINE = /^(?:eu )?(?:tenho|vou ter|tem|preciso|devo|vou|posso)(?: (?:que|de|uma?|o|a))*(?!\p{L})\s*|^(?:e|vai ser)\s+(?=\p{L})/u
/** "Me lembra disso": o quê, só a conversa sabe. */
const THIS = /^(?:(?:d|n)?(?:isso|isto|aquilo)|(?:d|n)?ess[ea] (?:conversa|ideia|assunto|papo|negocio|coisa))(?: (?:aqui|ai|tudo))*$/

/** O assunto, sem o que ligava ele ao pedido: "que eu tenho que pagar a luz" vira "pagar a luz". */
function topic(rest: string): string {
  let out = tidy(rest)
  for (const re of [LEAD, MINE, LEAD]) {
    const m = re.exec(fold(out))
    if (m && m[0].length < out.length) out = out.slice(m[0].length)
  }
  const also = /(?:^|[\s,]+)(?:tambem|tbm?|de novo|novamente)$/.exec(fold(out))
  if (also) out = tidy(out.slice(0, also.index))
  return /^(?:de|d[ao]s?|que|pr[ao]s?|para|e|a|o|ai|isso ai)$/.test(fold(out)) ? '' : tidy(out)
}

const piece = (text: string): Piece => ({ plain: fold(text), text })
const words = (text: string) => text.split(/\s+/).filter(Boolean).length
const dateIn = (d: Date) => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`
const MARK = '\u0001'

interface Asked {
  kind: ReminderKind
  text: string
  /** "Disso", "dessa conversa". */
  points: boolean
  reading: Reading
  event: boolean
  calendar: boolean
}

function asked(p: Piece, s: Situation): Asked | null {
  const lead = BEFORE.exec(p.plain)?.[0].length ?? 0
  let [plain, text] = [p.plain.slice(lead), p.text.slice(lead)]
  if (REFUSES.test(plain)) return null
  const flipped = s.quick && ON_TIMER.exec(plain)
  if (flipped) {
    const { d } = flipped.groups as { d: string }
    const [from, to] = [flipped[0].indexOf(d), flipped[0].length]
    const long = text.slice(from, from + d.length)
    if (onlyTime(long, s, 'timer')) [plain, text] = [`timer de ${fold(long)}${plain.slice(to)}`, `timer de ${long}${text.slice(to)}`]
  }
  for (const { kind: said, re, bare, made, timed, calendar } of FORMS) {
    if (bare && !s.quick) continue
    const m = re.exec(plain)
    if (!m) continue
    const [from, to] = [m.index, m.index + m[0].length]
    const [before, after] = [text.slice(0, from), text.slice(to)]
    if ((said === 'lembrete' || said === 'aviso') && !made && (RECALL.test(fold(after)) || (said === 'lembrete' && WHETHER.test(fold(after))))) return null
    const early = readWhen(before, s.now, { kind: 'lembrete' })
    const atStart = !before.trim() || (!early.rest && !!early.used)
    if (!atStart && said === 'alarme' && !bare && !made && /[,.;:!?]\s*(?:e |ai |entao )?$/.test(fold(before))) {
      // "Amanhã tenho prova às 8, me acorda 6 e meia": o dia veio antes, e a hora de acordar é a de depois.
      const wake = readWhen(after, s.now, { kind: 'alarme' })
      if (!wake.used || topic(wake.rest) || !(wake.clock || wake.after !== null)) continue
      const day = !wake.day && wake.after === null && early.day ? early.whens[0]?.at : undefined
      const used = day ? `${dateIn(day)} ${wake.used}` : wake.used
      return { kind: 'alarme', text: topic(early.rest), points: false, reading: readWhen(used, s.now, { kind: 'alarme' }), event: false, calendar: false }
    }
    if (!atStart) {
      // "Dentista sexta às 10, me lembra uma hora antes": o assunto veio primeiro.
      const late = readWhen(after, s.now, { kind: 'lembrete' })
      const tail = topic(late.rest)
      const paused = /[,.;:!?]\s*(?:e |ai |entao )?$/.test(fold(before))
      // "Eu esqueço tudo, me lembra de pagar a luz amanhã às 9": o pedido já está inteiro.
      if (s.quick && paused && !bare && tail && !late.missing && !late.borrowed) return asked(piece(text.slice(from)), s)
      if (bare || said === 'alarme' || (tail && !THIS.test(fold(tail)))) continue
      if (!early.used && !(paused && late.used)) continue
      if (!paused && !s.quick) continue
    }

    // Quem lê a data não pode confundir o pedido com o assunto: ele vira uma marca só.
    const marked = `${text.slice(0, from)}${MARK}${text.slice(to)}`
    const read = (kind: ReminderKind) => readWhen(marked, s.now, { kind, anchor: { from, to: from + 1 } })
    let kind: ReminderKind = said === 'aviso' ? 'lembrete' : said
    let reading = read(kind)
    // "Alarme de 10 minutos" é um timer; "timer pras 15h" toca como um alarme.
    if (kind !== 'timer' && reading.after !== null && (kind === 'alarme' || said === 'aviso') && reading.after <= 6 * 3_600_000) kind = 'timer'
    else if (kind === 'timer' && reading.after === null && reading.whens.length) kind = 'alarme'
    if (kind === 'alarme' && reading.missing) reading = read(kind)
    const minutes = kind === 'timer' && reading.missing && s.quick ? JUST_NUMBER.exec(fold(after))?.[0].length : undefined
    if (minutes) reading = readWhen(`${after.slice(0, minutes)} minutos${after.slice(minutes)}`, s.now, { kind })
    // Com o assunto antes, o que vem depois do pedido só diz quando.
    const named = topic(atStart ? reading.rest.replace(MARK, ' ') : (reading.rest.split(MARK)[0] as string))
    const subject = SOMETHING.test(fold(named)) ? '' : named
    const points = THIS.test(fold(subject))
    const event = !!reading.missing && EVENT.test(fold(after))
    const when = reading.missing !== 'quando'

    if (!s.quick) {
      if (words(plain) > 30) return null
      if (made && (!when || OTHERS.test(plain))) return null
      // "Me lembra de ligar pro contador" é um pedido mesmo sem dizer quando; "me avisa se der", não.
      if (!when && !(said === 'lembrete' && atStart && /^[\s,]*de \p{L}+[aei]r(?!\p{L})/u.test(fold(after)) && words(subject) <= 10)) return null
    }
    if (timed && (!when || !atStart)) continue
    // "Me chama de chefe" não marca nada.
    if (!when && said === 'aviso' && /^\s*de(?!\p{L})/u.test(fold(after))) return null
    // Sem data nem assunto que ligue: "me lembra a música do Titanic".
    if (!when && !made && !bare && said === 'lembrete' && !/^(?:\s*$|[\s,]*(?:de|d[ao]s?|d?isso|que|pr[ao]|para|quando|assim que|depois|mais tarde|logo)(?!\p{L}))/u.test(fold(after))) return null
    return { kind, text: points ? '' : subject, points, reading, event, calendar: calendar === true }
  }
  return null
}

// O que já existe

const THEM = `(?<them>lembretes?|alarmes?|despertador(?:es)?|timers?|temporizador(?:es)?|cronometro|contagem(?: regressiva)?)`
const THE = '(?: (?:d?[oa]s?|d?ess[ea]s?|d?est[ea]s?|aquel[ea]s?|n?[oa]s?|meus?|minhas?|tod[oa]s?|cada))*'
const REMOVE =
  '(?:cancel(?:a|e|ar)|apag(?:a|ar)|apague|remov(?:e|a|er)|tir(?:a|e|ar)|exclu(?:i|a|ir)|delet(?:a|e|ar)|desmarc(?:a|ar)|desmarque|esquec(?:e|a|er)|desativ(?:a|e|ar)|desist(?:e|i|ir)|limp(?:a|e|ar)|elimin(?:a|e|ar))'
const STOP = '(?:deslig(?:a|ar)|desligue|par(?:a|e|ar)(?: de tocar)?|silenci(?:a|e|ar)|cal(?:a|e|ar)|interromp(?:e|a|er)|encerr(?:a|e|ar)|fech(?:a|e|ar))'
const DELAY = '(?:adi(?:a|e|ar)|posterg(?:a|ar)|postergue|empurr(?:a|e|ar)|atras(?:a|e|ar))'
const CHANGE = '(?:mud(?:a|e|ar)|troc(?:a|ar)|troque|pass(?:a|e|ar)|alter(?:a|e|ar)|remarc(?:a|ar)|remarque|reagend(?:a|e|ar)|jog(?:a|ar)|jogue|transfer(?:e|ir)|transfira)(?: a hora| o horario| a data| o dia)?'
const POSTPONES = new RegExp(`^${DELAY}`)
const LEFT = '(?:quanto|quantos minutos)(?: tempo)?(?: ainda)? (?:falta|faltam|resta|restam|tem)(?: ainda)?'
const SHOW = '(?:mostr(?:a|e|ar)|list(?:a|e|ar)|diz|diga|fal(?:a|e|ar)|le|leia|ler|ve|veja|ver|cont(?:a|e|ar)|abr(?:e|a|ir))'

const kindOf = (word: string): ReminderKind | null => (word.startsWith('lembr') ? 'lembrete' : /^(?:alarm|despert)/.test(word) ? 'alarme' : word ? 'timer' : null)

interface Managed {
  fazer: Act
  tipo?: ReminderKind
  qual?: string
  quando?: string
  todos?: true
  /** Perguntou do dia, e não dos lembretes: o que está na agenda ele não vê. */
  agenda?: true
  /** Só entre os que ele acabou de mostrar. */
  mostrados?: true
  /** "Qual é o próximo?": só o primeiro. */
  proximo?: true
}
interface Manage {
  re: RegExp
  /** Só quando algo está tocando, num pedido rápido. */
  ringing?: true
  quick?: true
  make(g: (name: string) => string, plain: (name: string) => string, s: Situation): Managed | null
}
const manage = (source: string, make: Manage['make'], extra: Pick<Manage, 'ringing' | 'quick'> = {}): Manage => ({ re: new RegExp(`^(?:${source})$`, 'du'), make, ...extra })
/** Sem a palavra "lembrete": só vale quando o assunto que a pessoa disse está mesmo marcado. */
const known = (source: string, fazer: Act): Manage => manage(source, (g, _p, s) => (s.marked?.(g('q'), true) ? { fazer, qual: g('q') } : null))
/** "O da luz", "o das 9": assim ninguém fala de uma janela, de um arquivo ou da lâmpada. */
const THAT_ONE = '(?:[oa]s?|ess[ea]s?|aquel[ea]s?) d[aeo]s? '

/** "Paguei" é de "pagar": o lembrete diz o que fazer, e a pessoa diz o que fez. */
const DID: Record<string, string> = { fiz: 'fazer', fui: 'ir', vi: 'ver', dei: 'dar', li: 'ler', pus: 'por', vim: 'vir', tive: 'ter', trouxe: 'trazer', disse: 'dizer' }
function infinitives(past: string): string[] {
  if (DID[past]) return [DID[past]]
  if (past.endsWith('ei')) return [`${past.slice(0, -2).replace(/qu$/, 'c').replace(/gu$/, 'g')}ar`]
  return past.endsWith('i') ? [`${past.slice(0, -1)}er`, `${past.slice(0, -1)}ir`] : []
}
/** Um dia, ou uma hora escrita como hora: em "o volume pra 10", o 10 não é uma. */
const SURE_TIME = /\d ?h(?!\p{L})|\d:\d\d|(?<!\p{L})(?:horas?|meio[- ]dia|meia[- ]noite|as (?=\d)|hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia \d|semana|mes)(?!\p{L})/u
const isMany = (word: string) => word.endsWith('s')

/** O pedido fala de uma data ou hora, e de mais nada? */
function onlyTime(text: string, s: Situation, kind: ReminderKind | 'adiar' = 'lembrete'): string | null {
  const r = kind === 'adiar' ? readDelay(text, s.now) : readWhen(text, s.now, { kind })
  return r.used && !topic(r.rest) && r.missing !== 'quando' ? r.used : null
}
const onlyDay = (text: string, s: Situation) => {
  const r = readWhen(text, s.now, { kind: 'lembrete' })
  return r.day && !r.clock && !topic(r.rest)
}
const theDay: Manage['make'] = (g, _p, s) => (onlyDay(g('q'), s) ? { fazer: 'listar', qual: g('q'), agenda: true } : null)

/** "O lembrete de ligar pra Ana pra sexta": o destino é o último "pra" que diz quando. */
function splitWhen(whole: string, delay: boolean, s: Situation): { qual: string; quando: string } {
  let out = { qual: whole, quando: '' }
  const cutAt = (re: RegExp) => {
    for (const m of [...fold(whole).matchAll(re)].toReversed()) {
      const quando = onlyTime(whole.slice(m.index), s, delay ? 'adiar' : 'lembrete')
      if (quando) out = { qual: whole.slice(0, m.index).trim(), quando }
    }
  }
  cutAt(/(?<!\p{L})(?:pr[ao]s?|para|em|por|mais)(?!\p{L})/gu)
  // "Adia o alarme 10 minutos"
  if (!out.quando && delay) cutAt(/(?<![\p{L}\d])(?:\d+|um|uma|dois|duas|tres|cinco|dez|quinze|vinte|trinta|meia)(?![\p{L}\d])/gu)
  return out
}

const AGAIN = '(?: (?:de novo|novamente|outra vez|depois|mais tarde|disso|isso))*'
const YES_DONE =
  '(?:(?:ja )?(?:fiz|feito|foi|paguei|tomei|comprei|liguei|mandei|acordei|levantei|ouvi|vi|sei|entendi|escutei)|ja (?:\\p{L}+(?:ei|i)|era)|to (?:indo|acordad[oa]|de pe|sabendo)|pronto|ok|okay|ta|ta bom|ta bem|ta certo|certo|beleza|blz|obrigad[oa]|valeu|pode (?:parar|desligar|deixar)|para|parar|pare|chega|desliga|desligar|desligue|silencio|quieto|cala a boca|cancela|cancelar|fecha|concluid[oa]|resolvido|combinado|perfeito|entendido|sim|isso)'

const MANAGES: Manage[] = [
  // Responder ao que está tocando
  manage(`${YES_DONE}(?:[\\s,.!]+(?:${YES_DONE}|ai|isso|jarvis|por favor|agora))*`, () => ({ fazer: 'feito' }), { ringing: true, quick: true }),
  manage('soneca|cochilo|(?:so )?mais um pouc(?:o|ado|quinho)|mais um cochilo|(?:me )?deixa (?:eu )?(?:dormir|cochilar)(?: mais)?(?: um pouc(?:o|quinho))?|(?:me lembra |me avisa |me chama )?(?:mais tarde|depois|daqui a pouco)|agora nao', () => ({ fazer: 'adiar' }), { ringing: true, quick: true }),
  manage(`(?:(?:(?<wake>me (?:acord|despert)(?:a|e|ar))|me (?:lembr|avis|cham)(?:a|e|ar)|deixa|bota|coloca|poe)${AGAIN} ?)?(?<q>.+)`, (g, p, s) => {
    // "Me acorda amanhã às 7", com um lembrete na tela, é um alarme novo.
    if (p('wake') && !s.ringing.includes('alarme')) return null
    const quando = onlyTime(g('q'), s, 'adiar')
    return quando ? { fazer: 'adiar', quando } : null
  }, { ringing: true, quick: true }),
  manage(`${DELAY}(?: (?:isso|esse|essa|ele|ai))?(?<q>.*)`, (g, _p, s) => {
    if (!g('q')) return { fazer: 'adiar' }
    const quando = onlyTime(g('q'), s, 'adiar')
    return quando ? { fazer: 'adiar', quando } : null
  }, { ringing: true, quick: true }),

  // Parar, cancelar, adiar e mudar
  manage(`${STOP}${THE} ${THEM}(?<q>.*)`, (g, p, s) => {
    const tipo = kindOf(p('them')) ?? undefined
    const base = { tipo, ...(g('q') ? { qual: g('q') } : {}) }
    return tipo && s.ringing.includes(tipo) && !g('q') ? { fazer: 'feito', ...base } : { fazer: 'cancelar', ...base, ...(isMany(p('them')) && !g('q') ? { todos: true as const } : {}) }
  }),
  manage(`${REMOVE}${THE} ${THEM}(?<q>.*)`, (g, p) => {
    const many = isMany(p('them')) && !g('q')
    return { fazer: 'cancelar', ...(many && p('them').startsWith('lembr') ? {} : { tipo: kindOf(p('them')) ?? undefined }), ...(g('q') ? { qual: g('q') } : {}), ...(many ? { todos: true as const } : {}) }
  }),
  manage(`nao precisa(?: mais)? (?:me )?(?:lembrar|avisar|acordar|chamar)(?: mais)?(?<q>.*)`, (g) => ({ fazer: 'cancelar', ...(g('q') ? { qual: g('q') } : {}) })),
  manage(`(?:${DELAY}|${CHANGE})${THE} ${THEM}(?:(?<q>.*?))(?<w>(?: |^)(?:pr[ao]s?|para|em|por|mais)(?!\\p{L}).*)?`, (g, p, s) => {
    const delay = POSTPONES.test(p('all'))
    const { qual, quando } = splitWhen(`${g('q')} ${g('w')}`.trim(), delay, s)
    return { fazer: delay ? 'adiar' : 'mudar', tipo: kindOf(p('them')) ?? undefined, ...(qual ? { qual } : {}), ...(quando ? { quando } : {}) }
  }),
  // "Muda o da luz pra 10h", "adia a reunião pra sexta"
  manage(`(?:${DELAY}|${CHANGE}) (?<q>.+)`, (g, p, s) => {
    const delay = POSTPONES.test(p('all'))
    const { qual, quando } = splitWhen(g('q'), delay, s)
    const that = new RegExp(`^${THAT_ONE}`).test(fold(qual))
    if (!qual || !s.marked) return null
    // Com dia ou hora, "passa a reunião pra sexta" é um pedido destes mesmo sem reunião marcada, e ele diz que não achou.
    if (!s.marked(qual, !that) && !(s.quick && SURE_TIME.test(fold(quando)))) return null
    // "Troca a luz" não diz para quando; "troca o da luz", sim, é de um lembrete.
    if (!quando && !delay && !that) return null
    return { fazer: delay ? 'adiar' : 'mudar', qual, ...(quando ? { quando } : {}) }
  }),
  manage(`(?:${REMOVE}|${STOP}) (?<q>${THAT_ONE}.+)`, (g, _p, s) => (s.marked?.(g('q')) ? { fazer: 'cancelar', qual: g('q') } : null)),
  // "Mais 5 minutos no timer", "aumenta o timer em 5 minutos"
  manage(`(?:(?:coloc(?:a|ar)|coloque|bot(?:a|e|ar)|poe|ponha|adicion(?:a|e|ar)|acrescent(?:a|e|ar)|da|de) )?(?<q>mais .+?) (?:n[oa]|pr[oa]|d[oa]|ao)${THE} ${THEM}(?<w>.*)`, (g, p, s) => {
    const quando = onlyTime(g('q'), s, 'timer')
    return quando ? { fazer: 'adiar', tipo: kindOf(p('them')) ?? undefined, ...(g('w') ? { qual: g('w') } : {}), quando } : null
  }),
  manage(`(?:aument(?:a|e|ar)|estend(?:e|a|er)|prolong(?:a|ar)|prolongue|estic(?:a|ar)|estique)${THE} ${THEM}(?<q>.*)`, (g, p, s) => {
    const { qual, quando } = splitWhen(g('q'), true, s)
    return quando ? { fazer: 'adiar', tipo: kindOf(p('them')) ?? undefined, ...(qual ? { qual } : {}), quando } : null
  }),
  // "Apaga a luz" é outra coisa: sem o "o da", só os verbos que servem para um compromisso.
  known('(?:cancel(?:a|e|ar)|desmarc(?:a|ar)|desmarque|esquec(?:e|a|er)) (?<q>.+)', 'cancelar'),
  // "Já paguei a luz": feito, mesmo antes da hora. "Já falei com o João" não dá a reunião com ele por feita.
  manage('(?:eu )?(?:ja )?(?:eu )?(?<v>\\p{L}+) (?<q>.+)', (g, p, s) => {
    const qual = infinitives(p('v')).map((v) => `${v} ${g('q')}`).find((t) => s.marked?.(t, true))
    return qual ? { fazer: 'feito', qual } : null
  }),

  // Ver
  manage(`(?:(?:me )?${SHOW} )?(?:(?:qual|quando|que horas?)(?: (?:e|sera|vai ser))?)?${THE} proximo ${THEM}`, (_g, p) => ({ fazer: 'listar', tipo: kindOf(p('them')) ?? undefined, proximo: true })),
  manage(`(?:(?:[oa]s?|meus?) )?${THEM}(?<q>.*?)(?: (?:ainda|mesmo|ja))* (?:ta|esta|tao|estao)(?: (?:ainda|mesmo|ja))* (?:marcad|ligad|ativad|program|agendad|ativ)[oa]d?[oa]?s?`, (g, p) => ({ fazer: 'listar', tipo: kindOf(p('them')) ?? undefined, ...(g('q') ? { qual: g('q') } : {}) })),
  manage(
    `(?:(?:me )?${SHOW}(?: (?:pra mim|ai|me))*(?: (?:quais|que|qual))?(?: (?:sao|e))?${THE}|(?:quais|que|qual|quantos)(?: (?:sao|e|os|o|meus?|minhas?|proxim[oa]s?))*|(?:eu )?(?:tenho|tem|ha|existe)(?: (?:algum|alguma|mais algum|outro))?|(?:cade|onde (?:estao|ficam?|esta))${THE}|meus?)(?: proximos?)? ${THEM}(?: (?:que )?(?:eu |voce )?(?:tenho|tem|estao|tao|esta|ta|marcad[oa]s?|ligad[oa]s?|ativ[oa]s?|salv[oa]s?|criei|pus|coloquei))*(?<q>.*)`,
    (g, p) => ({ fazer: 'listar', ...(isMany(p('them')) && p('them').startsWith('lembr') ? {} : { tipo: kindOf(p('them')) ?? undefined }), ...(g('q') ? { qual: g('q') } : {}) }),
  ),
  manage('lembretes|alarmes|timers', () => ({ fazer: 'listar' }), { quick: true }),
  manage(`(?:${SHOW} )?(?:o )?que(?: e que)? (?:eu )?(?:tenho|tem|ha)(?: (?:marcad[oa]s?|agendad[oa]s?|que fazer|(?:pra|para|de|a) (?:fazer|lembrar)))*(?<q> .+)`, theDay, { quick: true }),
  manage('(?:eu )?(?:tenho|tem|ha) (?:mais )?(?:algo|alguma coisa|algum compromisso)(?: (?:marcad[oa]|agendad[oa]|(?:pra|para|a) fazer))*(?<q> .+)', theDay, { quick: true }),
  manage('(?:(?:do|o|de) )?que(?: e que)? (?:voce|vc|ce) (?:vai|tem que|tem (?:pra|para)|precisa) me lembrar(?<q>.*)', (g) => ({ fazer: 'listar', ...(g('q') ? { qual: g('q') } : {}) })),
  manage(`(?:quando|(?:pra |para |a )?que horas?)(?: (?:e|sera|vai ser|toca|vai tocar|ta|esta|acaba|termina))*${THE}(?: proximo)? ${THEM}(?<q>.*?)(?: (?:vai )?(?:toca|acaba|termina|apita)r?)?`, (g, p) => ({ fazer: 'listar', tipo: kindOf(p('them')) ?? undefined, ...(g('q') ? { qual: g('q') } : {}) })),
  manage(`${LEFT}(?: (?:pr[oa]|para|n[oa]|d[oa]|de|acabar|terminar|tocar|o))* ${THEM}(?<q>.*)`, (g, p) => ({ fazer: 'listar', tipo: kindOf(p('them')) ?? undefined, ...(g('q') ? { qual: g('q') } : {}) })),
  manage(`${LEFT}(?: (?:pra |para )?(?:acabar|terminar|tocar))?|falta (?:muito|pouco)(?: tempo)?|(?:ja )?(?:ta|esta) (?:acabando|quase)`, (_g, _p, s) => (s.timing ? { fazer: 'listar', tipo: 'timer' } : null)),
  known(`${LEFT}(?: (?:pr[oa]s?|para(?: [oa]s?)?|d[oa]s?|n[oa]s?|acabar [oa]|terminar [oa]|tocar [oa]))* (?<q>.+)`, 'listar'),
  known('(?:quando|que dia|(?:pra |para |a )?que horas?)(?: (?:e que|e|sera|vai ser|fica|ficou|cai|(?:eu )?tenho|ta|esta|marquei|marcamos|marcad[oa]))* (?<q>.+)', 'listar'),
]

function managed(p: Piece, s: Situation): Managed | null {
  for (const { re, make, ringing, quick } of MANAGES) {
    if ((quick && !s.quick) || (ringing && !s.ringing.length)) continue
    const m = re.exec(p.plain)
    if (!m) continue
    const at = (name: string) => m.indices?.groups?.[name]
    const piece = (from: 'text' | 'plain') => (name: string) => (name === 'all' ? p[from] : at(name) ? p[from].slice(...(at(name) as [number, number])).trim() : '')
    const made = make(piece('text'), piece('plain'), s)
    if (made) return made
  }
  return null
}

const GIVE_UP = /^(?:nao|nada|deixa(?: (?:pra la|quieto|isso))?|esquece|cancela|desisto|nenhum|nenhuma|depois eu vejo|nao precisa|nao quero)(?:[\s,.!]+(?:nao|nada|obrigad[oa]|precisa|mais|pra la|valeu))*$/
const AGREE = /^(?:sim|isso|pode(?: ser)?|quero|claro|ok|ta|ta bom|beleza|certo|por favor|aham|uhum|bora|exato|perfeito)(?:[\s,.!]+(?:sim|isso|pode(?: ser)?|quero|por favor|ai))*$/
const CORRECTS = /^(?:(?:nao|melhor|na verdade|alias|quer dizer|digo|desculpa|opa|ops|muda|troca|coloca|bota|poe|passa|deixa|pode ser|prefiro|e)(?:[\s,]+|$))+/

/** A resposta a "Quando?". Um número sozinho é a hora, ou os minutos de um timer. */
function answered(p: Piece, pending: Extract<Pending, { ask: 'quando' }>, s: Situation): string | null {
  const text = p.text.slice(CORRECTS.exec(p.plain)?.[0].length ?? 0)
  if (!text.trim()) return null
  const number = new RegExp(`^(?:as? |pr[ao]s? |de |em |uns |umas )?(?:\\d{1,2}|\\p{L}+(?: e \\p{L}+)?)$`, 'u').test(fold(text))
  const tries = number ? (pending.kind === 'timer' ? [`${text} minutos`] : [`às ${text.replace(/^(?:às|as|à|a|pras|pra)\s+/i, '')}`]) : []
  for (const t of [text, ...tries]) {
    // "Hoje", e depois "às 9": as duas partes fazem uma data só.
    for (const whole of pending.used ? [`${pending.used} ${t}`, t] : [t]) {
      const r = readWhen(whole, s.now, { kind: pending.kind })
      if (r.used && !r.missing && words(topic(r.rest)) === 0) return r.used
    }
  }
  return null
}

// Mais de um pedido na mesma frase

const toStep = ({ kind, text, points, reading, event, calendar }: Asked, more: Record<string, unknown> = {}): Step => ({
  tool: 'criar_lembrete',
  args: { texto: text, tipo: kind, quando: reading.used, ...(points ? { isto: true } : {}), ...(event ? { evento: true } : {}), ...(calendar ? { agenda: true } : {}), ...more },
})

/** Um dos pedidos da frase. */
interface Unit {
  steps: Step[]
  asked: Asked | null
  managed: Managed | null
}
const INFINITIVE = /^(?:\p{L}+[aei]|i)r(?!\p{L})/u
/** "Lembretes e alarmes": tudo o que está marcado. */
const ALL_KINDS = /(?<!\p{L})(?:lembretes|alarmes|timers)(?:,? (?:e )?(?:[oa]s |meus )?(?:lembretes|alarmes|timers)(?!\p{L}))+/u

/** O pedido inteiro, sem o chamado e a cortesia. */
function clean(text: string, s: Situation): Piece | null {
  const p = core(text, s)
  if (!p) return null
  const q = without(p, POLITE_END)
  const all = ALL_KINDS.exec(q.plain)
  return all ? piece(`${q.text.slice(0, all.index)}lembretes${q.text.slice(all.index + all[0].length)}`) : q
}

/** O que liga o verbo a quem ou onde, e como cada um se junta ao artigo: "pra" e "o João" dão "pro João". */
const LINKS: [re: string, joined: Record<string, string>][] = [
  ['com', { o: 'com o', a: 'com a', os: 'com os', as: 'com as', '': 'com' }],
  ['pr[ao]s?|para', { o: 'pro', a: 'pra', os: 'pros', as: 'pras', '': 'para' }],
  ['n[ao]s?|em', { o: 'no', a: 'na', os: 'nos', as: 'nas', '': 'em' }],
  ['d[aeo]s?', { o: 'do', a: 'da', os: 'dos', as: 'das', '': 'de' }],
  ['aos?|às?', { o: 'ao', a: 'à', os: 'aos', as: 'às', '': 'a' }],
]
const TAIL = /(?<=\S) (?:com|pr[ao]s?|para|n[ao]s?|em|sobre|aos?|às?) /iu

/** "Não, é a água", dito de "pagar a luz": o verbo e o resto continuam, e só muda o que a pessoa corrigiu. */
export function corrected(old: string, said: string): string {
  const [was, now] = [fold(old), fold(said)]
  if (!was || INFINITIVE.test(now)) return said
  // "É com o Pedro", de "falar com a Ana".
  const same = LINKS.find(([re]) => new RegExp(`^(?:${re}) `).test(now))
  const at = same ? was.search(new RegExp(`(?<!\\p{L})(?:${same[0]}) `, 'u')) : -1
  if (at > 0) return `${old.slice(0, at)}${said}`
  const verb = INFINITIVE.exec(was)?.[0]
  if (!verb) return said.replace(/^(?:os?|as?|uma?) /i, '')
  const object = old.slice(verb.length + 1)
  // "É a Maria", de "ligar pra Ana". Sem acento, "ir à farmácia" e "pagar a luz" seriam iguais.
  const link = LINKS.map(([re, joined]) => ({ length: new RegExp(`^(?:${re}) `, 'i').exec(object)?.[0].length ?? 0, joined })).find((l) => l.length)
  const article = /^(?:os?|as?)(?= )/.exec(now)?.[0] ?? ''
  const fixed = link ? `${link.joined[article]} ${said.slice(article.length).trim()}` : said
  // "É a moto", de "levar o carro na oficina".
  const tail = TAIL.exec(object.slice(link?.length ?? 0))
  return `${old.slice(0, verb.length)} ${fixed}${tail ? object.slice((link?.length ?? 0) + tail.index) : ''}`
}

function unit(text: string, s: Situation): Unit | null {
  const p = clean(text, s)
  if (!p?.plain) return null
  const manages = managed(p, s)
  if (manages) return { steps: [{ tool: 'lembretes', args: { ...manages } }], asked: null, managed: manages }
  const order = asked(p, s)
  if (order) return { steps: [toStep(order)], asked: order, managed: null }
  // O infinitivo continua o assunto: "...de ligar pra Ana e mandar o contrato".
  const others = s.only || INFINITIVE.test(p.plain) ? null : parseOrders(text, s)
  return others && { steps: others, asked: null, managed: null }
}

const CUTS = /\s*[,;.!?]\s+(?:(?:e|ai|depois|tambem|entao)\s+)*|\s+e\s+(?:(?:ai|depois|tambem|entao)\s+)*/g
/** O "e" era da hora: "às 6 e 15", "1 hora e meia". Num timer, "5 pro ovo" é outro. */
const STILL_TIME = /^(?:\d{1,2}|meia|(?:um )?quarto|dez|quinze|vinte|trinta|quarenta|cinquenta|cinco)(?: ?min\p{L}*)?(?![\p{L}\d:])/u
/** "...e perguntar se ele pode às 10": a hora é do que ela vai dizer. */
const TELLS = /^\p{L}+[aei]r (?:se|que|quando|onde|qual|quais|quanto)(?!\p{L})/u
/** Texto livre: um "alarme" no meio de uma busca não é um pedido. */
const FREE_TEXT = ['pesquisar_na_web', 'escrever', 'procurar_arquivos']
const START: Record<ReminderKind, string> = { lembrete: 'me lembra', alarme: 'me acorda', timer: 'põe um timer' }
const NEW: Record<ReminderKind, string> = { lembrete: 'cria um lembrete', alarme: 'põe um alarme', timer: 'põe um timer' }
/** "E outro pras 6 e 15", "e bota outro de 5 minutos", "e mais um às 10", "e um timer de 10 minutos". */
const ONE_MORE = new RegExp(`^(?:${MAKE}(?: ai)? )?(?:(?:outr[oa]|mais uma?|um novo|uma nova)(?: (?<noun>lembrete|alarme|despertador|timer|temporizador))?|uma? (?<also>lembrete|alarme|despertador|timer|temporizador))(?=$|[\\s,:])`, 'u')
/** "Cancela o alarme das 7 e põe pras 8". */
const PUT = new RegExp(`^${MAKE}(?: ai)?(?= (?:pr[ao]s?|para|as|a|de|em) )`, 'u')
/** "E 10 minutos antes também": mais um aviso do mesmo. */
const EXTRA = /^(?:(?:e|ai|tambem|outr[oa]|mais uma?|me (?:lembr|avis|cham)(?:a|e|ar)|avis(?:a|e|ar)|lembr(?:a|e|ar)) )*(?<q>.+? antes)(?: tambem| disso| dele| dela)*$/u

/** A hora que vem depois é do mesmo dia: "amanhã às 9 ... e às 10". */
function sameDay(reading: Reading, before: Reading, s: Situation, kind: ReminderKind): Reading {
  const first = before.whens[0]
  if (reading.days || !reading.clock || reading.after !== null || before.after !== null || !first || first.repeat?.type === 'intervalo') return reading
  // "Um pras 6 e outro pras 6 e 15", às 16h: se o primeiro toca às 18h, o segundo toca às 18h15.
  const turn = kind === 'alarme' && !before.days && before.either && reading.either && first.at.getHours() >= 12 ? ' da tarde' : ''
  const both = readWhen(`${before.days || dateIn(first.at)} ${reading.used}${turn}`, s.now, { kind })
  return both.missing ? reading : both
}

/** O pedido que vem depois de outro na mesma frase, sabendo o que já foi dito nele. */
function next(text: string, before: Unit, s: Situation, joined: boolean): Unit | null {
  const p = piece(text.trim().replace(/[\s,;.!?]+$/, ''))
  const prior = before.asked
  const made = (a: Asked, more: Record<string, unknown> = {}): Unit => ({ steps: [toStep(a, { junto: true, ...more })], asked: a, managed: null })

  if (prior && !prior.reading.missing) {
    // "Dentista sexta às 10 e um dia antes também". Só com a vírgula, "sexta às 10, um dia antes", é um aviso só.
    const extra = EXTRA.exec(p.plain)?.groups?.q
    if (extra && (joined || extra !== p.plain)) {
      const words = p.text.slice(p.plain.indexOf(extra)).slice(0, extra.length)
      if (isLead(words, s)) return made({ ...prior, reading: readWhen(`${prior.reading.used} ${words}`, s.now, { kind: prior.kind }) }, { antes: words })
    }
  }
  const more = ONE_MORE.exec(p.plain) ?? (before.managed ? PUT.exec(p.plain) : null)
  const noun = more?.groups?.noun ?? more?.groups?.also
  const kind = noun ? kindOf(noun) : (prior?.kind ?? before.managed?.tipo ?? null)
  if (more && kind) {
    const a = asked(piece(`${NEW[kind]}${p.text.slice(more[0].length)}`), s)
    if (!a || a.reading.missing) return null
    return made({ ...a, text: a.text || (kind === 'lembrete' ? (prior?.text ?? '') : ''), reading: prior ? sameDay(a.reading, prior.reading, s, a.kind) : a.reading })
  }

  const { managed: act } = before
  // "Cancela o alarme e o timer"
  const them = act && act.fazer !== 'listar' && new RegExp(`^(?:[oa]s? |meus? )?${THEM}(?<q>(?: .*)?)$`, 'u').exec(p.plain)?.groups
  if (them) {
    const also: Managed = { fazer: act.fazer, tipo: kindOf(them.them as string) ?? undefined, ...(them.q ? { qual: p.text.slice(p.text.length - them.q.length).trim() } : {}) }
    return { steps: [{ tool: 'lembretes', args: { ...also } }], asked: null, managed: also }
  }
  const own = INFINITIVE.test(p.plain) ? null : unit(p.text, s)
  if (own?.asked?.reading.missing && before.steps.some((x) => FREE_TEXT.includes(x.tool))) return null
  if (own?.asked && prior && !prior.reading.missing) {
    // "Me lembra da luz amanhã às 9 e me avisa do gás também": sem dizer quando, é junto.
    return made({ ...own.asked, reading: own.asked.reading.missing === 'quando' && !own.asked.event ? prior.reading : sameDay(own.asked.reading, prior.reading, s, own.asked.kind) })
  }
  if (own) return own
  // "Apaga o lembrete da luz e o do dentista"
  if (act?.qual && act.fazer !== 'listar' && s.marked?.(p.text)) return { steps: [{ tool: 'lembretes', args: { ...act, qual: p.text } }], asked: null, managed: act }

  // Sem repetir o pedido: "...e de ligar pro João às 10".
  if (!prior?.text || prior.reading.missing || (STILL_TIME.test(p.plain) && !(prior.kind === 'timer' && JUST_NUMBER.test(p.plain))) || TELLS.test(p.plain)) return null
  const a = asked(piece(`${START[prior.kind]} ${p.text}`), s)
  if (!a?.text || a.reading.missing || a.reading.borrowed) return null
  const [x, y] = [prior.reading, a.reading]
  // Uma disse só o dia, e a outra só a hora: é um lembrete só. "A cada 2 horas" não espera uma hora.
  if (x.after === null && y.after === null && x.whens[0]?.repeat?.type !== 'intervalo' && ((x.days && !x.clock && !y.days) || (!x.days && x.clock && !y.clock))) return null
  // "Tomar o remédio às 8 e o antibiótico às 20": o verbo é o mesmo. "E do dentista às 10" é outro assunto.
  const raw = tidy(y.rest.replace(MARK, ' '))
  const carried = a.kind === 'lembrete' && raw && !INFINITIVE.test(fold(a.text)) && !/^(?:d[aeo]s?|que|sobre) /.test(p.plain)
  return made({ ...a, text: carried ? corrected(prior.text, raw) : a.text, reading: sameDay(y, x, s, a.kind) })
}

/** Só diz quanto antes: "um dia antes". */
function isLead(text: string, s: Situation): boolean {
  const r = readWhen(text, s.now, { kind: 'lembrete' })
  return r.lead > 0 && !r.days && !r.clock && r.after === null && !topic(r.rest)
}

const MOST_PARTS = 8
/** Quantas divisões ele experimenta: uma frase enorme não pode travar a conversa. */
const MOST_TRIES = 150
/** O resto da frase, depois do primeiro pedido. Tudo precisa ser pedido: senão, é um só. */
function follow(text: string, before: Unit, s: Situation, left: number, cut: string, tries: { left: number }): Step[] | null {
  // "Amanhã às 15h, 10 minutos antes" é uma hora só; com "e" ou um ponto, são duas coisas.
  const joined = /(?<!\p{L})(?:e|tambem)(?!\p{L})|[.;!?]/u.test(cut)
  if (left > 1) {
    for (const m of fold(text).matchAll(CUTS)) {
      if (tries.left-- <= 0) return null
      const u = next(text.slice(0, m.index), before, s, joined)
      const others = u && follow(text.slice(m.index + m[0].length), u, s, left - 1, m[0], tries)
      if (others) return [...u.steps, ...others]
    }
  }
  return next(text, before, s, joined)?.steps ?? null
}

/** "Me lembra de pagar a luz amanhã às 9 e de ligar pro João às 10", "abre o Spotify e me acorda às 7". */
function several(p: Piece, s: Situation): Step[] | null {
  // Um "ok" no fim da frase não responde ao que está tocando.
  const calm = { ...s, ringing: [] }
  const tries = { left: MOST_TRIES }
  for (const m of p.plain.matchAll(CUTS)) {
    const [head, tail] = [p.text.slice(0, m.index), p.text.slice(m.index + m[0].length)]
    const first = unit(head, calm)
    if (!first || !tail.trim()) continue
    const a = first.asked
    if (a && !a.reading.missing && !a.text) {
      // "Me acorda às 7 e me lembra de levar o guarda-chuva": é o alarme que lembra.
      const about = unit(tail, calm)?.asked
      if (about?.text && about.reading.missing === 'quando' && !about.event) return [toStep({ ...a, text: about.text })]
    }
    // O que "apaga o do pão e do leite" quer é um lembrete só, se houver um com os dois.
    const whole = first.managed?.qual && managed(p, calm)
    if (whole && whole.qual && s.marked?.(whole.qual)) return null
    const others = follow(tail, first, calm, MOST_PARTS - 1, m[0], tries)
    if (!others) continue
    const steps = [...first.steps, ...others]
    if (!steps.some((x) => x.tool === 'criar_lembrete' || x.tool === 'lembretes')) return null
    // A pergunta fica por último: "me lembra de pagar a luz e abre o Spotify" abre primeiro, e depois pergunta quando.
    if (a?.reading.missing) return others.every((x) => x.tool !== 'criar_lembrete' || x.args.quando) ? [...others, ...first.steps] : null
    return steps
  }
  return null
}

// Depois de marcar, e oferecendo

const CHAT = /^(?:sim|nao|ok|okay|ta|ta bom|beleza|blz|valeu|obrigad[oa]|brigad[oa]|legal|show|otimo|perfeito|certo|isso|oi|ola|bom dia|boa tarde|boa noite|tchau|entendi|combinado|massa|top|boa)(?!\p{L})/u
/** A fala pode ser o assunto de um lembrete, e não outra coisa? */
function isSubject(p: Piece, s: Situation): boolean {
  return words(p.plain) <= 14 && !/\?\s*$/.test(p.text) && !CHAT.test(p.plain) && !RECALL.test(p.plain) && !parseOrders(p.text, s) && !unit(p.text, { ...s, ringing: [], only: true })
}
const WRONG = /^(?:(?:nao|na verdade|alias|quer dizer|digo|desculpa|opa|ops|errei|errado|perai|espera)[\s,.]+)+(?:(?:nao )?(?:e|era|eh|foi|quis dizer|quero dizer)\s+)(?<q>.+)$/u

/** O que se diz logo depois de marcar: outra hora, o que faltou, um conserto, mais um aviso. */
function afterMaking(p: Piece, s: Situation): Step | null {
  if (/^(?:cancela|cancele|apaga|desfaz|desfaca|deixa pra la|esquece|nao precisa(?: mais)?)(?: (?:isso|esse|ele|ai|tudo|os dois))?$/.test(p.plain)) return { tool: 'lembretes', args: { fazer: 'cancelar', ultimo: true } }
  const text = p.text.slice(CORRECTS.exec(p.plain)?.[0].length ?? 0)
  const quando = text.trim() && onlyTime(text, s)
  if (quando) return { tool: 'lembretes', args: { fazer: 'mudar', ultimo: true, quando } }
  const last = s.made.at(-1) as Made
  const extra = EXTRA.exec(p.plain)?.groups?.q
  if (extra) {
    const lead = p.text.slice(p.plain.indexOf(extra)).slice(0, extra.length)
    if (isLead(lead, s)) return { tool: 'criar_lembrete', args: { texto: last.text, tipo: last.kind, quando: `${last.when} ${lead}`, antes: lead } }
  }
  // "Não, é a água"
  const fixed = WRONG.exec(p.plain)?.groups?.q
  if (fixed && words(fixed) <= 12 && !/\?\s*$/.test(p.text)) {
    const right = readWhen(p.text.slice(p.text.length - fixed.length), s.now, { kind: 'lembrete' })
    const texto = tidy(right.rest)
    if (texto && right.missing !== 'passou') return { tool: 'lembretes', args: { fazer: 'mudar', ultimo: true, texto, ...(right.missing ? {} : { quando: right.used }) } }
  }
  // "Me lembra amanhã às 9", e depois "de pagar a luz".
  if (s.made.some((m) => !m.text) && (/^(?:(?:e|eh) )?(?:de|d[ao]s?|pr[ao]s?|para|que|sobre) /.test(p.plain) || INFINITIVE.test(p.plain)) && isSubject(p, s)) {
    const texto = topic(p.text)
    if (texto) return { tool: 'lembretes', args: { fazer: 'mudar', ultimo: true, texto } }
  }
  return null
}

const OWES = new RegExp(`^(?:eu )?(?:(?:ainda )?(?:tenho (?:que|de)|preciso(?: de)?|vou ter (?:que|de)|devo|nao posso (?:esquecer|deixar) de) (?=\\p{L}+[aei]r(?!\\p{L}))|(?<event>(?:tenho|vou ter)(?: (?:uma?|o|a|meu|minha))? )(?=${EVENT_NAMES}(?!\\p{L})))`, 'u')
const NOTED = /^anot(?:a|e)(?: ai)?(?: (?:pra|para) mim)?[,:]?(?: que)? /
/** "Tenho que ligar pro banco amanhã às 10": não pediu nada, mas é a hora de oferecer. */
function offer(said: Piece, s: Situation): Step | null {
  const p = without(said, NOTED)
  if (!s.quick || s.only || /[?]/.test(p.text) || words(p.plain) > 16) return null
  const r = readWhen(p.text, s.now, { kind: 'lembrete' })
  if (r.missing || r.after !== null || r.whens.length !== 1 || r.whens[0]?.repeat) return null
  const rest = fold(r.rest)
  const m = OWES.exec(rest)
  if (!m || /[,;.]|(?<!\p{L})(?:mas|porque|pois|entao|como|por isso|sera|qual|quanto)(?!\p{L})/u.test(rest)) return null
  const texto = tidy(r.rest.slice(m[0].length))
  // Para um compromisso, o aviso na hora chega tarde.
  const quando = m.groups?.event && r.clock ? `${r.used} 1 hora antes` : r.used
  return texto && !readWhen(quando, s.now, { kind: 'lembrete' }).missing ? { tool: 'criar_lembrete', args: { texto, tipo: 'lembrete', quando, oferecer: true } } : null
}

/** Os pedidos sobre lembretes, se a frase for um deles. Junto pode vir outro: "abre o Spotify e me acorda às 7". */
export function reminderSteps(said: string, s: Situation): Step[] | null {
  if (!said.trim() || said.length > 600) return null
  const flat = said.normalize('NFC').trim()
  const direct = without(piece(flat), POLITE_END)
  const { pending } = s

  if (pending?.ask === 'quando') {
    if (GIVE_UP.test(direct.plain)) return [{ tool: 'lembretes', args: { fazer: 'desistir' } }]
    const quando = (pending.suggest && AGREE.test(direct.plain) && pending.suggest) || answered(direct, pending, s)
    if (quando && pending.change) return [{ tool: 'lembretes', args: { fazer: pending.change.act, ids: [pending.change.id], quando } }]
    if (quando) return [{ tool: 'criar_lembrete', args: { texto: pending.text, tipo: pending.kind, quando } }]
    // "Cria um lembrete", e a resposta traz o assunto, com ou sem a hora.
    if (!pending.text && !pending.change && pending.kind === 'lembrete' && isSubject(direct, s)) {
      const r = readWhen(direct.text, s.now, { kind: 'lembrete' })
      const texto = topic(r.rest)
      if (texto) return [{ tool: 'criar_lembrete', args: { texto, tipo: 'lembrete', quando: [pending.used, r.used].filter(Boolean).join(' ') } }]
    }
  }
  if (pending?.ask === 'qual') {
    if (GIVE_UP.test(direct.plain)) return [{ tool: 'lembretes', args: { fazer: 'desistir' } }]
    const all = /^(?:tod[oa]s|os dois|as duas|tudo|os \w+)$/.test(direct.plain)
    if (words(direct.plain) <= 8 && !flat.endsWith('?')) return [{ tool: 'lembretes', args: { fazer: pending.act, quando: pending.when, ids: pending.ids, ...(all ? { todos: true } : { qual: direct.text }), escolhendo: true } }]
  }

  const p = clean(said, s)
  if (!p) return null
  const after = s.made.length ? afterMaking(p, s) : null
  if (after) return [after]
  if (s.justShown && new RegExp(`^${REMOVE} (?:tudo(?: isso)?|tod[oa]s(?: el[ea]s)?|el[ea]s(?: tod[oa]s)?|os dois|as duas)$`).test(p.plain)) return [{ tool: 'lembretes', args: { fazer: 'cancelar', todos: true, mostrados: true } }]
  const parts = several(p, s)
  if (parts) return parts
  const manages = managed(p, s)
  if (manages) return [{ tool: 'lembretes', args: { ...manages } }]
  const order = asked(p, s)
  if (order) return [toStep(order)]
  const offered = offer(direct, s)
  return offered && [offered]
}

/** Quer saber o que é, e não mexer em nada. */
const MEANING = /(?<!\p{L})(?:o que (?:e|sao|significa|quer dizer)|(?:pra|para) que serve|como funciona)(?!\p{L})/u
const DOUBT = /^(?:(?:e|mas|me (?:diz|fala|explica|conta))[\s,]+)*(?:o que|que|qual|quais|como|por ?que|pra que|para que|quem|quant[oa]s?|onde|quando)(?!\p{L})/u
/** O que o modelo entendeu e pôs na ficha (prompts.ts). Nulo: não é um pedido sobre lembretes. */
export function fromForm(form: string, said: string): Step | null {
  let raw: unknown
  try {
    raw = JSON.parse(form)
  } catch {
    return null
  }
  const field = (name: string) => {
    const value = (raw as Record<string, unknown> | null)?.[name]
    return typeof value === 'string' ? value.trim() : ''
  }
  const [act, quando] = [field('fazer'), field('quando')]
  const texto = field('texto').replace(/^(?:(?:os?|as?|meus?|aquel[ea]s?|ess[ea]s?) )*(?:lembrete|alarme|aviso|timer)s?(?: d[aeo]s?)?(?: |$)/i, '')
  const tipo = REMINDER_KINDS.find((k) => k === field('tipo')) ?? 'lembrete'
  if (act === 'criar') {
    // "O que é um timer?" é uma dúvida, e ele mandou marcar um.
    if (DOUBT.test(fold(said).trim()) || (!texto && !quando)) return null
    // Um alarme quase nunca tem assunto, e ele inventava um: "deixar de dormir".
    return { tool: 'criar_lembrete', args: { texto: tipo === 'lembrete' || fold(said).includes(fold(texto)) ? texto : '', quando, tipo } }
  }
  if (!(ACTS as readonly string[]).includes(act)) return null
  const qual = texto || (act === 'listar' ? quando : '')
  return { tool: 'lembretes', args: { fazer: act, ...(qual ? { qual } : {}), ...(quando && (act === 'adiar' || act === 'mudar') ? { quando } : {}) } }
}

/** A frase é sobre lembretes, ainda que a regra não entenda o quê? Então um modelo pequeno preenche a ficha. */
export function asksForReminder(text: string): boolean {
  if (MEANING.test(fold(text))) return false
  return /(?<!\p{L})(?:lembretes?|alarmes?|despertador|timers?|temporizador|cronometro|me (?:lembr|avis|acord|despert|cham|cutuc)(?:a|e|ar)|ser (?:lembrad|avisad|acordad)[oa]|(?:me )?deix(?:a|e) (?:eu )?(?:esquecer|perder)|(?:nao|sem) (?:\p{L}+ )?(?:me )?esquecer)(?!\p{L})/u.test(fold(text))
}
