import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { SttModel, VoiceState } from '../../shared/types'
import { decodeJson, encodeFrame, encodeJson, FrameReader, splitSpeech } from './protocolo'

// O processo Python que ouve e fala (voz/servico.py). Sobe na primeira ligação,
// fica carregado enquanto houver ligação e desce depois de um tempo parado, para
// devolver a memória.

export type VoiceEvent =
  | {
      ev: 'pronto'
      stt: SttModel
      dispositivo: 'cpu' | 'cuda'
      vozes: string[]
      parciais: boolean
      segundosCarga: number
      segundosTranscricaoVazia: number
    }
  | { ev: 'fala_inicio'; durante_voz: boolean }
  | { ev: 'fala_pausa' }
  | { ev: 'fala_aberta' }
  | { ev: 'fala_fim'; segundosFala: number }
  | { ev: 'parcial'; texto: string }
  | { ev: 'final'; texto: string; segundosFala: number; segundosTranscricao: number }
  | { ev: 'descartado'; motivo: 'curta' | 'ruido'; texto?: string }
  | { ev: 'voz_inicio'; id: number; taxa: number; segundos: number; gasto: number }
  | { ev: 'voz_fim'; id: number }
  | { ev: 'voz_erro'; id: number; mensagem: string }
  | { ev: 'erro'; mensagem: string; fatal?: boolean }
  | { ev: 'audio'; id: number; pcm: Uint8Array }
  | { ev: 'saiu'; codigo: number | null }

export interface VoicePaths {
  dir: string
  models: string
  python: string
  script: string
}

export function voicePaths(dir: string): VoicePaths {
  return {
    dir,
    models: join(dir, 'modelos'),
    python: process.platform === 'win32' ? join(dir, '.venv', 'Scripts', 'python.exe') : join(dir, '.venv', 'bin', 'python'),
    script: join(dir, 'servico.py'),
  }
}

export const KOKORO_FILES = ['kokoro-v1.0.onnx', 'voices-v1.0.bin'] as const

/** O que falta para a voz funcionar com este modelo de reconhecimento. */
export function missingParts(paths: VoicePaths, stt: SttModel): string[] {
  const missing: string[] = []
  if (!existsSync(paths.python)) missing.push('programas')
  if (KOKORO_FILES.some((f) => !existsSync(join(paths.models, f)))) missing.push('voz')
  if (!existsSync(join(paths.models, `whisper-${stt}`, 'model.bin'))) missing.push('reconhecimento')
  return missing
}

type Listener = (event: VoiceEvent) => void

const IDLE_STOP_MS = 10 * 60_000
const START_TIMEOUT_MS = 180_000

export class VoiceService {
  private proc: ReturnType<typeof Bun.spawn> | null = null
  private starting: Promise<Extract<VoiceEvent, { ev: 'pronto' }>> | null = null
  private ready: Extract<VoiceEvent, { ev: 'pronto' }> | null = null
  private listeners = new Set<Listener>()
  private users = 0
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private stderrTail: string[] = []
  private runningStt: SttModel | null = null
  private lastError: string | null = null

  constructor(
    private readonly paths: VoicePaths,
    private readonly log: (message: string, error?: unknown) => void,
  ) {}

  state(): VoiceState {
    if (this.ready && this.proc) return 'pronto'
    if (this.starting) return 'iniciando'
    return this.lastError ? 'erro' : 'parado'
  }

  info() {
    return { state: this.state(), ready: this.ready, error: this.lastError }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(event: VoiceEvent) {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch (error) {
        this.log('falha num ouvinte da voz', error)
      }
    }
  }

  /** Marca uma ligação em uso; a voz não desce enquanto houver alguma. */
  acquire() {
    this.users++
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  release() {
    this.users = Math.max(0, this.users - 1)
    if (this.users > 0) return
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => this.stop(), IDLE_STOP_MS)
  }

  start(stt: SttModel): Promise<Extract<VoiceEvent, { ev: 'pronto' }>> {
    if (this.ready && this.proc && this.runningStt === stt) return Promise.resolve(this.ready)
    if (this.starting && this.runningStt === stt) return this.starting
    if (this.proc) this.stop()
    const missing = missingParts(this.paths, stt)
    if (missing.length) return Promise.reject(new Error('A voz ainda não está instalada.'))

    this.lastError = null
    this.runningStt = stt
    this.stderrTail = []
    const proc = Bun.spawn(
      [this.paths.python, '-I', '-X', 'utf8', this.paths.script, '--modelos', this.paths.models, '--stt', stt],
      {
        cwd: this.paths.dir,
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', PYTHONUNBUFFERED: '1' },
      },
    )
    this.proc = proc

    const starting = new Promise<Extract<VoiceEvent, { ev: 'pronto' }>>((resolve, reject) => {
      const timer = setTimeout(() => {
        off()
        reject(new Error('A voz demorou demais para começar.'))
        this.stop()
      }, START_TIMEOUT_MS)
      const off = this.subscribe((event) => {
        if (event.ev === 'pronto') {
          clearTimeout(timer)
          off()
          resolve(event)
        } else if ((event.ev === 'erro' && event.fatal) || event.ev === 'saiu') {
          clearTimeout(timer)
          off()
          reject(new Error(event.ev === 'erro' ? event.mensagem : this.exitMessage()))
        }
      })
    })
    this.starting = starting
    starting.then(
      (ready) => {
        if (this.proc === proc) this.ready = ready
      },
      (error: unknown) => {
        if (this.proc === proc || !this.proc) this.lastError = error instanceof Error ? error.message : String(error)
      },
    ).finally(() => {
      if (this.starting === starting) this.starting = null
    })

    void this.readStdout(proc)
    void this.readStderr(proc)
    void proc.exited.then((code) => {
      if (this.proc !== proc) return
      this.proc = null
      this.ready = null
      if (code !== 0 && code !== null) this.log(`a voz parou (código ${code}): ${this.stderrTail.slice(-5).join(' | ')}`)
      this.emit({ ev: 'saiu', codigo: code })
    })
    return starting
  }

  private exitMessage() {
    const last = this.stderrTail.filter((l) => l.trim()).at(-1)
    return last ? `A voz parou ao começar: ${last.slice(0, 300)}` : 'A voz parou ao começar.'
  }

  private async readStdout(proc: ReturnType<typeof Bun.spawn>) {
    const reader = new FrameReader()
    try {
      for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
        for (const frame of reader.push(chunk)) {
          if (frame.kind === 'J') this.emit(decodeJson(frame.payload) as VoiceEvent)
          else if (frame.kind === 'P') this.emit({ ev: 'audio', ...splitSpeech(frame.payload) })
        }
      }
    } catch (error) {
      if (this.proc === proc) {
        this.log('falha lendo a voz', error)
        this.stop()
      }
    }
  }

  private async readStderr(proc: ReturnType<typeof Bun.spawn>) {
    const decoder = new TextDecoder()
    try {
      for await (const chunk of proc.stderr as ReadableStream<Uint8Array>) {
        for (const line of decoder.decode(chunk, { stream: true }).split(/\r?\n/)) {
          if (!line.trim()) continue
          this.stderrTail.push(line)
          if (this.stderrTail.length > 40) this.stderrTail.shift()
        }
      }
    } catch {
      // o processo saiu
    }
  }

  private write(bytes: Uint8Array) {
    const stdin = this.proc?.stdin
    if (!stdin || typeof stdin === 'number') return
    try {
      stdin.write(bytes)
      void stdin.flush()
    } catch (error) {
      this.log('falha escrevendo para a voz', error)
    }
  }

  send(command: Record<string, unknown>) {
    this.write(encodeJson(command))
  }

  sendAudio(pcm16k: Uint8Array) {
    if (this.ready) this.write(encodeFrame('A', pcm16k))
  }

  stop() {
    const proc = this.proc
    this.proc = null
    this.ready = null
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    if (!proc) return
    try {
      const stdin = proc.stdin
      if (stdin && typeof stdin !== 'number') {
        stdin.write(encodeJson({ cmd: 'sair' }))
        void stdin.end()
      }
    } catch {
      // já fechado
    }
    const killer = setTimeout(() => proc.kill(), 3000)
    void proc.exited.finally(() => clearTimeout(killer))
  }
}
