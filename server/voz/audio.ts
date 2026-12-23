import { AUDIO_MIMES, AUDIO_PEAKS, LIMITS, type AudioMime } from '../../shared/types'
import { HttpError } from '../http'

// O áudio de uma mensagem chega num corpo só: 4 bytes com o tamanho do cabeçalho, o cabeçalho
// em JSON, o som em 16 kHz para transcrever e o arquivo para guardar. Quem abre o arquivo e
// reduz o som é o navegador, que já entende todos os formatos: o servidor não precisa de um
// decodificador.

export interface AudioUpload {
  mime: AudioMime
  durationMs: number
  peaks: number[]
  /** PCM de 16 bits, 16 kHz, mono. */
  pcm: Uint8Array
  file: Uint8Array
}

const BYTES_PER_SECOND = 32_000
const MAX_HEADER = 4096
const MIN_MS = 300
const MAX_PCM = (LIMITS.audioSeconds + 1) * BYTES_PER_SECOND
export const AUDIO_UPLOAD_LIMIT = 4 + MAX_HEADER + MAX_PCM + LIMITS.audioBytes

export function parseAudioUpload(body: Uint8Array): AudioUpload {
  const invalid = () => new HttpError(400, 'Não consegui ler esse áudio.')
  if (body.byteLength < 4) throw invalid()
  const headerSize = new DataView(body.buffer, body.byteOffset, 4).getUint32(0, true)
  if (headerSize > MAX_HEADER || 4 + headerSize > body.byteLength) throw invalid()
  let header: Record<string, unknown>
  try {
    header = JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + headerSize))) as Record<string, unknown>
  } catch {
    throw invalid()
  }
  const { mime, durationMs, pcmBytes, peaks } = header ?? {}
  if (!(AUDIO_MIMES as readonly unknown[]).includes(mime)) throw invalid()
  if (typeof pcmBytes !== 'number' || !Number.isInteger(pcmBytes) || pcmBytes <= 0 || pcmBytes % 2) throw invalid()
  if (typeof durationMs !== 'number' || !Number.isInteger(durationMs)) throw invalid()
  if (durationMs < MIN_MS) throw new HttpError(400, 'O áudio ficou curto demais.')
  if (durationMs > LIMITS.audioSeconds * 1000 + 1000 || pcmBytes > MAX_PCM) {
    throw new HttpError(413, `O áudio passa de ${LIMITS.audioSeconds / 60} minutos.`)
  }
  // A duração anunciada tem de bater com o som que veio.
  if (Math.abs(durationMs - (pcmBytes / BYTES_PER_SECOND) * 1000) > 1500) throw invalid()
  if (!Array.isArray(peaks) || peaks.length > AUDIO_PEAKS || !peaks.every((p) => Number.isInteger(p) && p >= 0 && p <= 100)) throw invalid()
  const pcmStart = 4 + headerSize
  const file = body.subarray(pcmStart + pcmBytes)
  if (!file.byteLength) throw invalid()
  if (file.byteLength > LIMITS.audioBytes) throw new HttpError(413, 'O arquivo de áudio é grande demais.')
  return { mime: mime as AudioMime, durationMs, peaks: peaks as number[], pcm: body.slice(pcmStart, pcmStart + pcmBytes), file }
}
