// O que ele sabe fazer no computador. Cada ferramenta recebe o que o modelo (ou a regra de
// ordens.ts) pediu, confere e devolve um plano: o que vai ser feito, o risco e como fazer.
// Quem decide se o plano roda, e se antes a pessoa precisa dizer sim, é acoes.ts.

import { existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { isOutside } from '../../shared/types'
import { type About, newReminderMemory, REMINDER_TOOLS, type ReminderMemory } from '../lembretes/ferramentas'
import type { Reminders } from '../lembretes/lembretes'
import { Outside } from '../llm/fora'
import { FILE_KINDS, Files, placeNamed, RUNS, type FileKind, type Found } from './arquivos'
import { runCommand } from './comando'
import { GESTURE_TOOL, type GestureDesk, type Looked } from './falar-de-gestos'
import { Refusal, type Hands } from './maos'
import { type Program, Programs, SEARCH_PLACES, searchAddress, siteAddress, siteNamed, type SearchPlace } from './programas'
import { keyCombo } from './teclas'
import { fold, likeness, misheard, percent, SURE } from './texto'

/**
 * leitura: só olha. leve: some ou volta com um clique (volume, minimizar). livre: faz na hora.
 * muda: cria, move, escreve. confirma: não tem volta. clique: só vale com um clique da pessoa.
 * camera: na hora quando a pessoa pediu para ele olhar; quando a ideia é do modelo, ele pergunta.
 */
export type Risk = 'leitura' | 'leve' | 'livre' | 'muda' | 'confirma' | 'clique' | 'camera'

export interface Done {
  /** Dito à pessoa quando o pedido foi entendido por regra. */
  say: string
  /** O resultado em uma linha, no cartão da ação. */
  detail?: string
  /** O que o modelo lê; sem isto, vale a frase. */
  result?: string
  /** A foto que a ação trouxe, já guardada. */
  image?: string
}

export interface Plan {
  /** No infinitivo: "Abrir o Spotify". Vazio: nada a mostrar na conversa. */
  title: string
  risk: Risk
  ask?: { question?: string; details?: string[]; yes?: string }
  /** O resultado traz texto que a pessoa não escreveu agora: arquivo, página, janela, programa. */
  reads?: boolean
  /** Mexe em arquivos: muitas mudanças de uma vez pedem uma parada. */
  files?: boolean
  /** O nome do que vai sumir da tela. Se a pessoa não falou nele, um modelo pequeno pergunta antes. */
  target?: string
  run(signal: AbortSignal): Promise<Done>
}

interface Element {
  n: number
  tipo: string
  nome: string
  valor: string
  ativo: boolean
}
interface OpenWindow {
  janela: number
  titulo: string
  programa: string
  naFrente: boolean
  minimizada: boolean
  /** É do próprio JARVIS: a janela dele ou o cartão. */
  minha: boolean
}

/** O que uma conversa lembra entre uma ação e outra. */
export interface Memory {
  /** O que foi lido por último numa janela: é pelo número que ele clica. */
  screen: { title: string; program: string; elements: Element[] } | null
  /** Os últimos arquivos encontrados: "abre o primeiro". */
  found: string[]
  /** O que ele acabou de responder sobre a mão da pessoa: "e agora?". */
  looked: Looked
  reminder: ReminderMemory
}
export const newMemory = (): Memory => ({ screen: null, found: [], looked: null, reminder: newReminderMemory() })

export interface Context {
  hands: Hands
  files: Files
  programs: Programs
  memory: Memory
  /** Quantas letras de um resultado cabem na conversa com o modelo. */
  maxChars: number
  camera: Camera
  gestures: GestureDesk
  reminders: Reminders
  /** A conversa de onde veio o pedido. */
  about(): About
  /** Um notebook, que dorme quando a tampa fecha. */
  portable: boolean
  /** O que a pessoa disse por último, quando quem escolhe a ação é um modelo pequeno. */
  said?: string
}

/** O que é preciso para olhar pela câmera. */
export interface Camera {
  /** A pessoa deixa, em Ajustes, ou está com a câmera aberta na ligação. */
  readonly on: boolean
  /** Ela está aberta na ligação da janela, que foi a pessoa quem abriu. */
  readonly live: boolean
  /** O modelo que vai olhar a foto, se algum enxerga. */
  eyes(): Promise<string | null>
  /** Tira a foto, guarda e devolve o id dela. */
  shoot(): Promise<string>
}

export type Args = Record<string, unknown>

export interface Tool {
  /** Vai também para os modelos pequenos, que se perdem com muitas ferramentas. */
  basic?: true
  description: string
  parameters: { type: 'object'; properties: Record<string, unknown>; required: string[] }
  /** O nome da ação antes de o plano existir, e quando ele falha. */
  label(args: Args): string
  plan(args: Args, c: Context): Promise<Plan>
}

// Ler o que o modelo mandou: os pequenos trocam número por texto e deixam campos de fora.

const str = (args: Args, name: string): string => {
  const value = args[name]
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
}
const need = (args: Args, name: string, what: string): string => {
  const value = str(args, name)
  if (!value) throw new Refusal(`Faltou dizer ${what}.`)
  return value
}
const amount = (args: Args, name: string): number | null => {
  const value = args[name]
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value) : null
  if (typeof value !== 'string' || !value.trim()) return null
  const signed = /^\s*([+-])\s*(.+)$/.exec(value)
  const number = percent(signed?.[2] ?? value)
  return number === null ? null : signed?.[1] === '-' ? -number : number
}
const flag = (args: Args, name: string): boolean | null => {
  const value = args[name]
  if (typeof value === 'boolean') return value
  return value === 'true' ? true : value === 'false' ? false : null
}
const choice = <T extends string>(args: Args, name: string, options: readonly T[]): T | null => {
  const value = fold(str(args, name))
  return options.find((o) => fold(o) === value) ?? null
}
const texts = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && !!v.trim())

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)
const one = (text: string, max = 80) => clip(text.replace(/\s+/g, ' ').trim(), max)

const field = (description: string, more: object = {}) => ({ type: 'string', description, ...more })
const fields = (properties: Record<string, unknown>, ...required: string[]) => ({ type: 'object' as const, properties, required })

const when = (date: Date) => date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 ** 2).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// Abrir

async function openSite(url: URL): Promise<Plan> {
  const host = url.hostname.replace(/^www\./, '')
  return {
    title: `Abrir ${host}`,
    risk: 'livre',
    ask: { question: `Abrir ${host}?`, details: [clip(url.href, 600)], yes: 'Abrir' },
    run: async () => ({ say: `Abri ${host} no navegador.`, detail: '' }),
  }
}

async function openPath(path: string, c: Context): Promise<Plan> {
  const at = c.files.check(path)
  const nice = await c.files.nice(at)
  const name = basename(at) || at
  const runs = RUNS.test(at)
  return {
    title: `Abrir ${name}`,
    risk: runs ? 'confirma' : 'livre',
    ask: { question: runs ? `Abrir ${name}? Isso executa um programa.` : `Abrir ${name}?`, details: [nice], yes: 'Abrir' },
    run: async () => {
      const { apareceu } = await c.hands.ask<{ apareceu: boolean }>('abrir', { alvo: at })
      return { say: apareceu ? `Abri ${name}.` : `Mandei abrir ${name}, mas a janela ainda não apareceu.`, detail: nice }
    },
  }
}

const article = (args: Args) => {
  const said = str(args, 'artigo')
  return /^[oa]s?$/.test(said) ? `${said} ` : ''
}

async function planOpen(args: Args, c: Context): Promise<Plan> {
  const target = need(args, 'alvo', 'o que abrir')
  const kind = choice(args, 'tipo', ['programa', 'site', 'pasta', 'arquivo'] as const)
  const what = article(args)

  const url = kind === 'pasta' || kind === 'arquivo' ? null : siteAddress(target)
  if (url) return withOpen(await openSite(url), url, c)
  if (kind !== 'programa' && kind !== 'site') {
    const place = placeNamed(target)
    if (place) return openPath((await c.files.places())[place], c)
  }
  if (kind === 'pasta' || kind === 'arquivo') return openPath(await c.files.find(target, fileKind(args) ?? (kind === 'pasta' ? 'pasta' : undefined)), c)
  // Um caminho, ou um nome com cara de arquivo.
  if (/[\\/]/.test(target) || /\.[a-z0-9]{2,5}$/i.test(target)) return openPath(await c.files.find(target), c)

  const known = siteNamed(target)
  const found = kind === 'site' ? null : await c.programs.find(target)
  const program = ({ name, id }: Program, what = ''): Plan => {
    return {
      title: `Abrir ${what}${name}`,
      risk: 'leve',
      run: async () => {
        const { apareceu } = await c.hands.ask<{ apareceu: boolean }>('abrir-programa', { programa: id, nome: name })
        return { say: apareceu ? `Abri ${what}${name}.` : `Mandei abrir ${what}${name}, mas a janela ainda não apareceu.` }
      },
    }
  }
  if (found?.sure) return program(found.program, what)
  if (known) return withOpen(await openSite(new URL(known)), new URL(known), c)
  if (kind === 'site') throw new Refusal(`Não sei o endereço de "${target}". Diga o endereço completo.`)
  // Um arquivo com esse nome vale mais que um programa de nome só parecido.
  const files = kind === 'programa' ? [] : await c.files.search({ name: target }, 2500)
  const same = files.filter((f) => likeness(target, f.name.replace(/\.[^.]+$/, '')) >= SURE)
  if (same.length === 1) return openPath((same[0] as Found).path, c)
  if (found) return program(found.program, what)
  if (same.length) throw new Refusal(`Achei ${same.length} com esse nome: ${same.slice(0, 5).map((f) => f.name).join('; ')}. Qual deles?`)
  const heard = await c.programs.heard(`${what}${target}`)
  if (heard) return program(heard)
  throw new Refusal(`Não achei "${target}" neste computador.`)
}

function withOpen(plan: Plan, url: URL, c: Context): Plan {
  return {
    ...plan,
    run: async (signal) => {
      await c.hands.ask('abrir', { alvo: url.href })
      return plan.run(signal)
    },
  }
}

// Janelas

/** Como as pessoas chamam programas cujo processo tem outro nome. */
const PROCESSES: Record<string, RegExp> = {
  word: /^winword$/i,
  excel: /^excel$/i,
  powerpoint: /^powerpnt$/i,
  edge: /^msedge$/i,
  navegador: /^(chrome|msedge|firefox|brave|opera)$/i,
  explorador: /^explorer$/i,
  'explorador de arquivos': /^explorer$/i,
  'bloco de notas': /^notepad$/i,
  calculadora: /^(calculator|calculatorapp|applicationframehost)$/i,
  'vs code': /^code$/i,
}

const others = async (c: Context) => (await c.hands.ask<OpenWindow[]>('janelas')).filter((w) => !w.minha)

/** A janela em que a pessoa está, sem contar a do próprio JARVIS. */
async function current(c: Context): Promise<OpenWindow> {
  const all = await others(c)
  const window = all.find((w) => w.naFrente) ?? all.find((w) => !w.minimizada)
  if (!window) throw new Refusal('Não há nenhuma janela aberta além da minha.')
  return window
}

async function windowsNamed(said: string, c: Context, programOnly = false): Promise<OpenWindow[]> {
  const process = PROCESSES[fold(said)]
  const all = await others(c)
  const scored = all.map((w) => {
    const program = process?.test(w.programa) ? 100 : likeness(said, w.programa)
    // O nome do programa costuma vir no fim do título: "Contas - Google Chrome".
    const owner = likeness(said, w.titulo.split(/\s[-–—|]\s/).at(-1) ?? '')
    return { w, score: Math.max(program, owner, programOnly ? 0 : likeness(said, w.titulo)) }
  })
  const best = Math.max(0, ...scored.map((s) => s.score))
  return best >= SURE ? scored.filter((s) => s.score === best).map((s) => s.w) : []
}

/** As janelas do programa que mais parece o que foi ouvido errado; em dúvida entre dois, nenhuma. */
async function windowsHeard(said: string, c: Context): Promise<OpenWindow[]> {
  const close = (await others(c)).filter((w) => misheard(said, w.programa) !== null)
  return new Set(close.map((w) => w.programa)).size === 1 ? close : []
}

const WINDOW_MOVES = {
  trazer: { do: 'focar', title: 'Trazer', said: 'está na frente' },
  minimizar: { do: 'minimizar', title: 'Minimizar', said: 'minimizada' },
  maximizar: { do: 'maximizar', title: 'Maximizar', said: 'maximizada' },
  restaurar: { do: 'restaurar', title: 'Restaurar', said: 'de volta ao tamanho normal' },
  fechar: { do: 'fechar', title: 'Fechar', said: 'fechada' },
} as const

async function planWindow(args: Args, c: Context): Promise<Plan> {
  const move = choice(args, 'fazer', ['listar', 'trazer', 'minimizar', 'maximizar', 'restaurar', 'fechar'] as const)
  if (!move) throw new Refusal('Diga o que fazer com a janela: listar, trazer, minimizar, maximizar, restaurar ou fechar.')
  if (move === 'listar') {
    return {
      title: 'Ver as janelas abertas',
      risk: 'leitura',
      reads: true,
      run: async () => {
        const open = await others(c)
        const names = open.map((w) => one(w.titulo))
        return {
          say: names.length ? `Você tem ${plural(names.length, 'janela aberta', 'janelas abertas')}: ${names.join('; ')}.` : 'Nenhuma janela aberta além da minha.',
          detail: plural(open.length, 'janela', 'janelas'),
          result: open.map((w) => `- "${one(w.titulo, 120)}" (${w.programa})${w.naFrente ? ', na frente' : ''}${w.minimizada ? ', minimizada' : ''}`).join('\n') || 'Nenhuma janela aberta.',
        }
      },
    }
  }
  const which = str(args, 'qual')
  if (move === 'minimizar' && /^tod[ao]s?$|^tudo$/.test(fold(which))) {
    return {
      title: 'Mostrar a área de trabalho',
      risk: 'leve',
      run: async () => {
        await c.hands.ask('area-de-trabalho')
        return { say: 'Pronto.' }
      },
    }
  }
  const { do: action, title, said } = WINDOW_MOVES[move]
  const named = which ? await windowsNamed(which, c, flag(args, 'so_programa') === true) : [await current(c)]
  const heard = named.length ? [] : await windowsHeard(`${article(args)}${which}`, c)
  const found = named.length ? named : heard
  if (!found.length) throw new Refusal(`Não achei nenhuma janela aberta de "${which}".`)
  // "Fecha o Chrome" vale para todas as janelas dele; o resto, só para a da frente.
  const targets = move === 'fechar' && which ? found : found.slice(0, 1)
  const name = heard[0]?.programa ?? (which ? `${article(args)}${which}` : one((targets[0] as OpenWindow).titulo, 60))
  return {
    title: `${title} ${name}`,
    risk: move === 'fechar' ? 'livre' : 'leve',
    ask: { question: `Fechar ${name}?`, details: targets.map((w) => one(w.titulo, 120)), yes: 'Fechar' },
    ...(move === 'fechar' ? { target: targets.map((w) => `${w.programa} ${w.titulo}`).join(' ') } : {}),
    run: async () => {
      let open = 0
      for (const w of targets) {
        const result = await c.hands.ask<{ fechou: boolean } | null>('janela', { janela: w.janela, fazer: action })
        if (result && !result.fechou) open++
      }
      if (open) return { say: `Pedi para fechar ${name}, mas ele está perguntando algo antes, como salvar.`, detail: 'Esperando você na janela' }
      return { say: move === 'fechar' ? `Fechei ${name}.` : 'Pronto.', result: `Janela ${said}.` }
    },
  }
}

// Arquivos

function fileKind(args: Args): FileKind | undefined {
  return choice(args, 'formato', FILE_KINDS) ?? undefined
}

/** Só texto dá para escrever por aqui; os outros formatos sairiam quebrados. */
const TEXT_FILES = /\.(txt|md|csv|tsv|json|html?|css|xml|ya?ml|ini|cfg|conf|log|srt|vtt|tex|svg|sql|js|ts|jsx|tsx|vue|py|rb|go|rs|java|c|h|cpp|cs|php|sh|bat|cmd|ps1|vbs|toml)$/i

async function isStartup(path: string, c: Context): Promise<boolean> {
  const { inicializar } = await c.files.places()
  return !!inicializar && path.toLowerCase().startsWith(inicializar.toLowerCase())
}

const describe = (f: Found) => (f.folder ? 'pasta' : size(f.size))

async function listed(found: Found[], c: Context): Promise<{ say: string; result: string }> {
  const lines = await Promise.all(found.map(async (f) => ({ f, nice: await c.files.nice(f.path) })))
  return {
    say: lines.slice(0, 8).map(({ f, nice }) => `- **${f.name}**, ${when(f.modified)}, em ${nice.slice(0, Math.max(0, nice.length - f.name.length - 1)) || nice}`).join('\n'),
    result: lines.map(({ f }) => `- ${f.path} (${describe(f)}, ${when(f.modified)})`).join('\n'),
  }
}

async function planMove(args: Args, c: Context): Promise<Plan> {
  const from = await c.files.checkMovable(await c.files.find(need(args, 'origem', 'o que mover')))
  const to = await c.files.destination(from, need(args, 'destino', 'para onde'))
  const copy = flag(args, 'copiar') === true
  const [niceFrom, niceTo] = [await c.files.nice(from), await c.files.nice(to)]
  const rename = !copy && niceFrom.slice(0, -basename(from).length) === niceTo.slice(0, -basename(to).length)
  const title = `${copy ? 'Copiar' : rename ? 'Renomear' : 'Mover'} ${basename(from)}`
  const startup = await isStartup(to, c)
  return {
    title,
    risk: startup ? 'confirma' : 'muda',
    files: true,
    ask: {
      question: startup ? `${title}? O que fica nessa pasta abre junto com o Windows.` : `${title}?`,
      details: [`de ${niceFrom}`, `para ${niceTo}`],
      yes: copy ? 'Copiar' : rename ? 'Renomear' : 'Mover',
    },
    run: async () => {
      if (copy) await c.files.copy(from, to)
      else await c.files.move(from, to)
      return { say: rename ? `Renomeei para ${basename(to)}.` : `${copy ? 'Copiei' : 'Movi'} ${basename(from)} para ${niceTo}.`, detail: niceTo, result: `Feito: agora está em ${to}` }
    },
  }
}

// Janela por dentro

const RISKY_BUTTON =
  /\b(enviar?|envia|send|publicar|postar|post|publish|tweetar|compartilhar|share|responder|reply|encaminhar|comprar|buy|pagar|pay|pagamento|finalizar|checkout|assinar|subscribe|contratar|transferir|transfer|pix|excluir|apagar|delete|remover|remove|esvaziar|desinstalar|uninstall|formatar|format|confirmar|confirm|concordo|aceito|aceitar|accept|agree|autorizar|authorize|permitir|allow|instalar|install|sair da conta|sign out|log out|logout|encerrar conta|redefinir|reset)\b/

const elementOf = (args: Args, c: Context): Element => {
  const n = amount(args, 'elemento')
  const element = c.memory.screen?.elements.find((e) => e.n === n)
  if (!element) throw new Refusal('Não achei isso na tela. Leia a janela de novo antes de clicar.')
  return element
}

/** Quem escreve ou aperta teclas precisa da janela da pessoa na frente, e não da do JARVIS. */
async function focusWork(c: Context): Promise<OpenWindow> {
  const window = await current(c)
  if (!window.naFrente) {
    await c.hands.ask('janela', { janela: window.janela, fazer: 'focar' })
    await Bun.sleep(250)
  }
  return window
}

/** Nestes programas, Enter só pula linha; nos outros pode mandar mensagem ou confirmar algo. */
const EDITORS = /^(notepad|notepad\+\+|winword|excel|powerpnt|code|wordpad|soffice(\.bin)?|obsidian|onenote|sublime_text)$/i

/** Combinações que fecham, apagam ou mandam algo. */
const RISKY_KEYS = /^(enter|ctrl\+enter|shift\+delete|delete|ctrl\+shift\+delete|win\+r|win\+x|alt\+enter|ctrl\+alt\+delete)$/

const MEDIA = { 'tocar-pausar': 'Tocar ou pausar', proxima: 'Próxima faixa', anterior: 'Faixa anterior', parar: 'Parar a música' } as const

const NOT_YET = {
  agenda: 'Na sua agenda eu ainda não consigo mexer. Posso te lembrar: diga "me lembra", o assunto e a hora.',
  mensagem: 'Falar com outra pessoa por você, eu ainda não faço. Para abrir o programa, diga "abre o WhatsApp".',
  casa: 'As coisas da casa eu não controlo, só este computador.',
  compra: 'Comprar, pedir e pagar ficam com você. Posso abrir o site: diga "abre" e o nome dele.',
  emergencia: 'Eu não consigo ligar. Ligue agora do celular: 192 para o SAMU, 193 para os bombeiros, 190 para a polícia.',
  outro: 'Isso eu ainda não sei fazer.',
}

const POWER = {
  bloquear: { title: 'Bloquear o computador', risk: 'leve', say: 'Bloqueado.' },
  suspender: { title: 'Suspender o computador', risk: 'livre', say: 'Suspendendo.' },
  desligar: { title: 'Desligar o computador', risk: 'confirma', say: 'Desligando em 30 segundos. Se mudar de ideia, diga "cancela".' },
  reiniciar: { title: 'Reiniciar o computador', risk: 'confirma', say: 'Reiniciando em 30 segundos. Se mudar de ideia, diga "cancela".' },
  cancelar: { title: 'Cancelar o desligamento', risk: 'leve', say: 'Cancelado: o computador continua ligado.' },
} as const satisfies Record<string, { title: string; risk: Risk; say: string }>

interface ComputerState {
  bateria: { nivel: number; tomada: boolean; carregando: boolean; minutos: number } | null
  memoria: { livre: number; total: number }
  discos: { nome: string; livre: number; total: number }[]
}
const STATE_PARTS = ['bateria', 'memoria', 'disco'] as const
const gigabytes = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: n < 10 ? 1 : 0 })} GB`

function duration(minutes: number): string {
  const [h, m] = [Math.floor(minutes / 60), Math.round((minutes % 60) / 5) * 5]
  if (!h) return `${Math.max(5, m)} minutos`
  return m && m < 60 ? `${h}h${String(m).padStart(2, '0')}` : `${plural(m ? h + 1 : h, 'hora', 'horas')}`
}

function describeState(part: (typeof STATE_PARTS)[number], s: ComputerState): string {
  if (part === 'bateria') {
    if (!s.bateria) return 'Este computador não tem bateria.'
    const { nivel, tomada, carregando, minutos } = s.bateria
    const how = carregando ? ', carregando' : tomada ? ', na tomada' : minutos ? `. Dá para mais ou menos ${duration(minutos)}` : ', fora da tomada'
    return `Bateria em ${nivel}%${how}.`
  }
  if (part === 'memoria') return `${gigabytes(s.memoria.livre)} de memória livres, de ${gigabytes(s.memoria.total)}.`
  return `${s.discos.map((d) => `${gigabytes(d.livre)} livres no disco ${d.nome.replace(':', '')}, de ${gigabytes(d.total)}`).join('; ')}.`
}

const COMMAND_CHARS = 2000

export const TOOLS = {
  abrir: {
    basic: true,
    description: 'Abre um programa, um site, uma pasta ou um arquivo deste computador, pelo nome, endereço ou caminho.',
    parameters: fields(
      {
        alvo: field('O que abrir: "Spotify", "youtube.com", "Downloads", "C:\\Users\\...\\nota.pdf"'),
        tipo: field('Só se houver dúvida', { enum: ['programa', 'site', 'pasta', 'arquivo'] }),
      },
      'alvo',
    ),
    label: (a) => `Abrir ${one(str(a, 'alvo')) || 'algo'}`,
    plan: planOpen,
  },
  pesquisar_na_web: {
    basic: true,
    description: 'Abre uma pesquisa no navegador da pessoa. Para saber o que apareceu, use ler_tela depois.',
    parameters: fields({ texto: field('O que pesquisar'), onde: field('Onde pesquisar; sem isto, no Google', { enum: SEARCH_PLACES }) }, 'texto'),
    label: (a) => `Pesquisar "${one(str(a, 'texto'), 60)}"`,
    plan: async (a, c) => {
      const text = need(a, 'texto', 'o que pesquisar')
      const place: SearchPlace = choice(a, 'onde', SEARCH_PLACES) ?? 'google'
      const where = { google: 'no Google', youtube: 'no YouTube', imagens: 'nas imagens do Google', mapas: 'no Google Maps' }[place]
      const url = searchAddress(clip(text, 400), place)
      return {
        title: `Pesquisar "${one(text, 60)}" ${where}`,
        risk: 'livre',
        ask: { details: [clip(url.href, 600)], yes: 'Pesquisar' },
        run: async () => {
          await c.hands.ask('abrir', { alvo: url.href })
          return { say: `Pesquisei "${one(text, 60)}" ${where}.`, result: 'A pesquisa abriu no navegador. Use ler_tela para ver os resultados.' }
        },
      }
    },
  },
  procurar_arquivos: {
    basic: true,
    description: 'Procura arquivos e pastas da pessoa pelo nome, do mais parecido e recente para o menos.',
    parameters: fields({
      nome: field('Palavras do nome; vazio traz os mais recentes'),
      formato: field('Só esse tipo de arquivo', { enum: FILE_KINDS }),
      pasta: field('Onde procurar: "Downloads", "Documentos"; sem isto, em todas as pastas da pessoa'),
      dias: { type: 'integer', description: 'Só o que mudou nos últimos N dias' },
    }),
    label: (a) => (str(a, 'nome') ? `Procurar "${one(str(a, 'nome'), 60)}"` : 'Procurar arquivos'),
    plan: async (a, c) => {
      const name = str(a, 'nome')
      const kind = fileKind(a)
      return {
        title: name ? `Procurar "${one(name, 60)}"` : `Procurar ${kind ? `arquivos de ${kind}` : 'arquivos recentes'}`,
        risk: 'leitura',
        run: async () => {
          const found = await c.files.search({ name, kind, folder: str(a, 'pasta') || undefined, days: amount(a, 'dias') ?? undefined })
          c.memory.found = found.map((f) => f.path)
          if (!found.length) return { say: name ? `Não achei nada com "${name}".` : 'Não achei nada assim.', detail: 'Nada encontrado' }
          const { say, result } = await listed(found, c)
          return {
            say: found.length === 1 ? `Achei um:\n${say}\n\nQuer que eu abra?` : `Achei ${found.length}, o mais provável primeiro:\n${say}`,
            detail: plural(found.length, 'encontrado', 'encontrados'),
            result,
          }
        },
      }
    },
  },
  listar_pasta: {
    basic: true,
    description: 'Mostra o que há dentro de uma pasta: nomes, tamanhos e datas.',
    parameters: fields({ pasta: field('Nome ou caminho da pasta') }, 'pasta'),
    label: (a) => `Olhar a pasta ${one(str(a, 'pasta'))}`,
    plan: async (a, c) => {
      const path = await c.files.find(need(a, 'pasta', 'qual pasta'), 'pasta')
      return {
        title: `Olhar a pasta ${await c.files.nice(path)}`,
        risk: 'leitura',
        run: async () => {
          const items = await c.files.list(path)
          c.memory.found = items.map((f) => f.path)
          if (!items.length) return { say: 'Essa pasta está vazia.', detail: 'Vazia' }
          const shown = items.slice(0, 200)
          return {
            say: `Tem ${plural(items.length, 'item', 'itens')}:\n${shown.slice(0, 15).map((f) => `- ${f.name}`).join('\n')}${items.length > 15 ? `\n\nE mais ${items.length - 15}.` : ''}`,
            detail: plural(items.length, 'item', 'itens'),
            result: clip(`${path}\n${shown.map((f) => `- ${f.name} (${describe(f)}, ${when(f.modified)})`).join('\n')}${items.length > shown.length ? `\n(e mais ${items.length - shown.length})` : ''}`, c.maxChars),
          }
        },
      }
    },
  },
  ler_arquivo: {
    basic: true,
    description: 'Lê o texto de um arquivo: PDF, Word, Excel, PowerPoint, página salva, texto ou código. Arquivo grande vem em partes.',
    parameters: fields({ caminho: field('Caminho ou nome do arquivo'), parte: { type: 'integer', description: 'Que parte ler; a primeira é 1' } }, 'caminho'),
    label: (a) => `Ler ${one(basename(str(a, 'caminho'))) || 'um arquivo'}`,
    plan: async (a, c) => {
      const path = await c.files.find(need(a, 'caminho', 'qual arquivo'))
      const part = Math.max(1, amount(a, 'parte') ?? 1)
      return {
        title: `Ler ${basename(path)}${part > 1 ? `, parte ${part}` : ''}`,
        risk: 'leitura',
        reads: true,
        run: async () => {
          const { text, more } = await c.files.read(path, part, c.maxChars)
          c.memory.found = [path]
          return {
            say: text,
            detail: await c.files.nice(path),
            result: `Conteúdo de ${basename(path)}${more ? `, parte ${part} (há mais: peça a parte ${part + 1})` : ''}:\n<<<\n${text}\n>>>`,
          }
        },
      }
    },
  },
  criar_arquivo: {
    basic: true,
    description: 'Cria um arquivo de texto (.txt, .md, .csv, .html, código) com o conteúdo dado. Sem pasta no caminho, fica na área de trabalho.',
    parameters: fields({ caminho: field('Nome ou caminho, como "Documentos/lista.txt"'), conteudo: field('O texto completo do arquivo') }, 'caminho', 'conteudo'),
    label: (a) => `Criar ${one(basename(str(a, 'caminho'))) || 'um arquivo'}`,
    plan: async (a, c) => {
      const asked = need(a, 'caminho', 'o nome do arquivo')
      const path = c.files.check(await c.files.resolve(extname(asked) ? asked : `${asked}.txt`), true)
      if (!TEXT_FILES.test(path)) throw new Refusal('Só consigo criar arquivos de texto, como .txt, .md, .csv ou .html.')
      const content = typeof a.conteudo === 'string' ? a.conteudo : ''
      const [name, nice, exists, startup] = [basename(path), await c.files.nice(path), existsSync(path), await isStartup(path, c)]
      const why = exists ? 'Já existe um arquivo com esse nome. O atual vai para a Lixeira.' : startup ? 'O que fica nessa pasta abre junto com o Windows.' : RUNS.test(path) ? 'Esse tipo de arquivo executa comandos quando é aberto.' : ''
      return {
        title: `${exists ? 'Trocar' : 'Criar'} ${name}`,
        risk: why ? 'confirma' : 'muda',
        files: true,
        ask: { question: `${exists ? 'Trocar' : 'Criar'} ${name}? ${why}`.trim(), details: [nice, ...(why ? [clip(content, 600)] : [])], yes: exists ? 'Trocar' : 'Criar' },
        run: async () => {
          await c.files.write(path, content)
          c.memory.found = [path]
          return { say: `Criei ${name} em ${nice.slice(0, -name.length - 1) || nice}.`, detail: nice, result: `Criado: ${path}` }
        },
      }
    },
  },
  criar_pasta: {
    description: 'Cria uma pasta. Sem caminho, fica na área de trabalho.',
    parameters: fields({ caminho: field('Nome ou caminho, como "Documentos/Contas"') }, 'caminho'),
    label: (a) => `Criar a pasta ${one(basename(str(a, 'caminho')))}`,
    plan: async (a, c) => {
      const path = c.files.check(await c.files.resolve(need(a, 'caminho', 'o nome da pasta')), true)
      if (existsSync(path)) throw new Refusal(`A pasta ${basename(path)} já existe.`)
      const nice = await c.files.nice(path)
      return {
        title: `Criar a pasta ${basename(path)}`,
        risk: 'muda',
        files: true,
        ask: { details: [nice], yes: 'Criar' },
        run: async () => {
          await c.files.makeFolder(path)
          return { say: `Criei a pasta ${basename(path)}.`, detail: nice, result: `Criada: ${path}` }
        },
      }
    },
  },
  mover: {
    description: 'Move, renomeia ou copia um arquivo ou uma pasta. Nunca substitui o que já existe no destino.',
    parameters: fields(
      {
        origem: field('Caminho ou nome do que mover'),
        destino: field('A pasta de destino, o caminho novo ou só o nome novo'),
        copiar: { type: 'boolean', description: 'Verdadeiro para copiar em vez de mover' },
      },
      'origem',
      'destino',
    ),
    label: (a) => `Mover ${one(basename(str(a, 'origem')))}`,
    plan: planMove,
  },
  apagar: {
    description: 'Manda arquivos ou pastas para a Lixeira. A pessoa confirma antes.',
    parameters: fields({ caminhos: { type: 'array', items: { type: 'string' }, description: 'Caminhos ou nomes do que apagar' } }, 'caminhos'),
    label: (a) => (texts(a.caminhos).length > 1 ? `Apagar ${texts(a.caminhos).length} itens` : `Apagar ${one(basename(texts(a.caminhos)[0] ?? ''))}`),
    plan: async (a, c) => {
      const asked = texts(a.caminhos)
      if (!asked.length) throw new Refusal('Faltou dizer o que apagar.')
      if (asked.length > 100) throw new Refusal('São itens demais de uma vez. Apague a pasta inteira ou divida em partes de até 100.')
      const paths = [...new Set(await Promise.all(asked.map(async (p) => c.files.checkMovable(await c.files.find(p, fileKind(a), str(a, 'pasta') || undefined)))))]
      const nice = await Promise.all(paths.map((p) => c.files.nice(p)))
      const what = paths.length === 1 ? basename(paths[0] as string) : `${paths.length} itens`
      return {
        title: `Apagar ${what}`,
        risk: 'confirma',
        ask: { question: `Mandar ${what} para a Lixeira?`, details: nice.length > 12 ? [...nice.slice(0, 12), `e mais ${nice.length - 12}`] : nice, yes: 'Apagar' },
        run: async () => {
          await c.files.recycle(paths)
          c.memory.found = []
          return { say: `${what} ${paths.length === 1 ? 'está' : 'estão'} na Lixeira.`, detail: 'Na Lixeira' }
        },
      }
    },
  },
  janela: {
    basic: true,
    description: 'Lista as janelas abertas, ou traz para a frente, minimiza, maximiza, restaura ou fecha uma.',
    parameters: fields(
      {
        fazer: field('O que fazer', { enum: ['listar', 'trazer', 'minimizar', 'maximizar', 'restaurar', 'fechar'] }),
        qual: field('Nome do programa ou parte do título; vazio é a janela da frente; "todas" só para minimizar'),
      },
      'fazer',
    ),
    label: (a) => `Mexer na janela ${one(str(a, 'qual'), 60)}`.trim(),
    plan: planWindow,
  },
  volume: {
    basic: true,
    description: 'Lê ou muda o volume do computador.',
    parameters: fields({
      nivel: { type: 'integer', description: 'Volume exato, de 0 a 100' },
      mudar: { type: 'integer', description: 'Quanto somar ou tirar, como 10 ou -10' },
      mudo: { type: 'boolean', description: 'Verdadeiro tira o som; falso devolve' },
    }),
    label: () => 'Mudar o volume',
    plan: async (a, c) => {
      const [level, by, mute] = [amount(a, 'nivel'), amount(a, 'mudar'), flag(a, 'mudo')]
      const reading = level === null && by === null && mute === null
      return {
        title: reading ? 'Ver o volume' : mute === true ? 'Tirar o som' : mute === false && level === null && by === null ? 'Devolver o som' : level !== null ? `Volume em ${level}%` : `${(by as number) > 0 ? 'Aumentar' : 'Abaixar'} o volume`,
        risk: 'leve',
        run: async () => {
          const now = await c.hands.ask<{ nivel: number; mudo: boolean }>('volume', {
            ...(level !== null ? { nivel: level } : by !== null ? { mudar: by } : {}),
            ...(mute !== null ? { mudo: mute } : {}),
          })
          const say = now.mudo ? 'Sem som.' : `Volume em ${now.nivel}%.`
          return { say, detail: now.mudo ? 'Sem som' : `${now.nivel}%` }
        },
      }
    },
  },
  brilho: {
    description: 'Lê ou muda o brilho da tela.',
    parameters: fields({ nivel: { type: 'integer', description: 'Brilho exato, de 0 a 100' }, mudar: { type: 'integer', description: 'Quanto somar ou tirar' } }),
    label: () => 'Mudar o brilho',
    plan: async (a, c) => {
      const [level, by] = [amount(a, 'nivel'), amount(a, 'mudar')]
      return {
        title: level !== null ? `Brilho em ${level}%` : by ? `${by > 0 ? 'Aumentar' : 'Diminuir'} o brilho` : 'Ver o brilho',
        risk: 'leve',
        run: async () => {
          const { nivel } = await c.hands.ask<{ nivel: number }>('brilho', level !== null ? { nivel: level } : by !== null ? { mudar: by } : {})
          return { say: `Brilho em ${nivel}%.`, detail: `${nivel}%` }
        },
      }
    },
  },
  musica: {
    description: 'Controla a música ou o vídeo que está tocando.',
    parameters: fields({ fazer: field('O que fazer', { enum: Object.keys(MEDIA) }) }, 'fazer'),
    label: () => 'Controlar a música',
    plan: async (a, c) => {
      const what = choice(a, 'fazer', Object.keys(MEDIA) as (keyof typeof MEDIA)[])
      if (!what) throw new Refusal('Só sei tocar, pausar, parar, ir para a próxima ou voltar para a anterior.')
      return {
        title: MEDIA[what],
        risk: 'leve',
        run: async () => {
          await c.hands.ask('midia', { tecla: what })
          return { say: 'Pronto.' }
        },
      }
    },
  },
  ler_tela: {
    basic: true,
    description: 'Lê o que está escrito numa janela aberta e numera o que dá para clicar ou preencher.',
    parameters: fields({ janela: field('Nome do programa ou parte do título; vazio é a janela da frente') }),
    label: (a) => (str(a, 'janela') ? `Ler a janela ${one(str(a, 'janela'), 60)}` : 'Ler a janela da frente'),
    plan: async (a, c) => {
      const which = str(a, 'janela')
      const target = which ? (await windowsNamed(which, c))[0] : await current(c)
      if (!target) throw new Refusal(`Não achei nenhuma janela aberta de "${which}".`)
      return {
        title: `Ler a janela "${one(target.titulo, 60)}"`,
        risk: 'leitura',
        reads: true,
        run: async () => {
          const read = await c.hands.ask<{ titulo: string; programa: string; elementos: Element[] }>('ler-janela', { janela: target.janela, max: c.maxChars > 10_000 ? 400 : 140 })
          c.memory.screen = { title: read.titulo, program: read.programa, elements: read.elementos }
          const lines = read.elementos.map((e) => {
            if (e.tipo === 'texto') return e.nome
            return `[${e.n}] ${e.tipo}${e.nome ? ` "${e.nome}"` : ''}${e.valor ? ` = "${e.valor}"` : ''}${e.ativo ? '' : ' (desativado)'}`
          })
          return {
            say: read.elementos.filter((e) => e.tipo === 'texto').map((e) => e.nome).join('\n') || 'Não achei texto nessa janela.',
            detail: plural(read.elementos.length, 'elemento', 'elementos'),
            result: `Janela "${read.titulo}" (${read.programa}):\n<<<\n${clip(lines.join('\n'), c.maxChars)}\n>>>`,
          }
        },
      }
    },
  },
  olhar_camera: {
    basic: true,
    description: 'Abre a câmera do computador, tira uma foto e mostra a você. Use quando a pessoa quiser que você veja algo que está com ela, e não na tela.',
    parameters: fields({}),
    label: () => 'Olhar pela câmera',
    plan: async (_a, c) => {
      if (!c.camera.on) throw new Refusal('Olhar pela câmera está desligado. Dá para ligar em Ajustes.')
      const eyes = await c.camera.eyes()
      if (!eyes) throw new Refusal('Ainda não consigo enxergar: nenhum modelo instalado aqui vê fotos. Em Ajustes dá para baixar um.')
      return {
        title: 'Olhar pela câmera',
        risk: 'camera',
        reads: true,
        ask: { question: 'Posso olhar pela câmera?', details: isOutside(eyes) ? [`A foto vai para a ${Outside.nameOf(eyes)}.`] : [], yes: 'Pode olhar' },
        run: async () => {
          const image = await c.camera.shoot()
          return { say: 'Olhei.', result: 'A foto que a câmera tirou agora está na mensagem seguinte.', image }
        },
      }
    },
  },
  clicar: {
    description: 'Clica em algo da janela lida com ler_tela, pelo número entre colchetes.',
    parameters: fields({ elemento: { type: 'integer', description: 'O número que veio em ler_tela' } }, 'elemento'),
    label: () => 'Clicar na tela',
    plan: async (a, c) => {
      const element = elementOf(a, c)
      const name = element.nome || element.tipo
      const risky = RISKY_BUTTON.test(fold(name))
      return {
        title: `Clicar em "${one(name, 60)}"`,
        risk: risky ? 'confirma' : 'muda',
        ask: { question: `Clicar em "${one(name, 60)}"?`, details: [`na janela "${one(c.memory.screen?.title ?? '')}"`], yes: 'Clicar' },
        run: async () => {
          await c.hands.ask('clicar', { elemento: element.n })
          return { say: 'Cliquei.', result: 'Clicado. A janela pode ter mudado: use ler_tela de novo antes do próximo clique.' }
        },
      }
    },
  },
  escrever: {
    description: 'Escreve um texto na janela da frente, ou num campo da janela lida com ler_tela. Não aperta Enter.',
    parameters: fields({ texto: field('O texto, do jeito que deve aparecer'), elemento: { type: 'integer', description: 'O número do campo em ler_tela; sem isto, escreve onde está o cursor' } }, 'texto'),
    label: (a) => `Escrever "${one(str(a, 'texto'), 40)}"`,
    plan: async (a, c) => {
      const text = typeof a.texto === 'string' ? a.texto : need(a, 'texto', 'o que escrever')
      if (!text.trim()) throw new Refusal('Faltou dizer o que escrever.')
      if (text.length > 20_000) throw new Refusal('Esse texto é longo demais para digitar. Crie um arquivo com ele.')
      const element = a.elemento === undefined || a.elemento === null || a.elemento === '' ? null : elementOf(a, c)
      const window = element ? null : await current(c)
      const where = element ? `no campo "${one(element.nome || 'sem nome', 40)}"` : `em "${one(window?.titulo ?? '', 40)}"`
      // Enter dentro do texto manda a mensagem na maioria dos programas.
      const sends = /\n/.test(text.trimEnd()) && !EDITORS.test(window?.programa ?? c.memory.screen?.program ?? '')
      return {
        title: `Escrever "${one(text, 40)}" ${where}`,
        risk: sends ? 'confirma' : 'muda',
        ask: { question: sends ? `Escrever ${where}? As quebras de linha podem enviar o texto em partes.` : `Escrever ${where}?`, details: [clip(text, 600)], yes: 'Escrever' },
        run: async () => {
          if (element) await c.hands.ask('preencher', { elemento: element.n, texto: text })
          else {
            await focusWork(c)
            await c.hands.ask('digitar', { texto: text.trimEnd() })
          }
          return { say: 'Escrevi.' }
        },
      }
    },
  },
  teclas: {
    description: 'Aperta uma tecla ou combinação na janela da frente, como "ctrl+s", "enter" ou "alt+tab".',
    parameters: fields({ teclas: field('A combinação, com +') }, 'teclas'),
    label: (a) => `Apertar ${one(str(a, 'teclas'), 30)}`,
    plan: async (a, c) => {
      const asked = need(a, 'teclas', 'que tecla apertar')
      const combo = keyCombo(asked)
      if (!combo) throw new Refusal(`Não conheço a tecla "${asked}".`)
      const window = await current(c)
      const risky = RISKY_KEYS.test(combo) && !(combo === 'enter' && EDITORS.test(window.programa))
      return {
        title: `Apertar ${combo} em "${one(window.titulo, 40)}"`,
        risk: risky ? 'confirma' : 'muda',
        ask: { yes: 'Apertar', details: [`na janela "${one(window.titulo)}"`] },
        run: async () => {
          await focusWork(c)
          await c.hands.ask('teclas', { teclas: combo })
          return { say: 'Pronto.' }
        },
      }
    },
  },
  captura_de_tela: {
    description: 'Tira um print da tela e salva em Imagens.',
    parameters: fields({}),
    label: () => 'Tirar um print da tela',
    plan: async (_a, c) => {
      const stamp = new Date().toLocaleString('sv-SE').replace(/[: ]/g, '-')
      const file = join((await c.files.places()).imagens, 'Capturas', `tela-${stamp}.png`)
      return {
        title: 'Tirar um print da tela',
        risk: 'leve',
        run: async () => {
          await c.hands.ask('tela', { arquivo: file })
          c.memory.found = [file]
          const nice = await c.files.nice(file)
          return { say: `Print salvo em ${nice}.`, detail: nice, result: `Salvo em ${file}` }
        },
      }
    },
  },
  area_de_transferencia: {
    description: 'Copia um texto, para a pessoa colar onde quiser, ou lê o que ela copiou. Só leia se ela pedir.',
    parameters: fields({ copiar: field('O texto a copiar; sem isto, lê o que está copiado') }),
    label: (a) => (str(a, 'copiar') ? 'Copiar um texto' : 'Ler o que você copiou'),
    plan: async (a, c) => {
      const text = typeof a.copiar === 'string' && a.copiar.trim() ? a.copiar : null
      if (text) {
        return {
          title: `Copiar "${one(text, 40)}"`,
          risk: 'muda',
          ask: { details: [clip(text, 600)], yes: 'Copiar' },
          run: async () => {
            await c.hands.ask('copiar', { texto: text })
            return { say: 'Copiei. É só colar.' }
          },
        }
      }
      return {
        title: 'Ler o que você copiou',
        risk: 'leitura',
        reads: true,
        run: async () => {
          const copied = await c.hands.ask<string>('copiado')
          return { say: copied || 'Não há texto copiado.', detail: copied ? one(copied, 60) : 'Nada copiado', result: copied ? `Texto copiado:\n<<<\n${clip(copied, c.maxChars)}\n>>>` : 'Não há texto copiado.' }
        },
      }
    },
  },
  estado_do_computador: {
    description: 'Mostra a bateria, a memória livre e o espaço nos discos deste computador.',
    parameters: fields({ qual: field('Só uma parte; sem isto, tudo', { enum: STATE_PARTS }) }),
    label: () => 'Ver o estado do computador',
    plan: async (a, c) => {
      const part = choice(a, 'qual', STATE_PARTS)
      return {
        title: part ? { bateria: 'Ver a bateria', memoria: 'Ver a memória', disco: 'Ver o espaço em disco' }[part] : 'Ver o estado do computador',
        risk: 'leitura',
        run: async () => {
          const state = await c.hands.ask<ComputerState>('estado')
          return { say: (part ? [part] : STATE_PARTS).map((p) => describeState(p, state)).join(' ') }
        },
      }
    },
  },
  energia: {
    description: 'Bloqueia, suspende, desliga ou reinicia o computador, ou cancela um desligamento.',
    parameters: fields({ fazer: field('O que fazer', { enum: Object.keys(POWER) }) }, 'fazer'),
    label: () => 'Mexer na energia do computador',
    plan: async (a, c) => {
      const what = choice(a, 'fazer', Object.keys(POWER) as (keyof typeof POWER)[])
      if (!what) throw new Refusal('Só sei bloquear, suspender, desligar, reiniciar ou cancelar o desligamento.')
      const { title, risk, say } = POWER[what]
      return {
        title,
        risk,
        ask: { question: `${title}?`, details: risk === 'confirma' ? ['O que não estiver salvo pode se perder.'] : [], yes: title.split(' ')[0] },
        run: async () => {
          await c.hands.ask('energia', { fazer: what })
          return { say }
        },
      }
    },
  },
  rodar_comando: {
    description: 'Roda um comando do PowerShell e devolve a saída. A pessoa vê o comando exato e só roda se ela clicar. Use só quando nenhuma outra ferramenta resolver.',
    parameters: fields({ comando: field('O comando completo'), motivo: field('Para que serve, em uma frase simples') }, 'comando', 'motivo'),
    label: () => 'Rodar um comando',
    plan: async (a, c) => {
      const command = need(a, 'comando', 'o comando')
      if (command.length > COMMAND_CHARS) throw new Refusal('Esse comando é longo demais para a pessoa conferir.')
      const why = one(str(a, 'motivo'), 200)
      return {
        title: 'Rodar um comando',
        risk: 'clique',
        reads: true,
        ask: { question: why ? `Rodar este comando? ${why}` : 'Rodar este comando?', details: command.split(/\r?\n/), yes: 'Rodar' },
        run: async (signal) => {
          const { output, code, late } = await runCommand(command, (await c.files.places()).usuario, signal)
          const status = late ? 'O comando passou de 2 minutos e foi parado.' : code === 0 ? 'O comando terminou.' : `O comando terminou com erro (código ${code}).`
          return { say: status, detail: late ? 'Parado: passou de 2 minutos' : code === 0 ? 'Terminou' : `Terminou com erro ${code}`, result: `${status}\nSaída:\n<<<\n${clip(output, Math.min(8000, c.maxChars)) || '(vazia)'}\n>>>` }
        },
      }
    },
  },
  ...REMINDER_TOOLS,
  // Só por regra, sem modelo: ele já recebe a data e a hora.
  hora: {
    description: '',
    parameters: fields({}),
    label: () => '',
    plan: async (a) => ({
      title: '',
      risk: 'leitura',
      run: async () => {
        const now = new Date()
        if (str(a, 'qual') === 'data') return { say: `Hoje é ${now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.` }
        const [h, m] = [now.getHours(), now.getMinutes()]
        return { say: `${h === 1 || h === 0 ? 'É' : 'São'} ${h}h${m ? String(m).padStart(2, '0') : ''}.` }
      },
    }),
  },
  // O que pedem a um assistente e ele ainda não faz. Dizer é melhor do que fingir.
  ainda_nao: {
    description: '',
    parameters: fields({}),
    label: () => '',
    plan: async (a) => ({ title: '', risk: 'leitura', run: async () => ({ say: NOT_YET[str(a, 'o_que') as keyof typeof NOT_YET] ?? NOT_YET.outro }) }),
  },
  // "Valeu", "tchau". Um modelo pequeno levou 6 s para responder "Obrigado pelo lembrete".
  cortesia: {
    description: '',
    parameters: fields({}),
    label: () => '',
    plan: async (a) => ({ title: '', risk: 'leitura', run: async () => ({ say: { tchau: 'Até mais.', dispensa: 'Tudo bem.' }[str(a, 'qual')] ?? 'De nada.' }) }),
  },
  gestos: GESTURE_TOOL,
  // "Abre o primeiro", depois de uma procura.
  abrir_achado: {
    description: '',
    parameters: fields({}),
    label: () => 'Abrir o que achei',
    plan: async (a, c) => {
      const path = c.memory.found[(amount(a, 'numero') ?? 1) - 1]
      if (!path) throw new Refusal('Não sei a que você se refere. Diga o nome.')
      return openPath(path, c)
    },
  },
} as const satisfies Record<string, Tool>

export type ToolName = keyof typeof TOOLS
export const isTool = (name: string): name is ToolName => Object.hasOwn(TOOLS, name)
/** Estas não dependem do Windows nem são oferecidas ao modelo. */
export const RULE_ONLY: readonly ToolName[] = ['hora', 'ainda_nao', 'cortesia', 'gestos', 'abrir_achado']
/** Nada disto mexe no Windows: funciona com as ações no computador desligadas. */
export const REMINDERS: readonly string[] = Object.keys(REMINDER_TOOLS)
