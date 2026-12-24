import { IMAGE_SIDE, IMAGE_SMALL_SIDE, LIMITS } from '../shared/types'
import type { StoredImage } from './db/repo'
import { HttpError } from './http'

// A foto chega num corpo só: 4 bytes com o tamanho do cabeçalho, o cabeçalho em JSON, a versão
// pequena e a grande, as duas em JPEG. Quem reduz é o navegador ou o programa da bandeja: a foto
// passa por um desenho novo, e os dados escondidos nela, como o lugar em que foi tirada, ficam
// para trás.

export interface ImageUpload {
  camera: boolean
  width: number
  height: number
  small: Uint8Array
  data: Uint8Array
}

const MAX_HEADER = 1024
/** A versão pequena, de 512 de lado, fica em uns 40 KB. */
export const MAX_SMALL = 400 * 1024
export const IMAGE_UPLOAD_LIMIT = 4 + MAX_HEADER + MAX_SMALL + LIMITS.imageBytes

/** Largura e altura de um JPEG, lidas do próprio arquivo. Nulo se não for um. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 2; at + 9 < bytes.byteLength; ) {
    if (view.getUint8(at) !== 0xff) return null
    const mark = view.getUint8(at + 1)
    // Marcas de preenchimento, e as que não têm tamanho.
    if (mark === 0xff) {
      at++
      continue
    }
    if (mark === 0x01 || (mark >= 0xd0 && mark <= 0xd7)) {
      at += 2
      continue
    }
    // Fim, ou começo da imagem, sem ter dito o tamanho.
    if (mark === 0xd9 || mark === 0xda) return null
    // SOF: as marcas de C0 a CF, menos as que guardam tabelas.
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      const [height, width] = [view.getUint16(at + 5), view.getUint16(at + 7)]
      return width && height ? { width, height } : null
    }
    at += 2 + view.getUint16(at + 2)
  }
  return null
}

const fits = (size: { width: number; height: number } | null, side: number) => size !== null && Math.max(size.width, size.height) <= side

/** Confere as duas versões. O que não for um JPEG do tamanho combinado não entra. */
export function checkImage(small: Uint8Array, data: Uint8Array): { width: number; height: number } | null {
  const size = jpegSize(data)
  if (!fits(size, IMAGE_SIDE) || !fits(jpegSize(small), IMAGE_SMALL_SIDE)) return null
  return small.byteLength <= MAX_SMALL && data.byteLength <= LIMITS.imageBytes ? size : null
}

export function parseImageUpload(body: Uint8Array): ImageUpload {
  const invalid = () => new HttpError(400, 'Não consegui ler essa imagem.')
  if (body.byteLength < 4) throw invalid()
  const headerSize = new DataView(body.buffer, body.byteOffset, 4).getUint32(0, true)
  if (headerSize > MAX_HEADER || 4 + headerSize > body.byteLength) throw invalid()
  let header: Record<string, unknown>
  try {
    header = JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + headerSize))) as Record<string, unknown>
  } catch {
    throw invalid()
  }
  const smallBytes = header?.smallBytes
  if (typeof smallBytes !== 'number' || !Number.isInteger(smallBytes) || smallBytes <= 0) throw invalid()
  const start = 4 + headerSize
  const [small, data] = [body.slice(start, start + smallBytes), body.slice(start + smallBytes)]
  const size = checkImage(small, data)
  if (!size) throw invalid()
  return { camera: header.camera === true, ...size, small, data }
}

/** Uma palavra ("bem-vindo"), um número, um preço, uma data, ou um endereço na internet. */
const WORD =
  /^["'([]*(?:\p{L}{2,}(?:[-'’/]\p{L}+)*|(?:R\$)?\p{L}?\d+(?:[.,/:%-]\d+)*\p{L}{0,3}|[aeo]|\S+@[\p{L}\d-]+(?:\.\p{L}{2,})+|(?:https?:\/\/)?[\p{L}\d-]{2,}(?:\.\p{L}{2,})+(?:\/\S*)?)["')\].,;:!?%°ºª]*$/iu
/** Um código: "0x80070005", "ABC1D23", "KB-5034441". É o que mais interessa numa mensagem de erro. */
const CODE = /^["'([]*(?=(?:\D*\d){2})[\p{L}\d]+(?:[-/.][\p{L}\d]+)*["')\].,;:!?]*$/u
const makesSense = (word: string) => WORD.test(word) || CODE.test(word)
/** O maior texto de uma foto que vai para o modelo: uma página de papel. */
const MAX_WRITTEN = 2400

/**
 * O que o Windows leu na foto, sem as linhas que não fazem sentido. Impresso ele lê muito bem;
 * letra de mão vira ruído, e o ruído atrapalharia o modelo, que a lê melhor sozinho.
 */
export function legible(read: string): string {
  const lines = read.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim())
  const good = lines.filter((line) => {
    const words = line.split(' ').filter(Boolean)
    const good = words.filter(makesSense)
    const size = (list: string[]) => list.reduce((sum, w) => sum + w.length, 0)
    // Com duas palavras de verdade, a linha vale, mesmo que o resto tenha saído torto.
    return good.filter((w) => /\p{L}{5}/u.test(w)).length >= 2 || (words.length > 0 && size(good) / size(words) >= 0.7)
  })
  const text = good.join('\n')
  // Quase tudo ruído: o pouco que passou também não é de confiança.
  if (good.length < lines.filter(Boolean).length / 2 || text.replace(/[^\p{L}\p{N}]/gu, '').length < 3) return ''
  return text.length > MAX_WRITTEN ? `${text.slice(0, MAX_WRITTEN).trimEnd()} […]` : text
}

/** O que o programa da bandeja devolve de uma foto: as duas versões em base64 e o texto que o Windows leu nela. */
export interface CameraPhoto {
  imagem: string
  pequena: string
  texto: string
}

/** A foto da câmera, conferida e pronta para guardar. Nulo se veio com defeito. */
export function fromCamera(photo: CameraPhoto): StoredImage | null {
  const [small, data] = [photo.pequena, photo.imagem].map((b64) => new Uint8Array(Buffer.from(b64 ?? '', 'base64'))) as [Uint8Array, Uint8Array]
  const size = checkImage(small, data)
  return size && { camera: true, ...size, small, data, written: legible(photo.texto ?? '') }
}
