import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, type AppDeps } from '../server/app'
import { loadConfig } from '../server/config'
import { memoryKeys } from '../server/llm/chaves'
import type { VoiceService } from '../server/voz/servico'
import { FAKE_MODEL, startFakeOllama } from './fake-ollama'
import { noHands } from './maos-de-mentira'

// Um JARVIS inteiro para os testes: banco numa pasta temporária, Ollama falso e, se o teste
// pedir, uma voz de mentira.

export function startTestApp(port: number, voice?: Partial<VoiceService>, deps: AppDeps = {}) {
  const fake = startFakeOllama()
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-app-'))
  const base = `http://127.0.0.1:${port}`
  const config = loadConfig({
    JARVIS_PORT: String(port),
    JARVIS_DATA_DIR: dir,
    OLLAMA_URL: fake.url,
    JARVIS_VOZ_DIR: join(dir, 'voz-vazia'),
    JARVIS_ESPERA_DOSSIE_MS: '0',
  })
  const logs: string[] = []
  const app = createApp(config, (message) => void logs.push(message), {
    keys: memoryKeys(),
    // Sem isto, um teste abriria programas e mudaria o volume deste computador.
    hands: noHands,
    ...(voice ? { voice: voice as VoiceService } : {}),
    ...deps,
  })

  async function send(method: string, path: string, body?: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}): Promise<Response> {
    const res = await app.fetch(new Request(base + path, { method, headers: { host: `127.0.0.1:${port}`, origin: base, ...headers }, body }))
    if (!res) throw new Error(`${path} não respondeu`)
    return res
  }
  const request = (method: string, path: string, body?: unknown) =>
    body === undefined ? send(method, path) : send(method, path, JSON.stringify(body), { 'content-type': 'application/json' })

  async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await request(method, path, body)
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`)
    return (await res.json()) as T
  }

  return {
    app,
    fake,
    dir,
    /** O que o servidor registrou, sem os detalhes do erro. */
    logs,
    send,
    request,
    json,
    useModel: () => json('PATCH', '/api/settings', { model: FAKE_MODEL, userName: 'Cauã', setupDone: true }),
    async events(res: Response): Promise<{ type: string; [key: string]: unknown }[]> {
      const lines = (await res.text()).split('\n').filter(Boolean)
      return lines.map((l) => JSON.parse(l) as { type: string }).filter((e) => e.type !== 'ping')
    },
    /** A primeira instrução que o modelo recebeu na última resposta. */
    lastSystemPrompt(): string {
      const call = fake.calls.findLast((c) => c.path === '/api/chat' && !c.body?.format)
      return ((call?.body?.messages ?? []) as { content: string }[])[0]?.content ?? ''
    },
    close() {
      app.close()
      fake.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
