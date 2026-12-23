import { markRaw, reactive } from 'vue'
import { AUDIO_MIMES, AUDIO_PEAKS, LIMITS, type AudioEvent, type AudioMime } from '@shared/types'
import { api, streamUpload } from './api'

// Áudio na conversa: gravar no microfone ou abrir um arquivo. O navegador entende os formatos,
// reduz o som para 16 kHz e manda as duas versões ao servidor do próprio app, em 127.0.0.1: a
// reduzida para transcrever e a original para guardar.

/** Um áudio pronto para enviar. */
export interface Clip {
  file: Blob
  mime: AudioMime
  pcm: Int16Array<ArrayBuffer>
  durationMs: number
  peaks: number[]
  /** Endereço local, para ouvir antes de enviar. */
  url: string
  /** Nome do arquivo; gravação não tem. */
  name: string | null
  /** Já transcrito e guardado: só falta virar mensagem. */
  uploaded: { id: string; text: string } | null
}

const RATE = 16_000
const MAX_FILE_BYTES = 200 * 1024 * 1024
/** Acima disto, guarda-se a versão reduzida no lugar do arquivo. */
const KEEP_ORIGINAL_BYTES = 10 * 1024 * 1024
/** Arquivo menor que isto abre rápido, dure o que durar. */
const PROBE_BYTES = 2 * 1024 * 1024
const MIN_MS = 500
export const AUDIO_ACCEPT = 'audio/*,.ogg,.opus,.m4a,.mp3,.wav,.webm,.flac,.aac'

const MIME_ALIASES: Record<string, AudioMime> = {
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'video/mp4': 'audio/mp4',
  'video/webm': 'audio/webm',
  'audio/mp3': 'audio/mpeg',
  'audio/opus': 'audio/ogg',
  'audio/x-wav': 'audio/wav',
  'audio/vnd.wave': 'audio/wav',
  'audio/x-flac': 'audio/flac',
}
const MIME_BY_EXTENSION: Record<string, AudioMime> = {
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  webm: 'audio/webm',
  flac: 'audio/flac',
  aac: 'audio/aac',
}

function mimeOf(type: string, name: string | null): AudioMime | null {
  const plain = type.split(';')[0]?.trim().toLowerCase() ?? ''
  const known = AUDIO_MIMES.find((m) => m === plain) ?? MIME_ALIASES[plain]
  return known ?? MIME_BY_EXTENSION[name?.split('.').pop()?.toLowerCase() ?? ''] ?? null
}

export function looksLikeAudio(file: File): boolean {
  return file.type.startsWith('audio/') || mimeOf(file.type, file.name) !== null
}

/** O volume de cada trecho, de 0 a 100, na mesma escala da onda da ligação. */
function peaksOf(pcm: Int16Array): number[] {
  const step = pcm.length / AUDIO_PEAKS
  return Array.from({ length: AUDIO_PEAKS }, (_, i) => {
    const from = Math.floor(i * step)
    const to = Math.max(from + 1, Math.floor((i + 1) * step))
    let sum = 0
    for (let k = from; k < to; k++) sum += ((pcm[k] ?? 0) / 32768) ** 2
    const db = 10 * Math.log10(sum / (to - from) + 1e-9)
    return Math.round(Math.min(1, Math.max(0, (db + 60) / 48)) * 100)
  })
}

function wavOf(pcm: Int16Array<ArrayBuffer>): Blob {
  const header = new DataView(new ArrayBuffer(44))
  const ascii = (at: number, text: string) => [...text].forEach((c, i) => header.setUint8(at + i, c.charCodeAt(0)))
  ascii(0, 'RIFF')
  header.setUint32(4, 36 + pcm.byteLength, true)
  ascii(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, RATE, true)
  header.setUint32(28, RATE * 2, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  ascii(36, 'data')
  header.setUint32(40, pcm.byteLength, true)
  return new Blob([header.buffer, pcm], { type: 'audio/wav' })
}

const tooLong = `O áudio passa de ${LIMITS.audioSeconds / 60} minutos. Divida em partes para enviar.`

/** A duração que o arquivo declara, em segundos; null quando ele não diz. */
function declaredDuration(blob: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const probe = new Audio()
    const finish = (seconds: number | null) => {
      window.clearTimeout(timer)
      probe.onloadedmetadata = probe.onerror = null
      probe.removeAttribute('src')
      URL.revokeObjectURL(url)
      resolve(seconds)
    }
    const timer = window.setTimeout(() => finish(null), 3000)
    probe.preload = 'metadata'
    probe.onloadedmetadata = () => finish(Number.isFinite(probe.duration) ? probe.duration : null)
    probe.onerror = () => finish(null)
    probe.src = url
  })
}

export async function openClip(blob: Blob, name: string | null = null): Promise<Clip> {
  if (blob.size > MAX_FILE_BYTES) throw new Error('Esse arquivo é grande demais.')
  // Abrir horas de som gastaria a memória do computador só para recusar depois.
  if (blob.size > PROBE_BYTES && ((await declaredDuration(blob)) ?? 0) > LIMITS.audioSeconds) throw new Error(tooLong)
  let sound: AudioBuffer
  try {
    // Num contexto de 16 kHz, o navegador já entrega o som nessa taxa.
    sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await blob.arrayBuffer())
  } catch {
    throw new Error('Não consegui abrir esse áudio. Tente em MP3, M4A, OGG ou WAV.')
  }
  if (sound.duration > LIMITS.audioSeconds) throw new Error(tooLong)
  if (sound.duration * 1000 < MIN_MS) throw new Error('O áudio ficou curto demais.')
  const pcm = new Int16Array(sound.length)
  const channels = Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i))
  for (let i = 0; i < pcm.length; i++) {
    let sum = 0
    for (const channel of channels) sum += channel[i] as number
    pcm[i] = Math.round(Math.min(1, Math.max(-1, sum / channels.length)) * 32767)
  }
  let mime = mimeOf(blob.type, name)
  let file = blob
  if (!mime || blob.size > KEEP_ORIGINAL_BYTES || (mime === 'audio/wav' && blob.size > pcm.byteLength + 44)) {
    file = wavOf(pcm)
    mime = 'audio/wav'
  }
  return markRaw({
    file,
    mime,
    pcm,
    durationMs: Math.round(sound.duration * 1000),
    peaks: peaksOf(pcm),
    url: URL.createObjectURL(file.type === mime ? file : new Blob([file], { type: mime })),
    name,
    uploaded: null,
  })
}

/** O reconhecimento carrega enquanto a pessoa grava ou escolhe o arquivo, e o texto sai logo depois do envio. */
export function prepareListening() {
  void api.post('/api/voz/preparar', { falar: false }).catch(() => {})
}

/** Manda o áudio para transcrever e guardar; conta o andamento em porcentagem. */
export async function uploadClip(clip: Clip, onProgress: (percent: number) => void, signal: AbortSignal): Promise<{ id: string; text: string }> {
  const { mime, durationMs, peaks, pcm, file } = clip
  const header = new TextEncoder().encode(JSON.stringify({ mime, durationMs, peaks, pcmBytes: pcm.byteLength }))
  const size = new DataView(new ArrayBuffer(4))
  size.setUint32(0, header.byteLength, true)
  for await (const event of streamUpload<AudioEvent>('/api/audios', new Blob([size.buffer, header, pcm, file]), signal)) {
    if (event.type === 'progress') onProgress(event.percent)
    else if (event.type === 'error') throw new Error(event.message)
    else if (event.type === 'done') return event.audio
  }
  throw new Error('Não consegui transcrever esse áudio. Tente de novo.')
}

// Gravação

export const recording = reactive({
  /** A caixa de mensagem que está gravando. */
  key: null as string | null,
  phase: 'parada' as 'parada' | 'pedindo' | 'gravando' | 'fechando',
  startedAt: 0,
})
export const recordingMeter: { node: AnalyserNode | null } = { node: null }

let recorder: MediaRecorder | null = null
let microphone: MediaStream | null = null
let meterContext: AudioContext | null = null
let limitTimer: number | null = null

function release() {
  if (limitTimer) window.clearTimeout(limitTimer)
  limitTimer = null
  for (const track of microphone?.getTracks() ?? []) track.stop()
  microphone = null
  void meterContext?.close().catch(() => {})
  meterContext = null
  recordingMeter.node = null
  recorder = null
  Object.assign(recording, { key: null, phase: 'parada', startedAt: 0 })
}

/** Começa a gravar. onLimit é chamado se a gravação chegar ao tempo máximo. */
export async function startRecording(key: string, onLimit: () => void) {
  if (recording.phase !== 'parada') return
  Object.assign(recording, { key, phase: 'pedindo', startedAt: Date.now() })
  prepareListening()
  try {
    microphone = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    })
  } catch (error) {
    release()
    const denied = error instanceof DOMException && error.name === 'NotAllowedError'
    throw new Error(
      denied
        ? 'O navegador não liberou o microfone. Libere o microfone para este endereço e tente de novo.'
        : 'Não encontrei um microfone neste computador.',
    )
  }
  // A pessoa desistiu enquanto o navegador pedia o microfone.
  if (recording.key !== key) {
    release()
    return
  }
  meterContext = new AudioContext()
  recordingMeter.node = meterContext.createAnalyser()
  recordingMeter.node.fftSize = 512
  meterContext.createMediaStreamSource(microphone).connect(recordingMeter.node)
  const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m))
  recorder = new MediaRecorder(microphone, { mimeType, audioBitsPerSecond: 32_000 })
  recorder.start()
  Object.assign(recording, { phase: 'gravando', startedAt: Date.now() })
  limitTimer = window.setTimeout(onLimit, LIMITS.audioSeconds * 1000 - 500)
}

export function cancelRecording() {
  if (recorder && recorder.state !== 'inactive') recorder.stop()
  release()
}

/** Fecha a gravação e devolve o áudio, pronto para ouvir ou enviar. */
export async function finishRecording(): Promise<Clip | null> {
  const active = recorder
  if (!active || recording.phase !== 'gravando') {
    cancelRecording()
    return null
  }
  recording.phase = 'fechando'
  const blob = await new Promise<Blob>((resolve) => {
    const parts: Blob[] = []
    active.ondataavailable = (event) => parts.push(event.data)
    active.onstop = () => resolve(new Blob(parts, { type: active.mimeType }))
    active.stop()
  })
  release()
  return openClip(blob)
}

// Tocar: um áudio por vez na tela inteira.

const urls = new Map<string, string>()

/** O som de uma mensagem que acabou de ser enviada já está aqui: não precisa buscar. */
export function rememberAudio(messageId: string, url: string) {
  urls.set(messageId, url)
}

export async function audioUrl(messageId: string): Promise<string> {
  const known = urls.get(messageId)
  if (known) return known
  const res = await fetch(`/api/messages/${messageId}/audio`)
  if (!res.ok) throw new Error('Não encontrei esse áudio.')
  const url = URL.createObjectURL(await res.blob())
  urls.set(messageId, url)
  return url
}

let playing: HTMLAudioElement | null = null

export async function playOnly(audio: HTMLAudioElement) {
  if (playing && playing !== audio) playing.pause()
  playing = audio
  await audio.play()
}

export function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
