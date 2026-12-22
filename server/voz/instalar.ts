import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { VoiceInstallEvent, VoiceName } from '../../shared/types'
import { markPrograms, type VoicePaths } from './servico'

// Instala a voz: os programas (uv sync), a voz sintetizada (Pocket TTS, da Kyutai) e o
// reconhecimento de fala (Parakeet, da NVIDIA), os dois do Hugging Face. Só baixa na
// instalação; depois tudo roda sem rede, e só com o processador. Cada arquivo tem versão
// e impressão digital fixas: o que chega diferente é recusado.

interface ModelFile {
  dest: string
  repo: string
  revision: string
  path: string
  sha256: string
  bytes: number
  /** O arquivo final, quando o baixado ainda passa por um preparo. */
  ready?: string
}

const PARAKEET = { repo: 'istupakov/parakeet-tdt-0.6b-v3-onnx', revision: '2b137ccbd5ba5421c1e1391a227af0ab94a9beb5' }
const POCKET = 'kyutai/pocket-tts-without-voice-cloning'

const HEARING: ModelFile[] = [
  {
    ...PARAKEET,
    path: 'encoder-model.int8.onnx',
    dest: 'parakeet/original-encoder-model.int8.onnx',
    ready: 'parakeet/encoder-model.int8.onnx',
    sha256: 'e8d4ad9e39f32d3fa75d7b688bd125fb9e4e471f84ef633254d8407982c80642',
    bytes: 636386400,
  },
  {
    ...PARAKEET,
    path: 'decoder_joint-model.int8.onnx',
    dest: 'parakeet/original-decoder_joint-model.int8.onnx',
    ready: 'parakeet/decoder_joint-model.int8.onnx',
    sha256: 'd72f8bc415771d70a03ce0bc5cb4d585ea1affb38d6c8177b44552915e5863b6',
    bytes: 23543873,
  },
  {
    ...PARAKEET,
    path: 'vocab.txt',
    dest: 'parakeet/vocab.txt',
    sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d',
    bytes: 93939,
  },
  {
    ...PARAKEET,
    path: 'config.json',
    dest: 'parakeet/config.json',
    sha256: 'eaab520009b972fb278a2ecdadb80661031aac7d14cda8b23b6a89eefe1ddd1c',
    bytes: 221,
  },
  {
    repo: 'onnx-community/silero-vad',
    revision: 'e71cae966052b992a7eca6b17738916ce0eca4ec',
    path: 'onnx/model.onnx',
    dest: 'silero-vad.onnx',
    sha256: 'a4a068cd6cf1ea8355b84327595838ca748ec29a25bc91fc82e6c299ccdc5808',
    bytes: 2243022,
  },
]

const VOICE_SHA256: Record<VoiceName, [sha256: string, bytes: number]> = {
  charles: ['26654297467c0a3541a37c8e64be9cbad7a78d86bc8f8b51e58874e7eecfd800', 6195000],
  javert: ['1c8cb25be8928811ab7632a0a915f88ef52d05447352ac5d9fee679b62715224', 6145848],
  stuart_bell: ['5a6ce1b11af8d644e81f0daae1a77b463316abd565468cb7424bd28172cd77e7', 5064504],
  george: ['8e37c8fd8839aab501bdc0c30c8e4d37996e62fb66c063d3e54c80c98b4b6ea5', 5900088],
  anna: ['6933387edee7aee630834fe2e8bd40a4bf73b5e364da997388fd5de1cb8f5b5d', 7620408],
  caro_davy: ['1c6ad7eb3746121912edda71d26e411f4a3150c0080c07147bccf07e84765df2', 5064504],
  azelma: ['8b26e719afe49fda3c6b1a23aa1e11e1c842c466ec83f83df016df2f12155270', 7178040],
  vera: ['8f802122e2970eb3ae7f193ba3b6604f8da3cc4d59f932e5b30a6fae995dfdeb', 6686520],
}

const SPEAKING: ModelFile[] = [
  {
    repo: POCKET,
    revision: '1e08e6a23401048648a9fdcfde2f89348215c2a7',
    path: 'languages/portuguese/model.safetensors',
    dest: 'pocket/model.safetensors',
    sha256: '28e20f32515ba8bd0eaec69671f11f8921414fcdc375aa072fa09f46cc1057c5',
    bytes: 219029196,
  },
  {
    repo: POCKET,
    revision: '4e1e0a3e611c51c0b4ed8174fc10f32a54644303',
    path: 'languages/portuguese/tokenizer.json',
    dest: 'pocket/tokenizer.json',
    sha256: 'b33e269f7f042a763080d71ba087d74d2f6759674b238a723c028e436b1a25ab',
    bytes: 247014,
  },
  ...Object.entries(VOICE_SHA256).map(([name, [sha256, bytes]]) => ({
    repo: POCKET,
    revision: 'a7056f505a4a8ca72d8b5fb1440071d6f1a35739',
    path: `languages/portuguese/embeddings/${name}.safetensors`,
    dest: `pocket/vozes/${name}.safetensors`,
    sha256,
    bytes,
  })),
]

/** Erro com texto para a tela: sem isto a rota mostraria só "Algo deu errado". */
function failure(message: string): Error {
  return Object.assign(new Error(message), { userMessage: message })
}

export const UV_MISSING = 'Falta o uv, que instala os programas da voz. Instale com "winget install astral-sh.uv" num terminal e tente de novo.'

export function findUv(): string | null {
  const candidates: string[] = []
  const onPath = Bun.which('uv')
  if (onPath) candidates.push(onPath)
  const exe = process.platform === 'win32' ? 'uv.exe' : 'uv'
  candidates.push(join(homedir(), '.local', 'bin', exe), join(homedir(), '.cargo', 'bin', exe))
  const local = process.env.LOCALAPPDATA
  const roaming = process.env.APPDATA
  if (local) candidates.push(join(local, 'Microsoft', 'WinGet', 'Links', exe))
  for (const base of [local && join(local, 'Programs', 'Python'), roaming && join(roaming, 'Python')]) {
    if (!base || !existsSync(base)) continue
    for (const dir of readdirSync(base)) candidates.push(join(base, dir, 'Scripts', exe))
  }
  return candidates.find((c) => existsSync(c)) ?? null
}

async function runProcess(cmd: string[], cwd: string, signal: AbortSignal): Promise<{ code: number; out: string; err: string }> {
  const proc = Bun.spawn(cmd, {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, HF_HUB_DISABLE_TELEMETRY: '1', HF_HUB_DISABLE_PROGRESS_BARS: '1', PYTHONUTF8: '1' },
  })
  const kill = () => proc.kill()
  signal.addEventListener('abort', kill, { once: true })
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  const code = await proc.exited
  signal.removeEventListener('abort', kill)
  if (signal.aborted) throw new DOMException('Instalação cancelada', 'AbortError')
  return { code, out, err }
}

function lastLines(text: string, n = 3) {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(-n)
    .join(' | ')
    .slice(0, 400)
}

/** Baixa os arquivos que faltam, com um progresso só para o conjunto. */
async function* downloadAll(files: ModelFile[], models: string, what: string, signal: AbortSignal): AsyncGenerator<VoiceInstallEvent> {
  const wanted = files.filter((f) => !existsSync(join(models, f.ready ?? f.dest)) && !existsSync(join(models, f.dest)))
  const total = wanted.reduce((n, f) => n + f.bytes, 0)
  const label = `Baixando ${what} (${Math.max(1, Math.round(total / 1e6))} MB)`
  let done = 0
  let lastPercent = -1
  for (const file of wanted) {
    const dest = join(models, file.dest)
    mkdirSync(dirname(dest), { recursive: true })
    for await (const bytes of download(file, dest, what, signal)) {
      done += bytes
      const percent = Math.min(100, Math.floor((done / total) * 100))
      if (percent !== lastPercent) {
        lastPercent = percent
        yield { type: 'etapa', texto: label, percent }
      }
    }
  }
}

async function* download(file: ModelFile, dest: string, what: string, signal: AbortSignal): AsyncGenerator<number> {
  const part = `${dest}.part`
  const offline = () => failure(`Não consegui baixar ${what}. Confira a internet e tente de novo.`)
  let res: Response
  try {
    res = await fetch(`https://huggingface.co/${file.repo}/resolve/${file.revision}/${file.path}`, { signal, redirect: 'follow' })
  } catch (error) {
    if (signal.aborted) throw error
    throw offline()
  }
  if (!res.ok || !res.body) throw failure(`Não consegui baixar ${what} (erro ${res.status}).`)
  const hash = createHash('sha256')
  const writer = Bun.file(part).writer()
  try {
    for await (const chunk of res.body) {
      hash.update(chunk)
      writer.write(chunk)
      yield chunk.byteLength
    }
    await writer.end()
  } catch (error) {
    await Promise.resolve(writer.end()).catch(() => {})
    rmSync(part, { force: true })
    if (signal.aborted) throw error
    throw offline()
  }
  if (hash.digest('hex') !== file.sha256) {
    rmSync(part, { force: true })
    throw failure(`Não consegui conferir ${what}: o arquivo chegou diferente do esperado. Tente de novo.`)
  }
  renameSync(part, dest)
}

interface MeasureReport {
  falar: { primeiroSom: number; fator: number }
  ouvir: { segundos: number; texto: string; acertou: boolean }
}

export async function* installVoice(opts: { paths: VoicePaths; signal: AbortSignal }): AsyncGenerator<VoiceInstallEvent> {
  const { paths, signal } = opts
  const uv = findUv()
  if (!uv) throw failure(UV_MISSING)
  const service = (mode: string) =>
    runProcess([paths.python, '-I', '-X', 'utf8', paths.script, '--modelos', paths.models, mode], paths.dir, signal)

  yield { type: 'etapa', texto: 'Instalando os programas da voz', percent: null }
  await syncVoicePrograms(uv, paths.dir, signal)

  mkdirSync(paths.models, { recursive: true })
  yield* downloadAll(SPEAKING, paths.models, 'a voz', signal)
  yield* downloadAll(HEARING, paths.models, 'o reconhecimento de fala', signal)

  yield { type: 'etapa', texto: 'Preparando o reconhecimento de fala', percent: null }
  const prepared = await service('--preparar')
  if (prepared.code !== 0) throw failure(`Não consegui preparar o reconhecimento de fala: ${lastLines(prepared.err)}`)

  yield { type: 'etapa', texto: 'Testando a voz neste computador', percent: null }
  const measured = await service('--medir')
  if (measured.code !== 0) throw failure(`A voz foi instalada, mas o teste falhou: ${lastLines(measured.err)}`)
  const report = JSON.parse(measured.out.trim().split(/\r?\n/).at(-1) ?? '') as MeasureReport
  if (!report.ouvir.texto.trim()) throw failure('A voz foi instalada, mas o reconhecimento de fala não entendeu a frase de teste.')
  // Só conta como pronta depois do teste.
  markPrograms(paths)
  removeOldEngines(paths)
}

/** Põe os programas da voz em dia com o uv.lock. */
export async function syncVoicePrograms(uv: string, dir: string, signal: AbortSignal): Promise<void> {
  const sync = () => runProcess([uv, 'sync', '--frozen'], dir, signal)
  let result = await sync()
  if (result.code !== 0 && existsSync(join(dir, '.venv'))) {
    // Um antivírus ou outro programa pode prender uma pasta antiga; o ambiente é descartável.
    rmSync(join(dir, '.venv'), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    result = await sync()
  }
  if (result.code !== 0) throw failure(`Não consegui instalar os programas da voz: ${lastLines(result.err)}`)
}

/** Os motores de voz de antes (Kokoro e Whisper) ocupavam quase 1 GB e não são mais usados. */
function removeOldEngines(paths: VoicePaths) {
  const old = ['kokoro-v1.0.onnx', 'voices-v1.0.bin', 'whisper-large-v3-turbo', 'whisper-small', 'whisper-base'].map((n) => join(paths.models, n))
  if (process.env.PROGRAMDATA) old.push(join(process.env.PROGRAMDATA, 'JARVIS', 'espeak-ng-data'))
  for (const path of old) {
    try {
      rmSync(path, { recursive: true, force: true })
    } catch {
      // em uso: fica para a próxima instalação
    }
  }
}

/** Apaga um download ou preparo pela metade que tenha ficado para trás. */
export function cleanPartial(paths: VoicePaths) {
  if (!existsSync(paths.models)) return
  for (const name of readdirSync(paths.models, { recursive: true, encoding: 'utf8' })) {
    if (/\.parte?$/.test(name)) rmSync(join(paths.models, name), { force: true })
  }
}
