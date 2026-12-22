// Instala a voz pela linha de comando, pelo mesmo caminho do botão em Ajustes > Voz.
// O instalador (scripts\instalar.ps1) chama este script com o servidor desligado.
// Com a voz já instalada, só põe os programas dela em dia com o voz/uv.lock.
import { createApp } from '../server/app'
import { loadConfig } from '../server/config'
import { readNdjson } from '../server/llm/ndjson'
import { findUv, syncVoicePrograms } from '../server/voz/instalar'
import { STT_LABELS, type Settings, type VoiceInstallEvent, type VoiceStatus } from '../shared/types'

const config = loadConfig()
const app = createApp(config)
const origin = `http://127.0.0.1:${config.port}`

async function call(method: 'GET' | 'POST', path: string): Promise<Response> {
  const headers = { host: `127.0.0.1:${config.port}`, origin }
  const init: RequestInit =
    method === 'POST' ? { method, headers: { ...headers, 'content-type': 'application/json' }, body: '{}' } : { method, headers }
  const res = await app.fetch(new Request(`${origin}${path}`, init))
  if (!res) throw new Error(`${path} não respondeu`)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? `${path} respondeu ${res.status}`)
  }
  return res
}

// Uma linha por etapa; o percentual vai sendo reescrito na mesma linha.
let current = ''
function show(text: string, percent: number | null) {
  if (text !== current) {
    if (current) process.stdout.write('\n')
    current = text
  }
  process.stdout.write(percent === null ? `\r${text}` : `\r${text}: ${percent}%`)
}

let code = 0
try {
  const status = (await (await call('GET', '/api/voz')).json()) as VoiceStatus
  if (status.missing.length === 0) {
    const uv = findUv()
    console.log('A voz já está instalada.')
    if (uv) await syncVoicePrograms(uv, config.voiceDir, status.gpu, new AbortController().signal)
  } else {
    let done: VoiceStatus | null = null
    const res = await call('POST', '/api/voz/instalar')
    if (!res.body) throw new Error('a instalação não respondeu')
    for await (const event of readNdjson<VoiceInstallEvent>(res.body)) {
      if (event.type === 'etapa') show(event.texto, event.percent)
      else if (event.type === 'error') throw new Error(event.message)
      else if (event.type === 'done') done = event.status
    }
    if (current) process.stdout.write('\n')
    if (!done) throw new Error('a instalação parou no meio')
    if (done.missing.length) throw new Error(`ainda falta: ${done.missing.join(', ')}`)
    const settings = (await (await call('GET', '/api/settings')).json()) as Settings
    console.log(`Voz instalada. Reconhecimento de fala escolhido: ${STT_LABELS[settings.voice.stt]}.`)
  }
} catch (error) {
  if (current) process.stdout.write('\n')
  console.error(`A voz não foi instalada. ${error instanceof Error ? error.message : String(error)}`)
  code = 1
} finally {
  app.close()
}
process.exit(code)
