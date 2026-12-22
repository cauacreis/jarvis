// Gera public/icone.ico, o ícone do atalho do Windows, a partir do mesmo desenho
// de public/icone.svg: quadrado grafite de cantos redondos com o ponto âmbar.
// Rode com `bun scripts/gerar-icone.ts` se o desenho mudar.
import { crc32, deflateSync } from 'node:zlib'
import { join } from 'node:path'

const GRAPHITE = [0x19, 0x19, 0x1b]
const AMBER = [0xe8, 0xa3, 0x3d]
const SIZES = [256, 48, 32, 16]
const SAMPLES = 4

function inRoundedSquare(u: number, v: number): boolean {
  if (u < 0 || v < 0 || u > 32 || v > 32) return false
  const dx = Math.max(Math.abs(u - 16) - 8, 0)
  const dy = Math.max(Math.abs(v - 16) - 8, 0)
  return dx * dx + dy * dy <= 64
}

function inDot(u: number, v: number): boolean {
  return (u - 16) ** 2 + (v - 16) ** 2 <= 25
}

function render(size: number): Uint8Array {
  const scale = size / 32
  const rgba = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let square = 0
      let dot = 0
      for (let i = 0; i < SAMPLES; i++) {
        for (let j = 0; j < SAMPLES; j++) {
          const u = (x + (i + 0.5) / SAMPLES) / scale
          const v = (y + (j + 0.5) / SAMPLES) / scale
          if (inRoundedSquare(u, v)) square++
          if (inDot(u, v)) dot++
        }
      }
      const at = (y * size + x) * 4
      if (!square) continue
      for (let c = 0; c < 3; c++) {
        rgba[at + c] = Math.round((dot * AMBER[c]! + (square - dot) * GRAPHITE[c]!) / square)
      }
      rgba[at + 3] = Math.round((square / (SAMPLES * SAMPLES)) * 255)
    }
  }
  return rgba
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
  return Buffer.concat([head, data, crc])
}

function png(size: number): Buffer {
  const rgba = render(size)
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    raw.set(rgba.subarray(y * size * 4, (y + 1) * size * 4), y * (size * 4 + 1) + 1)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array()),
  ])
}

const images = SIZES.map(png)
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(images.length, 4)
let offset = 6 + 16 * images.length
const entries = images.map((image, i) => {
  const size = SIZES[i]!
  const entry = Buffer.alloc(16)
  entry[0] = size === 256 ? 0 : size
  entry[1] = size === 256 ? 0 : size
  entry.writeUInt16LE(1, 4)
  entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(image.length, 8)
  entry.writeUInt32LE(offset, 12)
  offset += image.length
  return entry
})
const out = join(import.meta.dir, '..', 'public', 'icone.ico')
await Bun.write(out, Buffer.concat([header, ...entries, ...images]))
console.log(`ícone gravado em ${out}`)
