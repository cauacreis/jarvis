// Arquivos e pastas da pessoa: achar, listar, ler e mudar. Tudo passa por dois limites:
// senhas e chaves nunca são lidas nem movidas, e as pastas do Windows não mudam.

import { cp, mkdir, readdir, rename, stat } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, extname, join, normalize, parse, resolve, sep } from 'node:path'
import { Refusal, type Hands } from './maos'
import { fold } from './texto'

export type Place = 'usuario' | 'area-de-trabalho' | 'documentos' | 'downloads' | 'imagens' | 'videos' | 'musicas' | 'inicializar'
export type Places = Record<Place, string>

/** Como a pessoa e os modelos chamam cada pasta, já sem acento. */
const PLACE_NAMES: [RegExp, Place][] = [
  [/^(a |minha )?(area de trabalho|desktop)$/, 'area-de-trabalho'],
  [/^(os |meus )?(documentos|documents)$/, 'documentos'],
  [/^(os |meus )?(downloads|download|transferencias|baixados)$/, 'downloads'],
  [/^(as |minhas )?(imagens|fotos|pictures)$/, 'imagens'],
  [/^(os |meus )?(videos)$/, 'videos'],
  [/^(as |minhas )?(musicas|music)$/, 'musicas'],
  [/^(a |minha )?(pasta pessoal|pasta de usuario|home|~)$/, 'usuario'],
]
export const PLACE_LABELS: Record<Place, string> = {
  usuario: 'sua pasta pessoal',
  'area-de-trabalho': 'Área de trabalho',
  documentos: 'Documentos',
  downloads: 'Downloads',
  imagens: 'Imagens',
  videos: 'Vídeos',
  musicas: 'Músicas',
  inicializar: 'Inicializar',
}

export const placeNamed = (text: string): Place | null => PLACE_NAMES.find(([names]) => names.test(fold(text.trim())))?.[1] ?? null

export const FILE_KINDS = ['documento', 'pdf', 'planilha', 'apresentacao', 'imagem', 'video', 'musica', 'pasta'] as const
export type FileKind = (typeof FILE_KINDS)[number]
const KIND_ENDINGS: Record<Exclude<FileKind, 'pasta'>, RegExp> = {
  documento: /\.(docx?|odt|pdf|txt|rtf|md)$/i,
  pdf: /\.pdf$/i,
  planilha: /\.(xls[xm]?|ods|csv)$/i,
  apresentacao: /\.(pptx?|odp)$/i,
  imagem: /\.(png|jpe?g|gif|webp|heic|bmp|svg|tiff?)$/i,
  video: /\.(mp4|mkv|mov|avi|webm|wmv)$/i,
  musica: /\.(mp3|wav|flac|m4a|ogg|opus|wma)$/i,
}
const DOCUMENTS = /\.(pdf|(doc|dot|xls|ppt)[xm]|od[tsp]|rtf|html?|mht)$/i
/** Abrir um destes é rodar um programa. */
export const RUNS = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|ps1|psm1|vbs|vbe|js|jse|ws[fhc]|hta|cpl|jar|reg|lnk|url|py|pyw|sh|appref-ms|application|gadget|inf|msc|settingcontent-ms|library-ms|search-ms|iso|img|vhdx?)$/i

const SECRET_FILES =
  /^(\.env(?!\.(example|sample|template)$)(\..*)?|\.netrc|_netrc|\.git-credentials|\.npmrc|\.pypirc|\.pgpass|id_(rsa|dsa|ecdsa|ed25519).*|credentials(\.\w+)?|secrets?\.\w+|client_secret.*|service.?account.*\.json|mcp_config\.json|logins\.json|key[34]\.db|ntuser\.dat.*|.*(senhas?|passwords?)\.(txt|csv|xlsx?|docx?|md|json))$|\.(kdbx?|pem|pfx|p12|ppk|key|jks|keystore|ovpn|asc|gpg|wallet|1pux|agilekeychain)$/i
const SECRET_FOLDERS = /[\\/](\.(ssh|aws|azure|gnupg|kube|docker|password-store|credentials)|gcloud)([\\/]|$)/i
/** Pastas que só atrasam a procura. */
const SKIP = /^(\.|\$)|^(node_modules|appdata|__pycache__|venv|site-packages|windows|program files.*|programdata)$/i

export interface Found {
  path: string
  name: string
  folder: boolean
  size: number
  modified: Date
}

export interface FilesDeps {
  hands: Hands
  /** Pastas que nem são lidas: os dados do JARVIS e o que os programas guardam para si. */
  closed: string[]
  /** Pastas em que nada muda: as do Windows, as dos programas e a do próprio JARVIS. */
  fixed: string[]
}

const inside = (path: string, folder: string) => {
  const [p, f] = [normalize(path).toLowerCase(), normalize(folder).toLowerCase().replace(/[\\/]+$/, '')]
  return p === f || p.startsWith(f + sep)
}

/** O caminho de verdade, sem atalhos no meio. Se o arquivo ainda não existe, vale a pasta dele. */
function real(path: string): string {
  let at = path
  const rest: string[] = []
  while (!existsSync(at)) {
    const up = dirname(at)
    if (up === at) return path
    rest.unshift(basename(at))
    at = up
  }
  return join(realpathSync.native(at), ...rest)
}

export class Files {
  private known: Promise<Places> | null = null
  private readonly closed: string[]
  private readonly fixed: string[]

  constructor(private readonly d: FilesDeps) {
    // O mesmo lugar pode vir escrito de outro jeito, como C:\Users\CAUFEL~1.
    this.closed = d.closed.map(real)
    this.fixed = d.fixed.map(real)
  }

  places(): Promise<Places> {
    this.known ??= this.d.hands
      .ask<Places>('pastas')
      .then((places) => Object.fromEntries(Object.entries(places).map(([name, path]) => [name, path && real(path)])) as Places)
      .catch((error) => {
        this.known = null
        throw error
      })
    return this.known
  }

  /** "Downloads/nota.pdf", "C:\\x" ou só "nota.pdf" viram um caminho completo. */
  async resolve(input: string): Promise<string> {
    const text = input
      .trim()
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .replace(/%(\w+)%/g, (all, name: string) => Bun.env[name] ?? all)
    if (!text) throw new Refusal('Faltou dizer qual arquivo ou pasta.')
    // Abrir um endereço de rede entrega a identificação do Windows a quem está do outro lado.
    if (/^[\\/]{2}/.test(text)) throw new Refusal('Em endereço de rede eu não mexo.')
    // O Windows ignora ponto e espaço no fim do nome: ".env." abriria o ".env".
    const parts = text.split(/[\\/]+/).map((p) => (/^\.\.?$/.test(p) ? p : p.replace(/[. ]+$/, ''))).filter(Boolean)
    const drive = /^[a-z]:$/i.test(parts[0] ?? '')
    if (parts.some((p, i) => p.includes(':') && !(i === 0 && drive))) throw new Refusal('Esse nome de arquivo não é válido.')
    if (drive) return resolve(`${parts[0]}${sep}`, ...parts.slice(1))
    const places = await this.places()
    const place = placeNamed(parts[0] ?? '')
    if (place) return join(places[place], ...parts.slice(1))
    for (const where of ['area-de-trabalho', 'documentos', 'downloads', 'usuario'] as const) {
      const path = join(places[where], ...parts)
      if (existsSync(path)) return path
    }
    return join(places['area-de-trabalho'], ...parts)
  }

  /** O que existe com esse nome: o caminho dito ou, se for só um nome, o único arquivo que combina. */
  async find(input: string, kind?: FileKind, folder?: string): Promise<string> {
    const path = await this.resolve(folder ? join(await this.resolve(folder), input) : input)
    if (existsSync(path)) return this.check(path)
    const found = /[\\/]/.test(input.trim()) ? [] : await this.search({ name: input, kind, folder })
    const same = found.filter((f) => fold(f.name) === fold(input) || fold(parse(f.name).name) === fold(input))
    const best = same.length === 1 ? same : found
    if (best.length === 1) return this.check((best[0] as Found).path)
    if (!best.length) throw new Refusal(`Não achei "${input}" neste computador.`)
    const list = best.slice(0, 5).map((f) => f.path).join('; ')
    throw new Refusal(`Achei mais de um com esse nome: ${list}. Diga qual.`)
  }

  /** Confere os limites e devolve o caminho de verdade. */
  check(path: string, change = false): string {
    const at = real(path)
    if (at.startsWith('\\\\')) throw new Refusal('Em endereço de rede eu não mexo.')
    for (const p of [path, at]) {
      if (SECRET_FOLDERS.test(p) || p.split(/[\\/]/).some((part) => SECRET_FILES.test(part))) throw new Refusal('Isso guarda senhas ou chaves. Aí eu não mexo: abra você.')
    }
    if (this.closed.some((f) => inside(at, f))) throw new Refusal('Essa pasta guarda dados internos dos programas, com senhas e sessões. Aí eu não mexo.')
    if (change && this.fixed.some((f) => inside(at, f))) throw new Refusal('Essa pasta é do Windows, de um programa ou minha. Mudar algo aí pode quebrar as coisas, então eu não mexo.')
    return at
  }

  /** Antes de mover ou apagar: as pastas principais e o próprio disco ficam onde estão. */
  async checkMovable(path: string): Promise<string> {
    const at = this.check(path, true)
    if (!existsSync(at)) throw new Refusal(`Não achei ${path}.`)
    const roots = Object.values(await this.places()).filter(Boolean)
    if (parse(at).root === at || roots.some((r) => inside(r, at))) throw new Refusal('Essa é uma das pastas principais do Windows. Ela eu não movo nem apago.')
    return at
  }

  async list(path: string): Promise<Found[]> {
    const at = this.check(path)
    const info = await stat(at).catch(() => null)
    if (!info) throw new Refusal(`Não achei a pasta ${path}.`)
    if (!info.isDirectory()) throw new Refusal('Isso é um arquivo, não uma pasta.')
    const names = await readdir(at)
    const all = await Promise.all(names.filter((n) => !/^(desktop\.ini|thumbs\.db|ntuser\..*)$/i.test(n)).map((n) => details(join(at, n))))
    return all.filter((f) => f !== null).sort((a, b) => Number(b.folder) - Number(a.folder) || b.modified.getTime() - a.modified.getTime())
  }

  /** Procura pelo nome nas pastas da pessoa, dos mais parecidos e recentes para os menos. */
  async search(q: { name: string; kind?: FileKind; folder?: string; days?: number }, limitMs = 5000): Promise<Found[]> {
    const places = await this.places()
    const start = q.folder ? [this.check(await this.resolve(q.folder))] : [...new Set([places['area-de-trabalho'], places.documentos, places.downloads, places.imagens, places.videos, places.musicas, places.usuario])]
    const wanted = fold(q.name).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(o|a|os|as|de|do|da|dos|das|arquivo|pasta|documento)$/.test(w))
    const until = Date.now() + limitMs
    const after = q.days ? Date.now() - q.days * 86_400_000 : 0
    const seen = new Set<string>()
    const hits: { path: string; score: number }[] = []
    let level = start.filter(Boolean)
    while (level.length && Date.now() < until && hits.length < 400) {
      const next: string[] = []
      for (let i = 0; i < level.length && Date.now() < until; i += 24) {
        await Promise.all(
          level.slice(i, i + 24).map(async (folder) => {
            const key = folder.toLowerCase()
            if (seen.has(key) || this.closed.some((c) => inside(folder, c))) return
            seen.add(key)
            for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
              // Atalho de pasta pode dar voltas sem fim.
              if (entry.isSymbolicLink()) continue
              const path = join(folder, entry.name)
              if (entry.isDirectory() && !SKIP.test(entry.name)) next.push(path)
              if (q.kind && (q.kind === 'pasta' ? !entry.isDirectory() : entry.isDirectory() || !KIND_ENDINGS[q.kind].test(entry.name))) continue
              const score = match(wanted, entry.name, basename(folder))
              if (score > 0) hits.push({ path, score })
            }
          }),
        )
      }
      level = next
    }
    const best = hits.sort((a, b) => b.score - a.score).slice(0, 120)
    const found = (await Promise.all(best.map(async (h) => ({ score: h.score, file: await details(h.path) })))).filter((h): h is { score: number; file: Found } => h.file !== null && h.file.modified.getTime() >= after)
    return found.sort((a, b) => b.score - a.score || b.file.modified.getTime() - a.file.modified.getTime()).slice(0, 20).map((h) => h.file)
  }

  /** Um pedaço do texto de um arquivo. Arquivo grande é lido em partes. */
  async read(path: string, part: number, max: number): Promise<{ text: string; part: number; more: boolean }> {
    const at = this.check(path)
    const info = await stat(at).catch(() => null)
    if (!info) throw new Refusal(`Não achei ${path}.`)
    if (info.isDirectory()) throw new Refusal('Isso é uma pasta. Peça para listar o que tem nela.')
    const from = (part - 1) * max
    let whole: string
    if (DOCUMENTS.test(at)) {
      whole = (await this.d.hands.ask<{ texto: string }>('texto-do-arquivo', { caminho: at, max: from + max + 1 })).texto
      if (!whole) throw new Refusal('Não achei texto nesse arquivo. Ele pode ser uma imagem escaneada.')
    } else {
      const bytes = new Uint8Array(await Bun.file(at).slice(0, (from + max + 1) * 4).arrayBuffer())
      if (bytes.subarray(0, 4000).includes(0) && !(bytes[0] === 0xff && bytes[1] === 0xfe)) throw new Refusal('Esse arquivo não é de texto. Leio PDF, Word, Excel, PowerPoint, páginas e textos.')
      whole = decode(bytes)
    }
    if (from > 0 && from >= whole.length) throw new Refusal('O arquivo já acabou antes dessa parte.')
    return { text: whole.slice(from, from + max), part, more: whole.length > from + max }
  }

  async write(path: string, content: string) {
    const at = this.check(path, true)
    await mkdir(dirname(at), { recursive: true })
    // O que estava lá vai para a Lixeira: dá para voltar atrás.
    if (existsSync(at)) await this.recycle([at])
    await Bun.write(at, content)
    return at
  }

  async makeFolder(path: string) {
    const at = this.check(path, true)
    if (existsSync(at)) throw new Refusal('Já existe algo com esse nome.')
    await mkdir(at, { recursive: true })
    return at
  }

  /** Para onde algo vai: dentro da pasta dita, ou com o nome novo. Nunca por cima de outro. */
  async destination(from: string, input: string): Promise<string> {
    // Só um nome, sem pasta: é trocar o nome no mesmo lugar.
    const bare = !/[\\/]/.test(input.trim()) && !placeNamed(input)
    let to = bare ? join(dirname(from), input.trim()) : await this.resolve(input)
    if (existsSync(to) && (await stat(to)).isDirectory()) to = join(to, basename(from))
    else if (bare && !extname(to) && extname(from)) to += extname(from)
    to = this.check(to, true)
    if (existsSync(to) && to.toLowerCase() !== from.toLowerCase()) throw new Refusal(`Já existe ${basename(to)} nesse lugar. Escolha outro nome.`)
    return to
  }

  async move(from: string, to: string) {
    await mkdir(dirname(to), { recursive: true })
    try {
      await rename(from, to)
    } catch (error) {
      if ((error as { code?: string }).code !== 'EXDEV') throw failure(error)
      // Outro disco: copia inteiro e só então tira o original, para a Lixeira.
      await this.copy(from, to)
      await this.recycle([from])
    }
  }

  async copy(from: string, to: string) {
    await mkdir(dirname(to), { recursive: true })
    await cp(from, to, { recursive: true, errorOnExist: true, force: false }).catch((error) => {
      throw failure(error)
    })
  }

  async recycle(paths: string[]) {
    await this.d.hands.ask('lixeira', { caminhos: paths })
  }

  /** "Documentos\\contas" em vez do caminho inteiro. */
  async nice(path: string): Promise<string> {
    const places = await this.places()
    for (const place of ['area-de-trabalho', 'documentos', 'downloads', 'imagens', 'videos', 'musicas'] as const) {
      const root = places[place]
      if (root && inside(path, root)) return PLACE_LABELS[place] + normalize(path).slice(normalize(root).length)
    }
    return path
  }
}

function failure(error: unknown): Error {
  const code = (error as { code?: string }).code
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return new Refusal('O Windows não deixou. O arquivo pode estar aberto em algum programa.')
  if (code === 'ENOSPC') return new Refusal('Não há espaço no disco.')
  return error as Error
}

async function details(path: string): Promise<Found | null> {
  const info = await stat(path).catch(() => null)
  return info && { path, name: basename(path), folder: info.isDirectory(), size: info.size, modified: info.mtime }
}

/** Quanto um nome combina com o que a pessoa procura; zero é não combina. */
function match(wanted: string[], name: string, folder: string): number {
  const words = fold(name)
  const bare = parse(words).name
  // Sem nome, vale tudo o que for do tipo pedido.
  if (!wanted.length) return 1
  if (wanted.every((w) => words.includes(w))) return bare === wanted.join(' ') ? 100 : bare.startsWith(wanted[0] as string) ? 80 : 60
  const around = `${fold(folder)} ${words}`
  return wanted.some((w) => words.includes(w)) && wanted.every((w) => around.includes(w)) ? 40 : 0
}

function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  // O corte pode cair no meio de uma letra: o fim é tolerado, o resto não.
  const text = new TextDecoder('utf-8').decode(bytes)
  const broken = text.slice(0, -2).includes('\uFFFD')
  return broken ? new TextDecoder('windows-1252').decode(bytes) : text
}
