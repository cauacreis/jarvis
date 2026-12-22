import { join, resolve } from 'node:path'

export interface Config {
  port: number
  dataDir: string
  distDir: string
  /** Onde fica o serviço de voz (voz/), com os programas e os modelos. */
  voiceDir: string
  ollamaUrl: string
  /** Mantém o modelo carregado entre uma mensagem e outra. */
  keepAlive: string
  /** Num computador lento, quanto o dossiê espera depois da resposta: quem responde logo não paga por ele. */
  dossierDelayMs: number
  dev: boolean
  /** Origens extras aceitas: só o servidor do Vite, em desenvolvimento. */
  devOrigins: string[]
}

const ROOT = resolve(import.meta.dir, '..')
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

export function loadConfig(env: Record<string, string | undefined> = Bun.env): Config {
  const port = Number(env.JARVIS_PORT ?? 7700)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`JARVIS_PORT inválida: ${env.JARVIS_PORT}`)
  }
  const ollamaUrl = (env.OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '')
  // O Ollama precisa continuar local: nenhuma conversa sai da máquina.
  if (!LOCAL_HOSTS.has(new URL(ollamaUrl).hostname)) {
    throw new Error('OLLAMA_URL precisa apontar para esta máquina (127.0.0.1)')
  }
  const dev = env.JARVIS_DEV === '1'
  return {
    port,
    dataDir: resolve(env.JARVIS_DATA_DIR || join(ROOT, 'data')),
    distDir: join(ROOT, 'dist'),
    voiceDir: resolve(env.JARVIS_VOZ_DIR || join(ROOT, 'voz')),
    ollamaUrl,
    keepAlive: env.JARVIS_KEEP_ALIVE ?? '30m',
    dossierDelayMs: Number(env.JARVIS_ESPERA_DOSSIE_MS ?? 45_000) || 0,
    dev,
    devOrigins: dev ? ['http://127.0.0.1:5173', 'http://localhost:5173'] : [],
  }
}
