// Quadros entre o servidor e o serviço de voz (voz/servico.py): 1 byte de tipo,
// 4 bytes de tamanho (little-endian) e o conteúdo.
//   J  JSON: comandos e eventos
//   A  áudio do microfone: PCM 16 bits, 16 kHz, mono
//   T  um áudio inteiro para transcrever: 4 bytes com o número do pedido + PCM como no A
//   P  áudio da voz: 4 bytes com o número da frase + PCM 16 bits, 24 kHz, mono

export type FrameKind = 'J' | 'A' | 'P' | 'T'

export interface Frame {
  kind: FrameKind
  payload: Uint8Array
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const HEADER = 5
/** Um quadro maior que isso é sinal de fluxo corrompido, não de áudio. */
const MAX_FRAME = 64 * 1024 * 1024

export function encodeFrame(kind: FrameKind, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER + payload.byteLength)
  out[0] = kind.charCodeAt(0)
  new DataView(out.buffer).setUint32(1, payload.byteLength, true)
  out.set(payload, HEADER)
  return out
}

export function encodeJson(value: unknown): Uint8Array {
  return encodeFrame('J', encoder.encode(JSON.stringify(value)))
}

export function decodeJson(payload: Uint8Array): unknown {
  return JSON.parse(decoder.decode(payload))
}

/** Junta os pedaços que chegam do processo e devolve os quadros completos. */
export class FrameReader {
  private buffer = new Uint8Array(0)

  push(chunk: Uint8Array): Frame[] {
    const joined = new Uint8Array(this.buffer.byteLength + chunk.byteLength)
    joined.set(this.buffer)
    joined.set(chunk, this.buffer.byteLength)
    const frames: Frame[] = []
    let offset = 0
    while (joined.byteLength - offset >= HEADER) {
      const kind = String.fromCharCode(joined[offset] as number)
      const size = new DataView(joined.buffer, joined.byteOffset + offset + 1, 4).getUint32(0, true)
      if (!'JAPT'.includes(kind) || size > MAX_FRAME) {
        throw new Error('Fluxo do serviço de voz corrompido.')
      }
      if (joined.byteLength - offset - HEADER < size) break
      frames.push({ kind: kind as FrameKind, payload: joined.slice(offset + HEADER, offset + HEADER + size) })
      offset += HEADER + size
    }
    this.buffer = joined.slice(offset)
    return frames
  }
}

/** Um número na frente do som: o da frase falada ou o do áudio a transcrever. */
export function numbered(id: number, pcm: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + pcm.byteLength)
  new DataView(out.buffer).setUint32(0, id, true)
  out.set(pcm, 4)
  return out
}

/** O áudio da voz vem com o número da frase nos 4 primeiros bytes. */
export function splitSpeech(payload: Uint8Array): { id: number; pcm: Uint8Array } {
  const id = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true)
  return { id, pcm: payload.slice(4) }
}
