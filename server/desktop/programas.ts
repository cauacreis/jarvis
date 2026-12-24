// Os programas do menu Iniciar e os sites que as pessoas chamam pelo nome.

import type { Hands } from './maos'
import { fold, likeness, misheard, SURE, wordsOf } from './texto'

export interface Program {
  name: string
  id: string
}

const FRESH_MS = 10 * 60_000

/** Como as pessoas chamam alguns programas, e o nome que aparece no Windows. */
const ALIASES: Record<string, string[]> = {
  'vs code': ['visual studio code'],
  vscode: ['visual studio code'],
  code: ['visual studio code'],
  chrome: ['google chrome'],
  edge: ['microsoft edge'],
  zap: ['whatsapp'],
  whats: ['whatsapp'],
  'bloco de notas': ['notepad'],
  notepad: ['bloco de notas'],
  calculadora: ['calculator'],
  explorador: ['explorador de arquivos', 'file explorer'],
  'explorador de arquivos': ['file explorer'],
  'meus arquivos': ['explorador de arquivos', 'file explorer'],
  configuracoes: ['settings'],
  'configuracoes do windows': ['configuracoes', 'settings'],
  'gerenciador de tarefas': ['task manager'],
  'painel de controle': ['control panel'],
  'prompt de comando': ['command prompt'],
  cmd: ['prompt de comando', 'command prompt'],
  loja: ['microsoft store'],
  'power point': ['powerpoint'],
  // Como o reconhecimento de fala escreve "o Spotify".
  'seu tifi': ['spotify'],
  'seu ptifi': ['spotify'],
}

/** Desinstaladores e ajuda dividem o nome com o programa, mas ninguém quis dizer eles. */
const NOT_THE_PROGRAM = /\b(desinstala\w*|uninstall\w*|remover|setup|repair|readme|leia ?me|manual|help|ajuda|release notes|documentacao|documentation|licen[sc]\w*|website)\b/

export function matchProgram(said: string, programs: Program[]): { program: Program; score: number } | null {
  const names = [said, ...(ALIASES[wordsOf(said).join(' ')] ?? [])]
  const asked = NOT_THE_PROGRAM.test(fold(said))
  let best: { program: Program; score: number } | null = null
  for (const program of programs) {
    if (!asked && NOT_THE_PROGRAM.test(fold(program.name))) continue
    const score = Math.max(...names.map((n) => likeness(n, program.name)))
    if (score > (best?.score ?? 0) || (best && score === best.score && program.name.length < best.program.name.length)) best = { program, score }
  }
  return best && best.score > 0 ? best : null
}

export class Programs {
  private list: Program[] = []
  private at = 0
  private loading: Promise<Program[]> | null = null

  constructor(private readonly hands: Hands) {}

  /** Ler a lista leva uns 2 s: a que já foi lida serve enquanto a nova não chega. */
  async all(): Promise<Program[]> {
    if (Date.now() - this.at > FRESH_MS) {
      this.loading ??= this.load().finally(() => {
        this.loading = null
      })
      if (!this.list.length) return this.loading
      this.loading.catch(() => {})
    }
    return this.list
  }

  /** O programa com esse nome. "sure" separa o que combina do que só parece. */
  async find(said: string): Promise<{ program: Program; sure: boolean } | null> {
    const best = matchProgram(said, await this.all())
    return best && { program: best.program, sure: best.score >= SURE }
  }

  /** O programa que mais parece o que foi ouvido errado, quando nada combina com o que ficou escrito. */
  async heard(said: string): Promise<Program | null> {
    const close = (await this.all()).flatMap((program) => {
      const far = NOT_THE_PROGRAM.test(fold(program.name)) ? null : misheard(said, program.name)
      return far === null ? [] : [{ program, far }]
    })
    const [best, next] = close.sort((a, b) => a.far - b.far)
    // Dois quase tão parecidos: melhor dizer que não achou do que abrir o errado.
    return best && (!next || next.far > best.far + 0.02) ? best.program : null
  }

  private async load() {
    const found = await this.hands.ask<{ nome: string; programa: string }[]>('programas')
    this.list = found.filter((p) => p.nome && p.programa).map((p) => ({ name: p.nome, id: p.programa }))
    this.at = Date.now()
    return this.list
  }
}

const SITES: Record<string, string> = {
  youtube: 'https://www.youtube.com/',
  'youtube music': 'https://music.youtube.com/',
  google: 'https://www.google.com/',
  gmail: 'https://mail.google.com/',
  'meu email': 'https://mail.google.com/',
  'google drive': 'https://drive.google.com/',
  drive: 'https://drive.google.com/',
  'google agenda': 'https://calendar.google.com/',
  agenda: 'https://calendar.google.com/',
  'google maps': 'https://www.google.com/maps',
  maps: 'https://www.google.com/maps',
  'google fotos': 'https://photos.google.com/',
  'google docs': 'https://docs.google.com/document/',
  'google planilhas': 'https://docs.google.com/spreadsheets/',
  'google tradutor': 'https://translate.google.com/',
  tradutor: 'https://translate.google.com/',
  whatsapp: 'https://web.whatsapp.com/',
  'whatsapp web': 'https://web.whatsapp.com/',
  zap: 'https://web.whatsapp.com/',
  instagram: 'https://www.instagram.com/',
  insta: 'https://www.instagram.com/',
  facebook: 'https://www.facebook.com/',
  face: 'https://www.facebook.com/',
  twitter: 'https://x.com/',
  x: 'https://x.com/',
  linkedin: 'https://www.linkedin.com/',
  tiktok: 'https://www.tiktok.com/',
  reddit: 'https://www.reddit.com/',
  pinterest: 'https://www.pinterest.com/',
  telegram: 'https://web.telegram.org/',
  discord: 'https://discord.com/app',
  github: 'https://github.com/',
  netflix: 'https://www.netflix.com/',
  'prime video': 'https://www.primevideo.com/',
  'disney plus': 'https://www.disneyplus.com/',
  twitch: 'https://www.twitch.tv/',
  spotify: 'https://open.spotify.com/',
  chatgpt: 'https://chatgpt.com/',
  'chat gpt': 'https://chatgpt.com/',
  claude: 'https://claude.ai/',
  gemini: 'https://gemini.google.com/',
  wikipedia: 'https://pt.wikipedia.org/',
  amazon: 'https://www.amazon.com.br/',
  'mercado livre': 'https://www.mercadolivre.com.br/',
  shopee: 'https://shopee.com.br/',
  g1: 'https://g1.globo.com/',
  globo: 'https://www.globo.com/',
  uol: 'https://www.uol.com.br/',
  canva: 'https://www.canva.com/',
  figma: 'https://www.figma.com/',
  notion: 'https://www.notion.so/',
  trello: 'https://trello.com/',
  outlook: 'https://outlook.live.com/',
}
export const siteNamed = (said: string): string | null => SITES[wordsOf(said).join(' ')] ?? null

/** Fins de endereço que não se confundem com fim de nome de arquivo. */
const ENDINGS = /\.(com|br|net|org|gov|edu|io|dev|app|ai|co|me|tv|info|pt|us|uk|eu|tech|online|site|store|shop|blog|cloud)$/i

/** Um endereço de site escrito pela pessoa ou pelo modelo. Só http e https: outros abririam programas. */
export function siteAddress(text: string): URL | null {
  const raw = text.trim().replace(/^["'<]+|["'>.,;]+$/g, '')
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw)?.[1]?.toLowerCase()
  if (/\s/.test(raw) || (scheme && scheme !== 'http' && scheme !== 'https' && !/^[\w.-]+:\d+/.test(raw))) return null
  try {
    const url = new URL(scheme === 'http' || scheme === 'https' ? raw : `https://${raw}`)
    if (scheme !== 'http' && scheme !== 'https' && !(raw.includes('.') && ENDINGS.test(url.hostname))) return null
    // "https://banco.com@outro.com" parece um site e abre outro.
    if (url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

export const SEARCH_PLACES = ['google', 'youtube', 'imagens', 'mapas'] as const
export type SearchPlace = (typeof SEARCH_PLACES)[number]
export function searchAddress(text: string, place: SearchPlace): URL {
  const [base, name]: [string, string] =
    place === 'youtube'
      ? ['https://www.youtube.com/results', 'search_query']
      : place === 'mapas'
        ? ['https://www.google.com/maps/search/', 'query']
        : ['https://www.google.com/search', 'q']
  const url = new URL(base)
  if (place === 'mapas') url.searchParams.set('api', '1')
  if (place === 'imagens') url.searchParams.set('udm', '2')
  url.searchParams.set(name, text)
  return url
}
