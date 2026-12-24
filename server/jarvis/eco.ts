import type { Message } from '../../shared/types'
import { isSmall, type ModelDetails } from '../llm/modelo'
import { normalize } from './dossier'

// A resposta não devolve o que a pessoa acabou de dizer. Pedir "não repita" não adianta: modelo
// pequeno lê o pedido em voz alta. Então a abertura que só devolve é cortada antes de aparecer,
// e também do que o modelo relê, para não virar exemplo. São dois níveis:
// - em qualquer modelo, sai a cópia da fala e a frase sobre a pessoa em que nada é novo;
// - em modelo pequeno, sai também a abertura que só descreve a pessoa ou a ideia ("Você está
//   pensando em mudar sua rotina"): nele é vício. Num modelo maior, a mesma forma costuma
//   trazer a crítica que importa ("Você está apostando tudo nesse cliente").

/** Quantas falas da pessoa contam: recontar a penúltima também é repetir. */
const SAID_BACK = 4
const MAX_CUTS = 3
/** Frase maior que isto não vale a espera. */
const MAX_HELD_WORDS = 30
const COPIED_WORDS = 4

export interface EchoRules {
  /** As últimas falas da pessoa; vazio quando ela pediu para ouvir de volta. */
  said: string[]
  /** Corta também a abertura que só descreve a pessoa ou a ideia. */
  strict: boolean
}

/** Quando repetir é natural: "abre o Spotify", "abri o Spotify". */
export const NO_ECHO: EchoRules = { said: [], strict: false }

/** O que se diz antes de começar a responder. */
const FILLERS = 'entendi certo ok okay beleza legal bom entao ah hum claro sim perfeito otimo interessante'

/** Palavras que não dizem de que se fala, ou que servem para qualquer conversa ("criar", "ideia"). */
const EMPTY = new Set(
  (
    `${FILLERS} ` +
    'para por com sem que uma uns umas dos das nos nas pelo pela mais mas como isso esse essa este esta seu sua seus suas meu minha ' +
    'ele ela eles elas ser ter tem ate nao sim sobre entre quando onde muito voce voces sao foi era seria tambem apenas somente bem boa ' +
    'aqui ali agora hoje todo toda tudo algo alguma algum coisa quer queria querendo deseja pretende gostaria estao estava ' +
    'pensa pensando pensou tentando tenta buscando busca procurando acha acredita sabe disse falou contou mencionou perguntou quis falando ' +
    'criar criando fazer fazendo abrir abrindo montar montando comecar comecando iniciar iniciando planejando considerando ' +
    'ideia projeto objetivo plano parece pode possui ainda porque experiencia acesso'
  ).split(' '),
)

/** As palavras de assunto, pelo começo: "publicar" e "publiquei" contam como a mesma. */
function subjects(text: string): string[] {
  return normalize(text)
    .split(' ')
    .filter((w) => (w.length > 2 && !EMPTY.has(w)) || /\d/.test(w))
    .map((w) => w.slice(0, 5))
}

/** O maior trecho de palavras seguidas que está nas duas falas. */
function longestRun(a: string[], b: string[]): number {
  let best = 0
  let row = Array.from({ length: b.length + 1 }, () => 0)
  for (const word of a) {
    const next = Array.from({ length: b.length + 1 }, () => 0)
    for (let j = 1; j <= b.length; j++) {
      if (word !== b[j - 1]) continue
      next[j] = (row[j - 1] as number) + 1
      best = Math.max(best, next[j] as number)
    }
    row = next
  }
  return best
}

/** Frase sobre a pessoa ou a ideia dela. Conselho ("Você precisa...") não conta. */
const DESCRIBES = new RegExp(
  `^(?:(?:${FILLERS.split(' ').join('|')}) )*(?:` +
    '(?:voce|vc|(?:o |a )?(?:seu|sua|seus|suas)) (?!precis|pode |poderia|deve|teria que|tem que|vai precisar|vai ter que)|' +
    '(?:a|o) (?:ideia|objetivo|plano|projeto|proposta) (?:e|de|seria) )',
)
/** Com ressalva ou motivo, a frase já traz algo dele. */
const ARGUES = /\b(?:mas|porem|so|apenas|somente|sem|embora|enquanto|porque|pois|nao|nem|nenhum\w*|(?<!\ba )falta\w*)\b/
/** Julgamento vale ouvir, mesmo curto. */
const JUDGES =
  /\b(?:supo(?:e|ndo)|assumindo|apost(?:a|ando)|contando com|depende(?:ndo)?|ignor(?:a|ando)|esquec(?:eu|endo)|confund(?:e|indo)|(?:sub|super)estim(?:a|ando)|arrisc\w*|risco|furo|frac[oa]|errad[oa]|demais|um problema|car[oa]|dificil|inviavel|cedo|tarde)\b/

const onlyDescribes = (sentence: string) => {
  const plain = normalize(sentence)
  return !ARGUES.test(plain) && !JUDGES.test(plain) && !/[:;—]|, e\s/.test(sentence)
}

const wordsOf = (text: string) => normalize(text).split(' ').filter(Boolean)

/** Quantas palavras de assunto da frase a pessoa ainda não usou, e quantas ela já usou. */
function compare(sentence: string, said: string[]): { fresh: number; known: number } {
  const hers = new Set(said.flatMap(subjects))
  const all = subjects(sentence)
  const known = all.filter((w) => hers.has(w)).length
  return { fresh: all.length - known, known }
}

/** A frase só devolve o que a pessoa disse? */
function echoes(sentence: string, { said, strict }: EchoRules): boolean {
  const words = wordsOf(sentence)
  if (said.some((s) => {
    const run = longestRun(words, wordsOf(s))
    return run >= COPIED_WORDS && run >= words.length * 0.6
  })) return true
  if (!DESCRIBES.test(`${words.join(' ')} `)) return false
  const { fresh, known } = compare(sentence, said)
  // "Você está pensando em uma padaria?" devolve; "Loja ou internet?" pede uma escolha.
  if (sentence.includes('?')) return strict && !fresh && known > 0 && !words.includes('ou')
  return (strict && onlyDescribes(sentence)) || (!fresh && known >= 2)
}

/** A frase ainda pela metade pode acabar sendo repetição? */
function mayEcho(start: string, { said, strict }: EchoRules): boolean {
  const words = wordsOf(start)
  if (words.length < 3) return true
  if (words.length > MAX_HELD_WORDS) return false
  // A última palavra pode estar pela metade.
  const whole = words.slice(0, -1)
  if (said.some((s) => {
    const theirs = wordsOf(s)
    return longestRun(whole, theirs) >= COPIED_WORDS || ` ${theirs.join(' ')} `.includes(` ${whole.slice(-2).join(' ')} `)
  })) return true
  if (!DESCRIBES.test(`${words.join(' ')} `)) return false
  return (strict && onlyDescribes(start)) || !compare(whole.join(' '), said).fresh
}

const SENTENCE_END = /[.!?…]+["'”»)*_]*\s+|\n+/

/** Filtra uma resposta que chega aos pedaços: segura só a abertura, e só enquanto ela pode ser repetição. */
export class EchoGuard {
  private held = ''
  /** Um "Entendi." que espera a frase seguinte: sozinho, não é resposta. */
  private filler = ''
  private opening = true
  private cuts = 0
  /** O que foi cortado, para quando não sobrar mais nada. */
  dropped = ''

  constructor(private readonly rules: EchoRules) {
    if (!rules.said.length) this.opening = false
  }

  push(text: string): string {
    if (!this.opening) return text
    this.held += text
    let out = ''
    while (this.opening) {
      const end = SENTENCE_END.exec(this.held)
      if (!end) {
        if (!mayEcho(this.held, this.rules)) out += this.release()
        break
      }
      const cut = end.index + end[0].length
      const sentence = this.held.slice(0, cut)
      this.held = this.held.slice(cut)
      out += this.judge(sentence)
    }
    return out
  }

  flush(): string {
    if (!this.opening) return ''
    const last = this.held
    this.held = ''
    const out = last ? this.judge(last) : ''
    if (!this.filler) return out
    // Sobrou só o "Entendi.": sem corte, ele era a resposta; com corte, não sobrou nada.
    if (!this.dropped) return this.release()
    this.dropped = this.filler + this.dropped
    return ''
  }

  private judge(sentence: string): string {
    if (!sentence.trim()) return ''
    if (this.cuts < MAX_CUTS && echoes(sentence, this.rules)) {
      this.cuts++
      this.dropped += sentence
      return ''
    }
    // "Entendi." não encerra a abertura: a repetição costuma vir logo depois.
    if (!subjects(sentence).length && wordsOf(sentence).length <= 3) {
      this.filler += sentence
      return ''
    }
    this.held = sentence + this.held
    return this.release()
  }

  private release(): string {
    this.opening = false
    const rest = this.filler + this.held
    this.filler = this.held = ''
    return rest
  }
}

/** A pessoa quer ouvir de volta: um resumo, ou algo que ela mesma contou. */
const ASKS_BACK = new RegExp(
  [
    '\\bresum(?!ind)\\w*',
    '\\brecapitul\\w*',
    '^(?:por favor |entao |ta |ok )*(?:repete|repita)\\b',
    '\\b(?:pode|podia|poderia|consegue) repetir\\b',
    '\\bonde (?:a gente )?(?:estamos|esta|parou|paramos)\\b',
    '\\bo que (?:voce|vc) (?:entendeu|sabe|anotou|lembra)\\b',
    '\\blembra\\b',
    '\\beu (?:te |ja |tinha )*(?:disse|falei|contei|comentei)\\b',
    '^(?:e )?(?:quant[oa]s?|qual|quais|quando|onde|quem|o que) (?:(?:e|era|sao|eram|foi|mesmo) )*(?:(?:o|a|os|as) )?(?:eu|meus?|minhas?)\\b',
  ].join('|'),
)
/** "Por que você fica repetindo o que eu falei?" não é pedido para ouvir de novo. */
const COMPLAINS = /\brepetindo\b|\b(?:de|nao|sem|so) repet\w+/
/** "Você acha que eu consigo?": aí "Você consegue" é a resposta. */
const ABOUT_SELF = /\b(?:eu|me|mim|meus?|minhas?)\b/

/**
 * O que conta como repetição na próxima resposta. Com `recounting`, só a cópia da última fala:
 * há conversa em que recontar o que a pessoa disse é o trabalho dele.
 */
export function echoRules(
  messages: Pick<Message, 'role' | 'content' | 'action'>[],
  model: Pick<ModelDetails, 'billions'>,
  recounting = false,
): EchoRules {
  const theirs = messages.filter((m) => m.role === 'user')
  const last = theirs.at(-1)
  const asked = normalize(last?.content ?? '')
  if (!last || last.action === 'onde' || (ASKS_BACK.test(asked) && !COMPLAINS.test(asked))) return NO_ECHO
  return {
    said: theirs.slice(recounting ? -1 : -SAID_BACK).filter((m) => !m.action).map((m) => m.content),
    strict:
      !recounting &&
      isSmall(model) &&
      (COMPLAINS.test(asked) || !(last.content.includes('?') && ABOUT_SELF.test(asked))),
  }
}

/** O modelo pequeno põe emoji mesmo com o pedido de não pôr. ©, ™ e ✓ são texto e ficam. */
/** "Já adicionei na sua agenda", "a luz já está acesa". Sem acentos, como sai de normalize. */
const DID = new RegExp(
  [
    '^(?:(?:ja|pronto|claro|certo|ok|sim|entendido|ta) )*feito$',
    '\\b(?:adicionei|agendei|marquei|desmarquei|enviei|mandei|liguei|desliguei|acendi|apaguei|fechei|abri|comprei|encomendei|paguei|transferi|programei|configurei|ativei|desativei|salvei|anotei|gravei|reservei|acordei|reiniciei|instalei|baixei|renomeei|deletei|cancelei|pesquisei|executei|coloquei n[oa]|criei (?:um |o )?(?:lembrete|alarme|evento|compromisso|timer))\\b',
    // "Reguei as plantas": no começo da frase, um "eu fiz" fora dos que cabem numa conversa.
    '^(?:(?:ja|pronto|claro|certo|ok|sim|entendido|eu) )*(?!(?:sei|lei|rei|hei|gostei|achei|pensei|adorei|amei|imaginei|notei|calculei|encontrei|fiquei|usei|considerei|comecei|errei|falei|expliquei|citei|mencionei|listei|separei|preparei|criei|direi|serei|esperei)\\b)[a-z]{2,}ei\\b',
    '^(?!.*\\b(?:se|quando|caso)\\b).*\\bja (?:esta|estao|foi|foram) (?:aces|apagad|ligad|desligad|fechad|abert|agendad|marcad|confirmad|programad|salv|anotad|enviad|adicionad|ativad|configurad)',
    '\\b(?:foi|foram) (?:agendad|enviad|programad|ativad|salv|adicionad|configurad|desligad|ligad|fechad)\\w* com sucesso',
  ].join('|'),
)
const OPENS = '^(?:(?:ja|pronto|prontinho|claro|certo|ok|sim|entendido|ta|tudo|bem|bom|beleza|perfeito|combinado|otimo|pode deixar|eu|agora|entao|feito) )*'
const MOMENT = '(?:\\d+h?\\d*|hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|tod[oa]s?|daqui|dia|meio dia|meia noite)'
/**
 * "Anotado para amanhã às 9h", "te lembro às 10". Só a ferramenta marca um lembrete, e a frase dela
 * já vem pronta: o modelo pequeno imita essa frase sem ter marcado nada, e a pessoa confia.
 */
const REMINDS = new RegExp(
  [
    `${OPENS}(?:anotad|desmarcad|cancelad|adiad)[oa]s?\\b`,
    `${OPENS}(?:marcad|agendad|programad|registrad)[oa]s?(?: (?:para|pra|com sucesso|aqui|na sua|no seu|${MOMENT})\\b|$)`,
    `${OPENS}(?:(?:o|a|os|seu|sua|um|uma|novo) )*(?:lembrete|alarme|despertador|timer|temporizador|cronometro)s? (?:(?:foi|esta|ja|ficou) )*(?:(?:criad|marcad|anotad|agendad|definid|configurad|salv|adicionad|ativad|programad|ajustad|cancelad|apagad|removid|pront|iniciad|ligad)[oa]s?|(?:(?:para|pra|as|das|de|por) )+${MOMENT})\\b`,
    '\\bte (?:aviso|lembro|acordo|chamo|avisarei|lembrarei|acordarei|chamarei)\\b(?! (?:d[eoa] )?que\\b)',
    '\\b(?:vou|irei) (?:te )?(?:lembrar|avisar|acordar|despertar)\\b(?! (?:voce )?(?:d[eoa] )?que\\b)',
  ].join('|'),
)
const ABOUT_REMINDERS = /\b(?:lembrete|alarme|timer|despertador|temporizador|cronometro)s?\b|\b(?:anotei|marquei|agendei|programei)\b/
const AT_MOMENT = new RegExp(`\\b${MOMENT}\\b`)
const PROMISE = /\bte (?:aviso|lembro|acordo|avisarei|lembrarei|acordarei)\b(?! (?:d[eoa] )?que\b)|\b(?:vou|irei) te (?:lembrar|avisar|acordar)\b(?! (?:d[eoa] )?que\b)|\b(?:criei|marquei|agendei|programei|defini) (?:um |o |seu |esse )?(?:lembrete|alarme|timer)\b/
/** Numa conversa sobre a ideia: ele prometeu lembrar numa hora certa? */
export const promisesReminder = (reply: string) =>
  (reply.match(/[^.!?\n]+[.!?\n]*/g) ?? []).some((sentence) => {
    const plain = wordsOf(sentence).join(' ')
    return !sentence.trimEnd().endsWith('?') && PROMISE.test(plain) && AT_MOMENT.test(plain)
  })
/** "Vou te lembrar", "estou pesquisando": sem ferramentas, também não acontece. */
const WILL = /\b(?:vou|irei) (?:te |lhe |tentar )?(?:lembr|avis|acord|envi|mand|lig|deslig|acend|apag|fech|abr|compr|pag|agend|marc|adicion|anot|salv|pesquis|procur|busc|verific|chec|reserv|configur|program)\w*|\bte (?:aviso|lembro|acordo|mando|envio)\b(?! (?:d[eoa] )?que\b)|\bestou (?:pesquisando|procurando|verificando|enviando|abrindo|ligando)\b/

/**
 * Um modelo pequeno diz que fez o que não tem como fazer. Sem uma ação feita, a frase é falsa:
 * ela não aparece, nem o que vier depois.
 */
export class ClaimGuard {
  private held = ''
  /** "Claro!" espera a frase seguinte: sozinho, parece que ele fez. */
  private opener = ''
  caught = false
  /** A frase falsa era sobre um lembrete: com a ferramenta, talvez ele marque de verdade. */
  reminder = false

  /** Com ferramentas à mão, "vou abrir" pode ser verdade: a ação vem depois da frase. */
  constructor(private readonly canAct: boolean) {}

  push(text: string, done: boolean): string {
    this.held += text
    let out = ''
    while (this.held && !this.caught) {
      const end = SENTENCE_END.exec(this.held)
      if (!end && !done) break
      const cut = end ? end.index + end[0].length : this.held.length
      const sentence = this.held.slice(0, cut)
      this.held = this.held.slice(cut)
      const plain = wordsOf(sentence).join(' ')
      const reminds = REMINDS.test(plain) && !sentence.trimEnd().endsWith('?')
      if (reminds || DID.test(plain) || (!this.canAct && WILL.test(plain))) {
        this.caught = true
        this.reminder = reminds || ABOUT_REMINDERS.test(plain)
      }
      else if (plain.split(' ').length < 4) this.opener += sentence
      else {
        out += this.opener + sentence
        this.opener = ''
      }
    }
    if (!done || this.caught) return out
    out += this.opener
    this.opener = ''
    return out
  }
}

const EMOJI = /[ \t]?(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\u{FE0F})\p{Emoji_Modifier}*|\u{FE0F}|\u{200D}|\u{20E3}/gu
export const withoutEmojis = (text: string) => text.replace(EMOJI, '')
/** Quem fala de emojis, ou usa um, pode querer um de volta. */
export const likesEmojis = (said: string) => /emoji/i.test(said) || withoutEmojis(said) !== said

/** Uma resposta já salva, sem a abertura que só devolve. */
export function withoutEcho(reply: string, rules: EchoRules): string {
  const guard = new EchoGuard(rules)
  const rest = guard.push(reply) + guard.flush()
  return rest.trim() ? rest : reply
}
