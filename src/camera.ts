import { markRaw, reactive } from 'vue'
import { IMAGE_SIDE, IMAGE_SMALL_SIDE } from '@shared/types'
import { api } from './api'

// Fotos na conversa: da câmera ou de um arquivo. O navegador refaz a imagem em dois tamanhos, o que
// a pessoa vê e o que um computador lento lê depressa. Refazer também tira o que vem escondido no
// arquivo, como o lugar da foto. Tudo vai para o servidor do próprio app, em 127.0.0.1.

/** Uma foto pronta para acompanhar uma mensagem. */
export interface Photo {
  /** Endereço local, para a tela mostrar na hora. */
  url: string
  width: number
  height: number
  camera: boolean
  /** Manda para o servidor uma vez só, e devolve o número da foto lá. Se falhar, dá para chamar de novo. */
  send: () => Promise<string>
  /** A pessoa desistiu dela. */
  drop: () => void
}

const MAX_FILE_BYTES = 60 * 1024 * 1024
const QUALITY = 0.86
export const IMAGE_ACCEPT = 'image/*'

export const looksLikeImage = (file: File) => file.type.startsWith('image/')

function draw(source: CanvasImageSource, width: number, height: number, side: number): HTMLCanvasElement {
  const scale = Math.min(1, side / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
  // JPEG não tem transparência: sem o fundo, o que é vazado sairia preto.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

function jpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Não consegui preparar a foto.'))), 'image/jpeg', QUALITY),
  )
}

async function photoFrom(source: CanvasImageSource, width: number, height: number, fromCamera: boolean): Promise<Photo> {
  const shown = draw(source, width, height, IMAGE_SIDE)
  const [big, small] = await Promise.all([jpeg(shown), jpeg(draw(shown, shown.width, shown.height, IMAGE_SMALL_SIDE))])
  const url = URL.createObjectURL(big)
  let sending: Promise<string> | null = null
  return markRaw({
    url,
    width: shown.width,
    height: shown.height,
    camera: fromCamera,
    send: () =>
      (sending ??= upload(small, big, fromCamera).catch((error: unknown) => {
        sending = null
        throw error
      })),
    drop: () => {
      URL.revokeObjectURL(url)
      void sending?.then((id) => api.delete(`/api/imagens/${id}`)).catch(() => {})
    },
  })
}

async function upload(small: Blob, big: Blob, fromCamera: boolean): Promise<string> {
  const header = new TextEncoder().encode(JSON.stringify({ camera: fromCamera, smallBytes: small.size }))
  const size = new DataView(new ArrayBuffer(4))
  size.setUint32(0, header.byteLength, true)
  return (await api.upload<{ id: string }>('/api/imagens', new Blob([size.buffer, header, small, big]))).id
}

export async function openPhoto(file: File): Promise<Photo> {
  if (file.size > MAX_FILE_BYTES) throw new Error('Essa imagem é grande demais.')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('Não consegui abrir essa imagem. Tente em JPG ou PNG.')
  }
  try {
    return await photoFrom(bitmap, bitmap.width, bitmap.height, false)
  } finally {
    bitmap.close()
  }
}

// Câmera: abre quando a pessoa pede e mostra o que está vendo. Uma de cada vez.

/** A câmera da ligação; as outras chaves são as caixas de mensagem. */
export const CALL_CAMERA = 'ligacao'

export const camera = reactive({
  /** Quem abriu a câmera. */
  key: null as string | null,
  phase: 'fechada' as 'fechada' | 'abrindo' | 'aberta',
})

let stream: MediaStream | null = null
let view: HTMLVideoElement | null = null
let onLost: (() => void) | null = null

/** A prévia na tela. É dela que a foto sai: o que a pessoa vê é o que vai. */
export function attachPreview(video: HTMLVideoElement | null) {
  view = video
  if (view) view.srcObject = stream
}

/** Abre a câmera. "lost" avisa se ela for desligada por fora, como ao tirar o cabo. */
export async function openCamera(key: string, lost?: () => void) {
  if (camera.key) closeCamera(camera.key)
  Object.assign(camera, { key, phase: 'abrindo' })
  let opened: MediaStream
  try {
    opened = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } })
  } catch (error) {
    if (camera.key === key) closeCamera(key)
    throw new Error(reason(error))
  }
  // A pessoa desistiu enquanto o navegador pedia a câmera.
  if (camera.key !== key) {
    for (const track of opened.getTracks()) track.stop()
    return
  }
  stream = opened
  onLost = lost ?? null
  stream.getVideoTracks()[0]?.addEventListener('ended', () => {
    const tell = onLost
    closeCamera(key)
    tell?.()
  })
  if (view) view.srcObject = stream
  camera.phase = 'aberta'
}

function reason(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError') return 'O navegador não liberou a câmera. Libere a câmera para este endereço e tente de novo.'
  if (name === 'NotReadableError') return 'Outro programa está usando a câmera. Feche-o e tente de novo.'
  return 'Não encontrei uma câmera neste computador.'
}

export function closeCamera(key: string) {
  if (camera.key !== key) return
  for (const track of stream?.getTracks() ?? []) track.stop()
  stream = null
  onLost = null
  if (view) view.srcObject = null
  Object.assign(camera, { key: null, phase: 'fechada' })
}

/** A imagem de agora. Logo depois de abrir, espera a primeira chegar. */
export async function snap(): Promise<Photo> {
  for (const end = Date.now() + 4000; !view?.videoWidth; await new Promise((resolve) => setTimeout(resolve, 50))) {
    if (Date.now() > end || camera.phase === 'fechada') throw new Error('A câmera não mandou nenhuma imagem.')
  }
  return photoFrom(view, view.videoWidth, view.videoHeight, true)
}

// Fotos já enviadas

const urls = new Map<string, string>()

/** A foto que acabou de sair daqui já está na tela: não precisa buscar. */
export function rememberPhoto(messageId: string, url: string) {
  urls.set(messageId, url)
}

export function photoUrl(messageId: string, small = false): string {
  return urls.get(messageId) ?? `/api/messages/${messageId}/image${small ? '?pequena' : ''}`
}
