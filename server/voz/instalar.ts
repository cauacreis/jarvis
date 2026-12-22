import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { STT_MODELS, STT_SIZES_MB, type SttModel, type VoiceInstallEvent } from '../../shared/types'
import { KOKORO_FILES, type VoicePaths } from './servico'

// Instala a voz: os programas (uv sync), a voz sintetizada (Kokoro, do GitHub) e o
// reconhecimento de fala (Whisper, do Hugging Face). Só baixa na instalação; depois
// tudo roda sem rede. No fim mede este computador e escolhe o reconhecimento.

const KOKORO_URL = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/'
const KOKORO_SHA256: Record<(typeof KOKORO_FILES)[number], string> = {
  'kokoro-v1.0.onnx': '7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5',
  'voices-v1.0.bin': 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d',
}
/** Erro com texto para a tela: sem isto a rota mostraria só "Algo deu errado". */
function failure(message: string): Error {
  return Object.assign(new Error(message), { userMessage: message })
}

/** O reconhecimento mais preciso que transcreve a frase de teste em até este tempo é o escolhido. */
const STT_BUDGET_SECONDS = 2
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

export function installedStt(paths: VoicePaths): SttModel[] {
  return STT_MODELS.filter((m) => existsSync(join(paths.models, `whisper-${m}`, 'model.bin')))
}

function folderSize(dir: string): number {
  let total = 0
  if (!existsSync(dir)) return 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    try {
      total += entry.isDirectory() ? folderSize(full) : statSync(full).size
    } catch {
      // arquivo sumiu no meio da contagem
    }
  }
  return total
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

async function* download(url: string, dest: string, sha256: string, what: string, signal: AbortSignal): AsyncGenerator<VoiceInstallEvent> {
  const part = `${dest}.part`
  const label = `Baixando ${what}`
  const offline = () => failure(`Não consegui baixar ${what}. Confira a internet e tente de novo.`)
  let res: Response
  try {
    res = await fetch(url, { signal, redirect: 'follow' })
  } catch (error) {
    if (signal.aborted) throw error
    throw offline()
  }
  if (!res.ok || !res.body) throw failure(`Não consegui baixar ${what} (erro ${res.status}).`)
  const total = Number(res.headers.get('content-length')) || 0
  const hash = createHash('sha256')
  const writer = Bun.file(part).writer()
  let done = 0
  let lastPercent = -1
  try {
    for await (const chunk of res.body) {
      hash.update(chunk)
      writer.write(chunk)
      done += chunk.byteLength
      const percent = total ? Math.floor((done / total) * 100) : null
      if (percent !== null && percent !== lastPercent) {
        lastPercent = percent
        yield { type: 'etapa', texto: label, percent }
      }
    }
    await writer.end()
  } catch (error) {
    await Promise.resolve(writer.end()).catch(() => {})
    rmSync(part, { force: true })
    if (signal.aborted) throw error
    throw offline()
  }
  if (hash.digest('hex') !== sha256) {
    rmSync(part, { force: true })
    throw failure(`Não consegui conferir ${what}: o arquivo chegou diferente do esperado. Tente de novo.`)
  }
  renameSync(part, dest)
}

interface MeasureReport {
  voz: { fator: number }
  stt: { modelo: SttModel; dispositivo: string; segundos: number; texto: string; acertou: boolean }[]
}

/** O mais preciso que cabe no tempo; se nenhum couber, o mais rápido. */
export function chooseStt(report: MeasureReport['stt']): SttModel | null {
  const usable = report.filter((r) => r.texto.trim())
  const inBudget = usable.filter((r) => r.segundos <= STT_BUDGET_SECONDS)
  const order = (m: SttModel) => STT_MODELS.indexOf(m)
  const best = inBudget.sort((a, b) => order(a.modelo) - order(b.modelo))[0]
  if (best) return best.modelo
  return usable.sort((a, b) => a.segundos - b.segundos)[0]?.modelo ?? null
}

export async function* installVoice(opts: {
  paths: VoicePaths
  gpu: boolean
  signal: AbortSignal
  onChosen: (stt: SttModel, report: MeasureReport) => void
}): AsyncGenerator<VoiceInstallEvent> {
  const { paths, signal } = opts
  const uv = findUv()
  if (!uv) throw failure(UV_MISSING)

  yield { type: 'etapa', texto: 'Instalando os programas da voz', percent: null }
  await syncVoicePrograms(uv, paths.dir, opts.gpu, signal)

  mkdirSync(paths.models, { recursive: true })
  for (const file of KOKORO_FILES) {
    const dest = join(paths.models, file)
    if (existsSync(dest)) continue
    yield* download(`${KOKORO_URL}${file}`, dest, KOKORO_SHA256[file], 'a voz', signal)
  }

  const wanted: SttModel[] = opts.gpu ? ['large-v3-turbo', 'small'] : ['small']
  for (const model of wanted) {
    const dir = join(paths.models, `whisper-${model}`)
    if (existsSync(join(dir, 'model.bin'))) continue
    const label = `Baixando o reconhecimento de fala (${STT_SIZES_MB[model]} MB)`
    yield { type: 'etapa', texto: label, percent: 0 }
    const proc = runProcess([paths.python, '-X', 'utf8', paths.script, '--modelos', paths.models, '--baixar', model], paths.dir, signal)
    let finished = false
    void proc.finally(() => (finished = true)).catch(() => {})
    let last = -1
    while (!finished) {
      await Bun.sleep(700)
      const percent = Math.min(99, Math.floor((folderSize(dir) / (STT_SIZES_MB[model] * 1024 * 1024)) * 100))
      if (percent !== last) {
        last = percent
        yield { type: 'etapa', texto: label, percent }
      }
    }
    const result = await proc
    if (result.code !== 0 || !existsSync(join(dir, 'model.bin'))) {
      throw failure(`Não consegui baixar o reconhecimento de fala: ${lastLines(result.err)}`)
    }
  }

  yield { type: 'etapa', texto: 'Medindo a voz neste computador', percent: null }
  const measured = await runProcess([paths.python, '-X', 'utf8', paths.script, '--modelos', paths.models, '--medir'], paths.dir, signal)
  if (measured.code !== 0) throw failure(`A voz foi instalada, mas o teste falhou: ${lastLines(measured.err)}`)
  const line = measured.out.trim().split(/\r?\n/).at(-1) ?? ''
  const report = JSON.parse(line) as MeasureReport
  const stt = chooseStt(report.stt)
  if (!stt) throw failure('A voz foi instalada, mas o reconhecimento de fala não entendeu a frase de teste.')
  opts.onChosen(stt, report)
}

/**
 * Põe os programas da voz em dia com o uv.lock. Com placa NVIDIA entram os pacotes
 * da GPU; sem eles, o uv tira esses pacotes, por isso o gpu tem de vir certo.
 */
export async function syncVoicePrograms(uv: string, dir: string, gpu: boolean, signal: AbortSignal): Promise<void> {
  const sync = await runProcess([uv, 'sync', '--frozen', ...(gpu ? ['--extra', 'gpu'] : [])], dir, signal)
  if (sync.code !== 0) throw failure(`Não consegui instalar os programas da voz: ${lastLines(sync.err)}`)
}

/** Apaga um download pela metade que tenha ficado para trás. */
export function cleanPartial(paths: VoicePaths) {
  if (!existsSync(paths.models)) return
  for (const name of readdirSync(paths.models)) {
    if (name.endsWith('.part')) rmSync(join(paths.models, name), { force: true })
  }
}
