// Decide se uma ação roda e se antes a pessoa precisa dizer sim. O que ela mesma pediu, com
// todas as letras, roda; o que um modelo quer fazer depois de ler um arquivo ou uma página
// pede licença, porque o texto lido pode trazer uma ordem escondida.

import { whenPhrase } from '../../shared/calendario'
import type { ActionRecord, Settings } from '../../shared/types'
import { isAbortError, type ToolSpec } from '../llm/modelo'
import { Files } from './arquivos'
import { isTool, newMemory, REMINDERS, RULE_ONLY, TOOLS, type Args, type Camera, type Memory, type Plan, type Tool, type ToolName } from './catalogo'
import { type About, fits, isMarked, isTiming } from '../lembretes/ferramentas'
import type { Reminders } from '../lembretes/lembretes'
import { AT_REST, reminderSteps } from '../lembretes/pedido'
import type { Confirmations } from './confirmacao'
import { aboutGestures, type GestureDesk } from './falar-de-gestos'
import { Refusal, type Hands } from './maos'
import { parseOrders, type OrderOptions, type Step } from './ordens'
import { Programs } from './programas'
import { wordsOf } from './texto'

export interface ActionsDeps {
  hands: Hands
  /** Veja FilesDeps. */
  closed: string[]
  fixed: string[]
  confirmations: Confirmations
  settings: () => Settings
  camera: Omit<Camera, 'on' | 'live'> & {
    /** A pessoa está com a câmera aberta na ligação, vendo o que ela mostra. */
    live(): boolean
  }
  gestures: Pick<GestureDesk, 'change' | 'still'> & {
    /** O programa que vê os gestos está aberto. */
    watched(): boolean
  }
  reminders: Reminders
  about: (sessionId: string) => About
  portable: () => boolean
  log: (message: string, error?: unknown) => void
}

/** Uma resposta em andamento, do ponto de vista do que ela pode fazer. */
export interface Turn {
  sessionId: string
  /** O pedido é da própria pessoa, entendido por regra. */
  ordered: boolean
  /** Entrou na conversa algum texto que a pessoa não escreveu: de arquivo, página ou janela. */
  tainted: boolean
  /** Quantas vezes esta resposta já mexeu em arquivos. */
  changes: number
  /** O que a pessoa disse por último, quando quem escolhe a ação é um modelo pequeno. */
  said?: string
}

export interface Outcome {
  record: ActionRecord | null
  /** Dito à pessoa. */
  say: string
  /** Lido pelo modelo. */
  result: string
  ok: boolean
  /** A frase já encerra o assunto. Uma procura ou uma leitura costuma ser só o começo. */
  closes: boolean
  /** A foto que ele tirou. */
  image?: string
}

/** Um pedido entendido por regra, com o primeiro passo já conferido. */
export interface Orders {
  steps: Step[]
  first: Plan | Refusal
}

/** Depois disto, mexer em mais arquivos na mesma resposta pede um sim. */
const MANY_CHANGES = 5
/** Um pedido feito por gesto que demora mais que isto deu errado. */
const QUIET_MS = 20_000
/** Conversas de que ele lembra a tela lida e os arquivos achados. */
const MEMORIES = 20
/** O que não mexe no computador, e por isso não depende da chave geral das ações. */
const APART = new Set(['hora', 'ainda_nao', 'cortesia', 'gestos', 'olhar_camera', ...REMINDERS])
const REFUSED = 'A pessoa não deixou. Não tente fazer isso de outro jeito: diga que não foi feito e pergunte o que ela prefere.'

/** A pessoa falou nisto? Pedir para fechar o Photoshop já fez um modelo pequeno fechar outra janela. */
function names(said: string, target: string): boolean {
  const spoken = wordsOf(said).filter((w) => w.length > 2)
  return wordsOf(target).some((w) => spoken.some((s) => s === w || (s.length > 3 && w.length > 3 && (s.startsWith(w) || w.startsWith(s)))))
}

export class Actions {
  private readonly files: Files
  private readonly programs: Programs
  private readonly memories = new Map<string, Memory>()

  constructor(private readonly d: ActionsDeps) {
    this.files = new Files(d)
    this.programs = new Programs(d.hands)
  }

  /** Dá para agir neste computador agora? */
  get on(): boolean {
    return this.d.hands.ready && this.d.settings().hands !== 'desligado'
  }

  /** Dá para abrir a câmera quando a pessoa pedir? */
  get canLook(): boolean {
    return this.d.camera.live() || (this.d.hands.ready && this.d.settings().camera)
  }

  /** A lista de programas leva uns 2 s: fica pronta antes de a pessoa pedir. */
  prepare() {
    if (this.on) this.programs.all().catch((error: unknown) => this.d.log('falha ao listar os programas', error))
  }

  /** As ferramentas para o modelo. Os pequenos se perdem com muitas, então recebem só as básicas, ou só as do assunto. */
  tools(which: 'todas' | 'basicas', sees: boolean): ToolSpec[] {
    return (Object.entries(TOOLS) as [ToolName, Tool][])
      .filter(([name]) => (name === 'olhar_camera' ? sees && this.canLook : this.on || REMINDERS.includes(name)))
      .filter(([name, tool]) => !RULE_ONLY.includes(name) && (which === 'todas' || tool.basic))
      .map(([name, { description, parameters }]) => ({ name, description, parameters }))
  }

  /**
   * O pedido, se der para entender e fazer sem modelo. Quando a regra entende mas não acha o
   * que foi pedido, um modelo capaz pode achar; sem ele, vale dizer o que houve.
   */
  async understand(text: string, sessionId: string, o: OrderOptions & { smart: () => Promise<boolean> }): Promise<Orders | null> {
    const gesture = this.gesture(text, sessionId, o)
    const steps = gesture ? [gesture] : (this.reminder(text, sessionId, o) ?? parseOrders(text, o))
    const first = steps?.[0]
    if (!steps || !first) return null
    if (!this.on && !APART.has(first.tool) && !o.quick) return null
    if (first.prefersModel && this.on && (await o.smart())) return null
    try {
      return { steps, first: await this.plan(first, sessionId, 0) }
    } catch (error) {
      if (!(error instanceof Refusal)) this.d.log('falha ao entender um pedido', error)
      // Dos gestos o modelo não sabe nada, nem o que é capaz de usar as ferramentas.
      if (!gesture && ((!o.quick && !first.sure) || (await o.smart()))) return null
      return { steps, first: error instanceof Refusal ? error : new Refusal('Não consegui fazer isso.') }
    }
  }

  /** Na tela inicial: a frase é um pedido, e não o começo de uma conversa? */
  isOrder(text: string): boolean {
    const o = { quick: false, assistantName: this.d.settings().assistantName }
    return aboutGestures(text, { ...o, on: this.d.settings().gestures.on }) !== null || this.isReminder(text, o) || (this.on && parseOrders(text, o) !== null)
  }

  /** "Que gesto é esse?", "quando eu fizer paz e amor, abre o Spotify". */
  private gesture(text: string, sessionId: string, o: OrderOptions): Step | null {
    const memory = this.memory(sessionId)
    const step = aboutGestures(text, { ...o, on: this.d.settings().gestures.on, last: memory.looked })
    // "E agora?" só vale logo depois da pergunta.
    const asked = step?.args.fazer
    memory.looked = asked === 'ver' || asked === 'contar' ? asked : null
    return step
  }

  /** A frase é sobre os gestos: quem olha a mão é a regra, e não uma foto. */
  speaksOfGestures(text: string, sessionId: string, quick: boolean): boolean {
    return this.gesture(text, sessionId, { quick, assistantName: this.d.settings().assistantName }) !== null
  }

  /** Fora de qualquer conversa, a frase é sobre lembretes? */
  private isReminder(text: string, o: OrderOptions): boolean {
    const { reminders } = this.d
    return reminderSteps(text, { ...o, ...AT_REST, now: reminders.now(), marked: (which, bySubject) => isMarked(which, reminders, bySubject), timing: isTiming(reminders) }) !== null
  }

  /**
   * Faz na hora, sem abrir conversa, o que a pessoa já tinha combinado com um gesto. Só o que dispensa
   * pergunta e resposta: para o resto devolve nulo, e o pedido segue como se ela tivesse falado.
   */
  async quietly(order: string | Step, sessionId: string): Promise<string | null> {
    let step = order
    if (typeof step === 'string') {
      const o = { quick: true, assistantName: this.d.settings().assistantName }
      const steps = this.isReminder(step, o) ? null : parseOrders(step, o)
      const [first, another] = steps ?? []
      if (!first || another || first.prefersModel) return null
      step = first
    }
    if (!this.on || !isTool(step.tool)) return null
    try {
      const plan = await this.plan(step, sessionId, 0)
      if (plan.risk !== 'leve' && plan.risk !== 'livre') return null
      return (await plan.run(AbortSignal.timeout(QUIET_MS))).say
    } catch (error) {
      if (!(error instanceof Refusal)) this.d.log(`falha no gesto que pede ${step.tool}`, error)
      return null
    }
  }

  /** Lembretes vêm antes das outras regras: "me lembra de comprar pão e leite às 6 e meia" não são três pedidos. */
  private reminder(text: string, sessionId: string, o: OrderOptions): Step[] | null {
    const { reminders } = this.d
    const memory = this.memory(sessionId)
    const { pending, made, shown } = memory.reminder
    // Valem só para a fala seguinte.
    memory.reminder.pending = null
    const situation = {
      ...o,
      now: reminders.now(),
      ringing: reminders.calling().map((r) => r.kind),
      made: made.flatMap((id) => {
        const r = reminders.get(id)
        return r ? [{ kind: r.kind, text: r.text, when: whenPhrase(r, reminders.now()) }] : []
      }),
      justShown: shown.length > 0,
      marked: o.quick ? (which: string, bySubject?: boolean) => isMarked(which, reminders, bySubject) : null,
      timing: o.quick && isTiming(reminders),
    }
    const steps = reminderSteps(text, { ...situation, pending })
    const alone = () => reminderSteps(text, { ...situation, pending: null })
    // "Qual deles?", e a pessoa pediu outra coisa.
    const choice = steps?.[0]?.args
    const mine = choice?.escolhendo && !fits(choice as Args, reminders) && (parseOrders(text, o) || alone()) ? alone() : steps
    if (!mine) Object.assign(memory.reminder, { made: [], shown: [] })
    return mine
  }

  /**
   * Faz uma ação e conta cada mudança de estado dela. "planned" é o plano que já ficou pronto
   * em understand, ou o motivo de não ter ficado.
   */
  async *run(step: Step, turn: Turn, maxChars: number, signal: AbortSignal, planned?: Plan | Refusal): AsyncGenerator<ActionRecord, Outcome> {
    if (!isTool(step.tool)) {
      return { record: null, say: 'Não sei fazer isso.', result: `A ferramenta "${step.tool}" não existe.`, ok: false, closes: true }
    }
    const record: ActionRecord = { id: crypto.randomUUID(), title: this.label(step), state: 'fazendo', detail: '', read: false }
    try {
      if (planned instanceof Refusal) throw planned
      if (!planned && record.title) yield { ...record }
      const plan = planned ?? (await this.plan(step, turn.sessionId, maxChars, turn.ordered ? undefined : turn.said))
      signal.throwIfAborted()
      record.title = plan.title
      record.read = plan.reads === true
      if (record.title) yield { ...record }
      if (this.mustAsk(plan, turn)) {
        const yes = await this.d.confirmations.ask(
          {
            sessionId: turn.sessionId,
            question: plan.ask?.question ?? `${plan.title}?`,
            details: plan.ask?.details ?? [],
            yes: plan.ask?.yes ?? 'Fazer',
            danger: plan.risk === 'confirma' || plan.risk === 'clique',
            click: plan.risk === 'clique',
          },
          signal,
        )
        signal.throwIfAborted()
        if (!yes) {
          Object.assign(record, { state: 'recusado', detail: 'Não foi feito', read: false })
          yield { ...record }
          return { record, say: 'Tudo bem, não fiz.', result: REFUSED, ok: false, closes: true }
        }
      }
      if (plan.files) turn.changes++
      const done = await plan.run(signal)
      if (plan.reads) turn.tainted = true
      Object.assign(record, { state: 'feito', detail: done.detail ?? '' })
      if (record.title) yield { ...record }
      const closes = plan.risk !== 'leitura' && plan.risk !== 'camera'
      return { record: record.title ? record : null, say: done.say, result: done.result ?? done.say, ok: true, closes, ...(done.image ? { image: done.image } : {}) }
    } catch (error) {
      if (isAbortError(error) && signal.aborted) {
        Object.assign(record, { state: 'falhou', detail: 'Interrompido' })
        if (record.title) yield { ...record }
        throw error
      }
      if (!(error instanceof Refusal)) this.d.log(`falha na ação ${step.tool}`, error)
      const reason = error instanceof Refusal ? error.message : 'Não consegui fazer isso.'
      Object.assign(record, { state: 'falhou', detail: reason, read: false, title: record.title || this.label(step) })
      if (record.title) yield { ...record }
      return { record: record.title ? record : null, say: reason, result: `Não deu certo: ${reason}`, ok: false, closes: true }
    }
  }

  private label(step: Step): string {
    return isTool(step.tool) ? (TOOLS[step.tool] as Tool).label(step.args as Args) : ''
  }

  /** Há um lembrete marcado nesta conversa? */
  remindsOf(sessionId: string): boolean {
    return this.d.reminders.list().some((r) => r.sessionId === sessionId)
  }

  private async plan(step: Step, sessionId: string, maxChars: number, said?: string): Promise<Plan> {
    if (!APART.has(step.tool) && this.d.settings().hands === 'desligado') throw new Refusal('As ações no computador estão desligadas. Dá para ligar em Ajustes.')
    const { files, programs } = this
    const settings = this.d.settings()
    const live = this.d.camera.live()
    const camera = { ...this.d.camera, live, on: live || settings.camera }
    const { change, still, watched } = this.d.gestures
    const gestures: GestureDesk = { settings: settings.gestures, acts: settings.hands !== 'desligado', watched: watched(), change, still }
    const { reminders, about, portable } = this.d
    return (TOOLS[step.tool as ToolName] as Tool).plan(step.args as Args, {
      hands: this.d.hands,
      files,
      programs,
      memory: this.memory(sessionId),
      maxChars,
      camera,
      gestures,
      reminders,
      about: () => about(sessionId),
      portable: portable(),
      ...(said === undefined ? {} : { said }),
    })
  }

  private mustAsk(plan: Plan, turn: Turn): boolean {
    if (plan.risk === 'confirma' || plan.risk === 'clique') return true
    if (plan.risk === 'camera') return !turn.ordered && !this.d.camera.live()
    if (turn.ordered || plan.risk === 'leitura' || plan.risk === 'leve') return false
    if (turn.tainted) return true
    if (plan.target && turn.said !== undefined && !names(turn.said, plan.target)) return true
    return plan.risk === 'muda' && (this.d.settings().hands === 'cuidado' || (!!plan.files && turn.changes >= MANY_CHANGES))
  }

  private memory(sessionId: string): Memory {
    const memory = this.memories.get(sessionId) ?? newMemory()
    // A usada por último vai para o fim; a mais antiga sai.
    this.memories.delete(sessionId)
    this.memories.set(sessionId, memory)
    for (const id of this.memories.keys()) {
      if (this.memories.size <= MEMORIES) break
      this.memories.delete(id)
    }
    return memory
  }
}
