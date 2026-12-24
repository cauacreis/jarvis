// O ritmo da conversa: responder na hora quando dá, e avisar quando vai pensar. A escolha
// é feita pela pergunta, sem gastar o modelo com isso: custaria o tempo que se quer poupar.

import { isOutside, type Depth, type DepthChoice, type Message, type QuickAction, type Settings } from '../../shared/types'

/** Pedidos de análise, já sem acento. Conversa solta não cai aqui. */
const ASKS = new RegExp(
  [
    '\\b(analis|avali|compar|planej|estrateg|detalh|aprofund|calcul|expli[cq]|organiz|estrutur|justific|simul|dimension)\\w*',
    '\\b(passo a passo|pros e contras|(um|o|meu) plano|caminhos|alternativas|opcoes|cenarios?|riscos?|vale a pena|faz sentido)\\b',
    '\\bo que (voce|vc|tu) (acha|faria|sugere|recomenda|pensa|mudaria)\\b',
    '\\bqual (e |seria |deveria ser )?(o |a )?(melhor|maior|pior)\\b',
    '\\bcomo (eu |a gente )?(faco|faria|fazer|posso|comeco|comecar|devo|resolver|resolvo|conseguir|consigo)\\b',
    '\\bpor onde (eu |a gente )?comec\\w*',
    '\\bme ajud\\w+ a\\b',
    '\\bquanto (custa|custaria|preciso|daria|sairia|tempo)\\b',
    '\\b(monta|cria|escreve|resume|lista|desenha)\\w* (um|uma|o|a|os|as|pra|para|tudo)\\b',
    '\\bpor ?que\\b.*\\b(nao|deu|da|acontece|funciona|devo|deveria)\\b',
  ].join('|'),
)
const LONG_MESSAGE_WORDS = 45

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/** A pergunta pede uma resposta elaborada, e não só conversa? */
export function needsThought(text: string, action: QuickAction | null = null): boolean {
  if (action) return action !== 'onde'
  const words = fold(text).split(/\s+/).filter(Boolean)
  if (words.length < 4) return false
  if (words.length >= LONG_MESSAGE_WORDS) return true
  if ((text.match(/\?/g) ?? []).length >= 2 && words.length >= 12) return true
  return ASKS.test(words.join(' '))
}

/** O tamanho de resposta que a fala pede. Depende só do que fica salvo na mensagem. */
export function paceReminder(m: Pick<Message, 'content' | 'action' | 'via' | 'depth' | 'audio'>): string {
  const pace = paceOf(m)
  return m.audio ? `${pace} ${AUDIO_NOTE}`.trim() : pace
}

const AUDIO_NOTE = '[Esta fala veio de um áudio transcrito e pode ter palavra trocada: se algo não fizer sentido, pergunte só sobre essa parte.]'

/** Diz por onde começar. "Não repita o que eu disse" não funciona: o modelo pequeno lê em voz alta. */
const START_WITH = 'Comece direto pela sua opinião ou pela sua pergunta'

function paceOf(m: Pick<Message, 'content' | 'action' | 'via' | 'depth'>): string {
  const elaborate = m.depth === 'profundo' || needsThought(m.content, m.action)
  if (m.via === 'voz') {
    return elaborate
      ? '[Ligação: pense no que foi dito e responda em até oito frases curtas, sem listas nem títulos.]'
      : `[Ligação: responda em até três frases curtas, sem listas nem títulos. ${START_WITH}.]`
  }
  return elaborate || m.action ? '' : `[Conversa: responda em até quatro frases curtas, sem listas nem títulos. ${START_WITH} e termine com uma pergunta só.]`
}

/** Um raciocínio típico, em palavras: serve para estimar a espera. */
const THINKING_WORDS = 500
const TEXT_LIMIT_SECONDS = 30
const VOICE_LIMIT_SECONDS = 12

/** Palavras por segundo do modelo em uso, medidas neste computador. */
export function measuredPace(settings: Settings): number | null {
  const result = settings.speed?.results.find((r) => r.ok && r.model === settings.model)
  return result?.wordsPerSecond || null
}

/** Neste computador, pensar antes de responder cabe na paciência de uma conversa? */
export function canThink(settings: Settings, voice: boolean): boolean {
  if (isOutside(settings.model)) return true
  const pace = measuredPace(settings)
  // Sem medição, o que conta é o modelo caber inteiro na placa de vídeo.
  if (!pace) return !voice && settings.tuned?.onGpu === 'total'
  return THINKING_WORDS / pace <= (voice ? VOICE_LIMIT_SECONDS : TEXT_LIMIT_SECONDS)
}

/** Computador em que reler a conversa demora: vale reler antes de a pessoa mandar a mensagem. */
export function isSlow(settings: Settings): boolean {
  if (isOutside(settings.model)) return false
  const pace = measuredPace(settings)
  return pace ? THINKING_WORDS / pace > TEXT_LIMIT_SECONDS : settings.tuned?.onGpu !== 'total'
}

/** Vale juntar falas antes de atualizar o dossiê: num computador lento, pelo tempo; numa IA de fora, pelo preço. */
export const gathersForDossier = (settings: Settings) => isSlow(settings) || isOutside(settings.model)

export function resolveDepth(choice: DepthChoice, elaborate: boolean, canThinkNow: boolean): Depth {
  if (choice !== 'auto') return choice
  return elaborate && canThinkNow ? 'profundo' : 'rapido'
}

// O que ele diz enquanto pensa. As listas rodam: a mesma frase duas vezes seguidas soa a gravação.

const TEXT_NOTICES = [
  'Essa pede calma. Vou pensar antes de responder.',
  'Deixa eu pensar nisso com cuidado.',
  'Vou juntar o que você já me contou e pensar nessa.',
  'Um instante: quero pesar os lados antes de responder.',
]
export const SPOKEN_THINKING = [
  'Deixa eu pensar nisso um instante.',
  'Essa pede calma. Me dá um segundo.',
  'Hum, vou pensar direito nessa.',
  'Peraí, deixa eu organizar as ideias.',
]
export const SPOKEN_SLOW = ['Hum, deixa eu ver.', 'Tá, um segundo.', 'Certo, peraí.']
/** Vai abrir a câmera: quem mostra algo precisa saber que é a hora de segurar firme. */
export const SPOKEN_LOOKING = ['Deixa eu olhar.', 'Peraí, deixa eu ver.', 'Tá, segura assim que eu vou olhar.']
export const SPOKEN_STILL = ['Ainda estou pensando, já te falo.', 'Só mais um pouquinho.', 'Estou quase lá.']

export class Rotation {
  private next = Math.floor(Math.random() * 100)
  constructor(private readonly phrases: string[]) {}
  take(): string {
    return this.phrases[this.next++ % this.phrases.length] as string
  }
}

const textNotices = new Rotation(TEXT_NOTICES)
export const textNotice = () => textNotices.take()
