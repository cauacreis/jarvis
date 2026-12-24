import { join, resolve } from 'node:path'

export interface Config {
  port: number
  dataDir: string
  distDir: string
  /** Onde fica o serviço de voz (voz/), com os programas e os modelos. */
  voiceDir: string
  /** O programa que age no Windows e fica perto do relógio. */
  programExe: string
  /** Pastas que ele nem lê: os dados dele e o lugar onde os programas guardam senhas e sessões abertas. */
  closedFolders: string[]
  /** Pastas em que ele não muda nada: um erro ali quebra o Windows, um programa ou ele mesmo. */
  fixedFolders: string[]
  ollamaUrl: string
  /** Mantém o modelo carregado entre uma mensagem e outra. */
  keepAlive: string
  /** Num computador lento, quanto o dossiê espera depois da resposta: quem responde logo não paga por ele. */
  dossierDelayMs: number
  dev: boolean
  /** Origens extras aceitas: só o servidor do Vite, em desenvolvimento. */
  devOrigins: string[]
}

export const DEFAULT_PORT = 7700
export const ROOT = resolve(import.meta.dir, '..')
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

export function loadConfig(env: Record<string, string | undefined> = Bun.env): Config {
  const port = Number(env.JARVIS_PORT ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`JARVIS_PORT inválida: ${env.JARVIS_PORT}`)
  }
  const ollamaUrl = (env.OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '')
  // O Ollama precisa continuar local: só uma IA de fora, que a pessoa conecta e escolhe, tira a conversa daqui.
  if (!LOCAL_HOSTS.has(new URL(ollamaUrl).hostname)) {
    throw new Error('OLLAMA_URL precisa apontar para esta máquina (127.0.0.1)')
  }
  const dev = env.JARVIS_DEV === '1'
  const dataDir = resolve(env.JARVIS_DATA_DIR || join(ROOT, 'data'))
  const folders = (...names: string[]) => names.map((name) => env[name]).filter((path): path is string => !!path)
  return {
    port,
    dataDir,
    distDir: resolve(env.JARVIS_TELAS_DIR || join(ROOT, 'dist')),
    voiceDir: resolve(env.JARVIS_VOZ_DIR || join(ROOT, 'voz')),
    programExe: resolve(env.JARVIS_PROGRAMA || join(ROOT, 'programa', 'JARVIS.exe')),
    closedFolders: [dataDir, ...folders('APPDATA', 'LOCALAPPDATA')],
    fixedFolders: [ROOT, ...folders('SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData')],
    ollamaUrl,
    keepAlive: env.JARVIS_KEEP_ALIVE ?? '30m',
    dossierDelayMs: Number(env.JARVIS_ESPERA_DOSSIE_MS ?? 45_000) || 0,
    dev,
    devOrigins: dev ? ['http://127.0.0.1:5173', 'http://localhost:5173'] : [],
  }
}
