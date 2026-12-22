import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { VOICES, type VoiceState } from '../../shared/types'
import { decodeJson, encodeFrame, encodeJson, FrameReader, splitSpeech } from './protocolo'

// O processo Python que ouve e fala (voz/servico.py). Sobe na primeira ligação,
// fica carregado enquanto houver ligação e desce depois de um tempo parado, para
// devolver a memória.

export type VoiceEvent =
  | { ev: 'pronto'; vozes: string[]; segundosCarga: number }
  | { ev: 'fala_inicio'; durante_voz: boolean }
  | { ev: 'fala_pausa' }
  | { ev: 'fala_aberta' }
  | { ev: 'fala_fim'; segundosFala: number }
  | { ev: 'parcial'; texto: string }
  | { ev: 'final'; texto: string; segundosFala: number; segundosTranscricao: number }
  | { ev: 'descartado'; motivo: 'curta' | 'ruido'; texto?: string }
  | { ev: 'voz_inicio'; id: number; taxa: number; gasto: number }
  | { ev: 'voz_fim'; id: number; segundos: number; gasto: number }
  | { ev: 'voz_erro'; id: number; mensagem: string }
  | { ev: 'erro'; mensagem: string; fatal?: boolean }
  /** Um pedaço da frase; ela acaba no voz_fim. */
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

/** Muda quando o voz/uv.lock muda: aí os programas precisam ser atualizados. */
function programsSignature(paths: VoicePaths): string {
  try {
    return createHash('sha256').update(readFileSync(join(paths.dir, 'uv.lock'), 'utf8').replace(/\r\n/g, '\n')).digest('hex')
  } catch {
    return 'sem-trava'
  }
}

const programsStamp = (paths: VoicePaths) => join(paths.dir, '.venv', '.jarvis-programas')

export function markPrograms(paths: VoicePaths) {
  writeFileSync(programsStamp(paths), programsSignature(paths))
}

function programsReady(paths: VoicePaths): boolean {
  try {
    return existsSync(paths.python) && readFileSync(programsStamp(paths), 'utf8') === programsSignature(paths)
  } catch {
    return false
  }
}

/** O que falta para a voz funcionar. */
export function missingParts(paths: VoicePaths): string[] {
  const has = (...parts: string[]) => existsSync(join(paths.models, ...parts))
  const missing: string[] = []
  if (!programsReady(paths)) missing.push('programas')
  if (!has('pocket', 'model.safetensors') || !has('pocket', 'tokenizer.json') || !VOICES.every((v) => has('pocket', 'vozes', `${v}.safetensors`))) {
    missing.push('voz')
  }
  if (
    !has('silero-vad.onnx') ||
    !['encoder-model.int8.onnx', 'decoder_joint-model.int8.onnx', 'vocab.txt', 'config.json'].every((f) => has('parakeet', f))
  ) {
    missing.push('reconhecimento')
  }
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

  start(): Promise<Extract<VoiceEvent, { ev: 'pronto' }>> {
    if (this.ready && this.proc) return Promise.resolve(this.ready)
    if (this.starting) return this.starting
    if (this.proc) this.stop()
    const missing = missingParts(this.paths)
    if (missing.length) return Promise.reject(new Error('A voz ainda não está instalada.'))

    this.lastError = null
    this.stderrTail = []
    const proc = Bun.spawn(
      [this.paths.python, '-I', '-X', 'utf8', this.paths.script, '--modelos', this.paths.models],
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
