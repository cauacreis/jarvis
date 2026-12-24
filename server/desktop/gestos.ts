// O que cada gesto quer dizer agora. O programa perto do relógio vê a mão e diz o nome do gesto; aqui
// se decide se a câmera deve estar aberta e o que esse gesto faz neste momento. Quase todos mudam de
// sentido com a situação: o joinha é um sim quando ele pergunta e "feito" quando um lembrete aparece.

import { FREE_GESTURES, GESTURES, type CallState, type ConfirmRequest, type GestureName, type GestureSettings } from '../../shared/types'
import { GESTURE_NAMES } from '../../shared/gestos'
import type { Notice, NoticeAnswer } from '../lembretes/aviso'
import type { Step } from './ordens'

/** O que fazer quando o gesto se completa. */
export type Act =
  | { do: 'chamar' | 'calar' | 'fechar' | 'experimentar' }
  | { do: 'responder'; id: string; yes: boolean }
  | { do: 'lembrete'; id: string; what: NoticeAnswer }
  /** Como se a pessoa tivesse falado isto na conversa. */
  | { do: 'dizer'; text: string }
  | { do: 'agir'; step: Step }
  /** A frase que a pessoa escolheu para o gesto. */
  | { do: 'pedir'; text: string }

/** O que vai para o programa. */
export interface Sign {
  gesto: GestureName
  /** O que ele faz. Se mudar com a mão já no ar, a pessoa precisa refazer o gesto. */
  vale: string
  /** O que vai acontecer, para mostrar na tela. */
  texto: string
  /** Quanto tempo segurar, em ms. */
  segura: number
  /** Só com uma música tocando. */
  musica?: true
  /** O texto quando ela está em pausa. Sem ele, em pausa o gesto não vale. */
  pausada?: string
  /** Continuando a segurar, faz de novo. */
  repete?: true
}
export type Meaning = Omit<Sign, 'vale'> & { act: Act }

export interface Scene {
  gestures: GestureSettings
  assistantName: string
  /** As ações no computador estão ligadas. */
  hands: boolean
  locked: boolean
  /** A pessoa está experimentando os gestos em Ajustes: nenhum faz nada. */
  trying: boolean
  /** Ele está olhando o que a pessoa mostra: a mão dela é o assunto, e não uma ordem. */
  staring: boolean
  questions: ConfirmRequest[]
  notice: Notice | null
  talk: {
    state: CallState
    /** A última fala dele foi uma pergunta. */
    asked: boolean
    /** É a ligação da janela, que só se encerra lá. */
    inWindow: boolean
  } | null
}

const HOLD = { parar: 500, normal: 800, livre: 1000, semVolta: 1500 }
const VOLUME_STEP = 10

/** A câmera só fica aberta quando algum gesto pode valer. */
export const cameraWanted = (s: Scene): boolean => {
  if (!s.gestures.on || s.locked) return false
  return s.trying || s.gestures.when === 'sempre' || s.questions.length > 0 || s.notice !== null || s.talk !== null
}

export function meanings(s: Scene): Meaning[] {
  if (!cameraWanted(s) || s.staring) return []
  if (s.trying) return GESTURES.map((gesto) => ({ gesto, texto: GESTURE_NAMES[gesto], segura: HOLD.normal, act: { do: 'experimentar' } }))
  const { questions, notice, talk } = s
  if (questions.length) return answers(questions)
  if (notice?.toca) return stopRinging(notice)
  if (talk && (talk.state === 'falando' || talk.state === 'pensando')) {
    const texto = talk.state === 'falando' ? 'Parar de falar' : 'Parar'
    return [
      { gesto: 'mao', texto, segura: HOLD.parar, act: { do: 'calar' } },
      { gesto: 'silencio', texto, segura: HOLD.parar, act: { do: 'calar' } },
    ]
  }
  const closing: Meaning[] =
    talk?.state === 'ouvindo' && !talk.inWindow
      ? (['mao', 'acenar'] as const).map((gesto) => ({ gesto, texto: 'Encerrar', segura: HOLD.normal, act: { do: 'fechar' } }))
      : []
  if (talk?.state === 'ouvindo' && talk.asked) {
    return [
      { gesto: 'joinha', texto: 'Sim', segura: HOLD.normal, act: { do: 'dizer', text: 'Sim.' } },
      { gesto: 'negativo', texto: 'Não', segura: HOLD.normal, act: { do: 'dizer', text: 'Não.' } },
      ...closing,
    ]
  }
  if (notice) return [...replies(notice), ...closing]
  return talk ? closing : atRest(s)
}

/** Com duas perguntas na tela, um joinha não diz para qual delas é. */
function answers(questions: ConfirmRequest[]): Meaning[] {
  const [question, another] = questions
  if (!question || another) return []
  const no: Meaning[] = (['negativo', 'mao'] as const).map((gesto) => ({ gesto, texto: 'Não fazer', segura: HOLD.normal, act: { do: 'responder', id: question.id, yes: false } }))
  if (question.click) return no
  return [{ gesto: 'joinha', texto: question.yes, segura: question.danger ? HOLD.semVolta : HOLD.normal, act: { do: 'responder', id: question.id, yes: true } }, ...no]
}

function stopRinging(notice: Notice): Meaning[] {
  const stop: Meaning[] = (['mao', 'joinha', 'silencio'] as const).map((gesto) => ({ gesto, texto: notice.feito, segura: HOLD.parar, act: { do: 'lembrete', id: notice.id, what: 'feito' } }))
  return [...stop, { gesto: 'negativo', texto: notice.adiar, segura: HOLD.normal, act: { do: 'lembrete', id: notice.id, what: 'adiar' } }]
}

function replies(notice: Notice): Meaning[] {
  return [
    { gesto: 'joinha', texto: notice.feito, segura: HOLD.normal, act: { do: 'lembrete', id: notice.id, what: 'feito' } },
    { gesto: 'negativo', texto: notice.adiar, segura: HOLD.normal, act: { do: 'lembrete', id: notice.id, what: 'adiar' } },
  ]
}

/** Ninguém está falando com ele: os gestos chamam, mexem na música e fazem o que a pessoa combinou. */
function atRest({ gestures, assistantName, hands }: Scene): Meaning[] {
  if (gestures.when !== 'sempre') return []
  const call: Meaning[] = (['acenar', 'ligar'] as const).map((gesto) => ({ gesto, texto: `Chamar o ${assistantName}`, segura: HOLD.normal, act: { do: 'chamar' } }))
  if (!hands) return call
  const volume = (by: number): Act => ({ do: 'agir', step: { tool: 'volume', args: { mudar: by } } })
  return [
    ...call,
    { gesto: 'mao', texto: 'Pausar a música', pausada: 'Continuar a música', segura: HOLD.normal, musica: true, act: { do: 'agir', step: { tool: 'musica', args: { fazer: 'tocar-pausar' } } } },
    { gesto: 'joinha', texto: 'Aumentar o volume', segura: HOLD.normal, musica: true, repete: true, act: volume(VOLUME_STEP) },
    { gesto: 'negativo', texto: 'Abaixar o volume', segura: HOLD.normal, musica: true, repete: true, act: volume(-VOLUME_STEP) },
    ...FREE_GESTURES.flatMap((gesto): Meaning[] => {
      const text = gestures.orders[gesto]
      return text ? [{ gesto, texto: text.charAt(0).toUpperCase() + text.slice(1), segura: HOLD.livre, act: { do: 'pedir', text } }] : []
    }),
  ]
}

const keyOf = (act: Act) => JSON.stringify(act)

export const toSigns = (all: Meaning[]): Sign[] => all.map(({ act, ...sign }) => ({ ...sign, vale: keyOf(act) }))

/** O que o gesto faz, se ainda valer o mesmo de quando a pessoa o começou. */
export const actOf = (all: Meaning[], gesture: string, key: string): Act | null => all.find((m) => m.gesto === gesture && keyOf(m.act) === key)?.act ?? null
