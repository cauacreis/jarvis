import { mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Actions } from '../server/desktop/acoes'
import type { Places } from '../server/desktop/arquivos'
import { Confirmations } from '../server/desktop/confirmacao'
import { Refusal, type Hands } from '../server/desktop/maos'
import { Database } from 'bun:sqlite'
import { DEFAULT_SETTINGS, Repo } from '../server/db/repo'
import { MIGRATIONS } from '../server/db/schema'
import { EventBus } from '../server/events'
import { Reminders } from '../server/lembretes/lembretes'
import { type GestureSettings, IMAGE_SIDE, IMAGE_SMALL_SIDE, type Settings } from '../shared/types'

// As mãos dos testes: nada abre nem muda neste computador, e tudo o que foi pedido fica anotado.

export const noHands: Hands = {
  ready: false,
  ask: () => Promise.reject(new Refusal('Sem mãos neste teste.')),
  stop: () => {},
}

/** Um computador sem nenhum modelo que veja fotos. */
export const noEyes = () => Promise.resolve(null)

const noCamera = { live: () => false, eyes: noEyes, shoot: () => Promise.reject(new Refusal('Sem câmera neste teste.')) }

/** Lembretes num banco só da memória, com o relógio que o teste quiser. */
export function fakeReminders(now?: () => Date): Reminders {
  const db = new Database(':memory:')
  for (const sql of MIGRATIONS) db.run(sql)
  const repo = new Repo(db)
  return new Reminders({ repo: () => repo, now, log: () => {} })
}
/** Os gestos sem o programa que os vê. O que muda fica nos ajustes do teste. */
const fakeGestures = (settings: Settings) => ({
  watched: () => true,
  change: (next: Partial<GestureSettings>) => void (settings.gestures = { ...settings.gestures, ...next }),
  still: <T>(run: () => Promise<T>) => run(),
})
const alone = { about: () => ({ sessionId: null, title: '', before: '' }), portable: () => false }

export const noActions = () =>
  new Actions({
    hands: noHands,
    closed: [],
    fixed: [],
    confirmations: new Confirmations(new EventBus()),
    settings: () => DEFAULT_SETTINGS,
    camera: noCamera,
    gestures: fakeGestures({ ...DEFAULT_SETTINGS }),
    reminders: fakeReminders(),
    ...alone,
    log: () => {},
  })

/** O começo de um JPEG, que é onde está o tamanho dele. A marca no fim distingue uma foto da outra. */
export function fakeJpeg(width: number, height: number, mark = 0): Uint8Array<ArrayBuffer> {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0, 0xff, 0xd9, mark])
}

export interface FakeWindow {
  janela: number
  titulo: string
  programa: string
  naFrente?: boolean
  minimizada?: boolean
  minha?: boolean
}

const PROGRAMS = ['Spotify', 'Google Chrome', 'Microsoft Edge', 'Bloco de notas', 'Calculadora', 'Visual Studio Code', 'Word', 'Desinstalar Spotify', 'Configurações', 'Ajuda do Chrome']

export class FakeHands implements Hands {
  ready = true
  readonly asked: { action: string; data: Record<string, unknown> }[] = []
  windows: FakeWindow[] = [
    { janela: 1, titulo: 'JARVIS', programa: 'msedge', naFrente: true, minha: true },
    { janela: 2, titulo: 'Notícias - Google Chrome', programa: 'chrome' },
    { janela: 3, titulo: 'lista.txt - Bloco de notas', programa: 'notepad', minimizada: true },
  ]
  screen = [
    { n: 1, tipo: 'botão', nome: 'Voltar', valor: '', ativo: true },
    { n: 2, tipo: 'botão', nome: 'Enviar', valor: '', ativo: true },
    { n: 3, tipo: 'campo', nome: 'Mensagem', valor: '', ativo: true },
    { n: 4, tipo: 'texto', nome: 'Dólar hoje: R$ 5,43', valor: '', ativo: true },
  ]
  copied = 'algo copiado'
  /** O que o Windows lê na foto, ou o motivo de a câmera não ter aberto. */
  photo: { written: string } | { fails: string } = { written: '' }
  /** As mãos que a câmera vê agora. */
  signs: { gesto: string; dedos: number }[] = []
  volume = { nivel: 40, mudo: false }
  state = {
    bateria: { nivel: 48, tomada: false, carregando: false, minutos: 130 } as { nivel: number; tomada: boolean; carregando: boolean; minutos: number } | null,
    memoria: { livre: 2.4, total: 15.4 },
    discos: [{ nome: 'C:', livre: 112.3, total: 475.6 }],
  }
  readonly places: Places

  /** As pastas da pessoa ficam dentro de `home`. */
  constructor(readonly home: string) {
    const place = (name: string) => {
      mkdirSync(join(home, name), { recursive: true })
      return join(home, name)
    }
    this.places = {
      usuario: home,
      'area-de-trabalho': place('Desktop'),
      documentos: place('Documents'),
      downloads: place('Downloads'),
      imagens: place('Pictures'),
      videos: place('Videos'),
      musicas: place('Music'),
      inicializar: place('Startup'),
    }
  }

  async ask<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
    this.asked.push({ action, data })
    return (await this.answer(action, data)) as T
  }

  /** O que foi pedido, sem as consultas que não mudam nada. */
  get done(): string[] {
    return this.asked.filter((a) => !/^(pastas|programas|janelas)$/.test(a.action)).map((a) => a.action)
  }

  private async answer(action: string, data: Record<string, unknown>): Promise<unknown> {
    switch (action) {
      case 'pastas':
        return this.places
      case 'programas':
        return PROGRAMS.map((nome) => ({ nome, programa: `id-${nome}` }))
      case 'abrir':
      case 'abrir-programa':
        return { apareceu: true }
      case 'janelas':
        return this.windows.map((w) => ({ naFrente: false, minimizada: false, minha: false, ...w }))
      case 'janela':
        return data.fazer === 'fechar' ? { fechou: true } : null
      case 'volume': {
        const { nivel, mudo } = this.volume
        const level = typeof data.nivel === 'number' ? data.nivel : nivel + (typeof data.mudar === 'number' ? data.mudar : 0)
        this.volume = { nivel: Math.max(0, Math.min(100, level)), mudo: typeof data.mudo === 'boolean' ? data.mudo : mudo }
        return this.volume
      }
      case 'gesto':
        return { maos: this.signs }
      case 'brilho':
        return { nivel: typeof data.nivel === 'number' ? data.nivel : 50 }
      case 'ler-janela':
        return { titulo: 'Notícias - Google Chrome', programa: 'chrome', elementos: this.screen }
      case 'lixeira':
        for (const path of data.caminhos as string[]) await rm(path, { recursive: true })
        return (data.caminhos as string[]).length
      case 'estado':
        return this.state
      case 'copiado':
        return this.copied
      case 'texto-do-arquivo':
        return { texto: 'Texto do documento.', cortado: false }
      case 'texto-da-imagem':
        return { texto: 'written' in this.photo ? this.photo.written : '' }
      case 'foto': {
        if ('fails' in this.photo) throw new Refusal(this.photo.fails)
        const picture = (side: number) => Buffer.from(fakeJpeg(side, (side * 9) / 16, 1)).toString('base64')
        return { imagem: picture(IMAGE_SIDE), pequena: picture(IMAGE_SMALL_SIDE), texto: this.photo.written }
      }
    }
    return null
  }

  stop() {}
}

/** Ações de verdade com as mãos de mentira. */
export function fakeActions(hands: FakeHands, settings: Partial<Settings> = {}, waitMs?: number, reminders = fakeReminders()) {
  const events = new EventBus()
  const confirmations = new Confirmations(events, waitMs)
  const logs: string[] = []
  const now = { ...DEFAULT_SETTINGS, ...settings }
  const actions = new Actions({
    hands,
    closed: [join(hands.home, 'AppData')],
    fixed: [join(hands.home, 'Windows')],
    confirmations,
    settings: () => now,
    camera: noCamera,
    gestures: fakeGestures(now),
    reminders,
    ...alone,
    log: (message) => void logs.push(message),
  })
  return { actions, confirmations, events, logs, settings: now, reminders }
}

/** O corpo que o navegador manda com uma foto: o tamanho do cabeçalho, o cabeçalho e as duas versões. */
export function imageUpload(small: Uint8Array, data: Uint8Array, header: Record<string, unknown> = {}): Uint8Array<ArrayBuffer> {
  const head = new TextEncoder().encode(JSON.stringify({ camera: false, smallBytes: small.byteLength, ...header }))
  const body = new Uint8Array(4 + head.byteLength + small.byteLength + data.byteLength)
  new DataView(body.buffer).setUint32(0, head.byteLength, true)
  body.set(head, 4)
  body.set(small, 4 + head.byteLength)
  body.set(data, 4 + head.byteLength + small.byteLength)
  return body
}
