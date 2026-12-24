import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { join } from 'node:path'
import { LIMITS, type Message, type SessionDetail } from '../shared/types'
import { AUDIO_UPLOAD_LIMIT } from '../server/voz/audio'
import type { VoiceService } from '../server/voz/servico'
import { startTestApp } from './app-de-teste'

/** O corpo que o navegador manda: tamanho do cabeçalho, cabeçalho, som em 16 kHz e o arquivo. */
function upload(seconds: number, file: Uint8Array, header: Record<string, unknown> = {}): Uint8Array<ArrayBuffer> {
  const pcm = new Uint8Array(Math.round(seconds * 16_000) * 2)
  const head = new TextEncoder().encode(
    JSON.stringify({ mime: 'audio/webm', durationMs: Math.round(seconds * 1000), pcmBytes: pcm.byteLength, peaks: [10, 80, 40], ...header }),
  )
  const body = new Uint8Array(4 + head.byteLength + pcm.byteLength + file.byteLength)
  new DataView(body.buffer).setUint32(0, head.byteLength, true)
  body.set(head, 4)
  body.set(pcm, 4 + head.byteLength)
  body.set(file, 4 + head.byteLength + pcm.byteLength)
  return body
}

describe('áudio na conversa', () => {
  let t: ReturnType<typeof startTestApp>
  let transcript = 'Quero abrir uma padaria com a minha irmã.'
  let volume = -14.2
  let heard = 0
  const prepared: string[] = []
  const sound = new Uint8Array([1, 2, 3, 4, 5, 250, 251])

  const voice = {
    missing: () => [] as string[],
    info: () => ({ state: 'pronto' as const, ready: null, error: null }),
    acquire() {},
    release() {},
    stop() {},
    wake: () => void prepared.push('acordar'),
    start: async (options: { speak?: boolean }) => void prepared.push(options.speak === false ? 'ouvir' : 'ouvir e falar'),
    async *transcribe(pcm: Uint8Array) {
      heard = pcm.byteLength
      yield { done: 0.4, text: null }
      if (transcript === 'quebra') throw new Error('detalhe interno')
      yield { done: 1, text: transcript, volume, speech: 0.41, voiced: 0 }
    },
  } as unknown as Partial<VoiceService>

  beforeAll(async () => {
    t = startTestApp(7792, voice)
    await t.useModel()
  })
  afterAll(() => t.close())

  const post = (body: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) =>
    t.send('POST', '/api/audios', body, { 'content-type': 'application/octet-stream', ...headers })
  const audios = () => {
    const db = new Database(join(t.dir, 'jarvis.db'), { readonly: true })
    try {
      return (db.query('SELECT COUNT(*) AS n FROM audios').get() as { n: number }).n
    } finally {
      db.close()
    }
  }

  test('ao começar a gravar, só o reconhecimento é preparado', async () => {
    await t.json('POST', '/api/voz/preparar', { falar: false })
    expect(prepared).toEqual(['acordar', 'ouvir'])
  })

  test('o áudio vira texto, a mensagem guarda os dois e o modelo sabe que foi falada', async () => {
    const steps = await t.events(await post(upload(2, sound)))
    expect(steps.map((e) => e.type)).toEqual(['progress', 'done'])
    expect(steps[0]).toMatchObject({ percent: 40 })
    expect(heard).toBe(64_000)
    const { id } = (steps[1] as unknown as { audio: { id: string } }).audio

    const { session } = await t.json<SessionDetail>('POST', '/api/sessions', { kind: 'ideia' })
    const reply = await t.events(await t.request('POST', `/api/sessions/${session.id}/messages`, { audio: id, depth: 'auto' }))
    expect((reply[0] as unknown as { userMessage: Message }).userMessage).toMatchObject({
      content: transcript,
      audio: { durationMs: 2000, peaks: [10, 80, 40] },
    })
    const { messages } = await t.json<SessionDetail>('GET', `/api/sessions/${session.id}`)
    expect(messages.map((m) => [m.role, m.audio !== null])).toEqual([['user', true], ['assistant', false]])
    const asked = t.fake.calls.findLast((c) => c.path === '/api/chat' && !c.body?.format)
    expect(((asked?.body?.messages ?? []) as { content: string }[]).at(-1)?.content).toContain('áudio transcrito')

    const played = await t.request('GET', `/api/messages/${messages[0]?.id}/audio`)
    expect(played.headers.get('content-type')).toBe('audio/webm')
    expect(new Uint8Array(await played.arrayBuffer())).toEqual(sound)
    expect((await t.request('GET', `/api/messages/${messages[1]?.id}/audio`)).status).toBe(404)
    // Cada áudio é de uma mensagem só.
    expect((await t.request('POST', `/api/sessions/${session.id}/messages`, { audio: id })).status).toBe(404)

    const markdown = await (await t.request('GET', `/api/sessions/${session.id}/export`)).text()
    expect(markdown).toContain('**1. Você** (áudio transcrito)')
    const copy = join(t.dir, 'copia.db')
    await Bun.write(copy, await (await t.request('GET', '/api/backup')).arrayBuffer())
    const backup = new Database(copy, { readonly: true })
    expect((backup.query('SELECT data FROM audios').get() as { data: Uint8Array }).data).toEqual(sound)
    backup.close()
    // Corrigir a transcrição não perde o som; apagar a conversa apaga.
    await t.events(await t.request('POST', `/api/sessions/${session.id}/edit-last`, { content: 'Quero abrir uma confeitaria.' }))
    expect((await t.json<SessionDetail>('GET', `/api/sessions/${session.id}`)).messages[0]).toMatchObject({
      content: 'Quero abrir uma confeitaria.',
      audio: { durationMs: 2000 },
    })
    expect(audios()).toBe(1)
    await t.json('DELETE', `/api/sessions/${session.id}`)
    expect(audios()).toBe(0)
  })

  test('sem fala ou com falha, avisa e não guarda nada', async () => {
    transcript = '  '
    expect(await t.events(await post(upload(4, sound)))).toContainEqual({ type: 'error', message: 'Ouvi o som, mas não entendi nenhuma palavra. Tente gravar de novo.' })
    // O registro explica a falha com números, sem som nem palavra.
    expect(t.logs.at(-1)).toBe('áudio sem texto: 4.0 s, 0 s de voz, volume -14.2 dB, certeza de fala 0.41')
    volume = -63
    expect(await t.events(await post(upload(1, sound)))).toContainEqual({ type: 'error', message: 'O áudio veio sem som. Confira o microfone e grave de novo.' })
    transcript = 'quebra'
    const failed = await t.events(await post(upload(1, sound)))
    // O detalhe técnico fica no registro, não na tela.
    expect(failed.at(-1)).toEqual({ type: 'error', message: 'Não consegui transcrever esse áudio. Tente de novo.' })
    expect(audios()).toBe(0)
  })

  test('ao sair, só some a conversa em que nada ficou', async () => {
    const create = async () => (await t.json<SessionDetail>('POST', '/api/sessions', { kind: 'ideia' })).session.id
    const leave = async (id: string) => (await t.json<{ ok: boolean }>('DELETE', `/api/sessions/${id}?vazia=1`)).ok
    const status = async (id: string) => (await t.request('GET', `/api/sessions/${id}`)).status

    const blank = await create()
    expect(await leave(blank)).toBe(true)
    expect(await status(blank)).toBe(404)
    expect(await leave(blank)).toBe(false)

    const named = await create()
    await t.json('PATCH', `/api/sessions/${named}`, { title: 'Padaria' })
    const noted = await create()
    await t.json('PATCH', `/api/sessions/${noted}/dossier`, { op: 'add', section: 'destination', text: 'Uma loja em um ano' })
    const spoken = await create()
    await t.events(await t.request('POST', `/api/sessions/${spoken}/messages`, { content: 'Oi', depth: 'rapido' }))
    const intro = (await t.json<SessionDetail>('POST', '/api/sessions', { kind: 'apresentacao' })).session.id
    for (const id of [named, noted, spoken, intro]) {
      expect(await leave(id)).toBe(false)
      expect(await status(id)).toBe(200)
    }
  })

  test('recusa o que não é um áudio válido', async () => {
    transcript = 'ok'
    const status = async (body: Uint8Array<ArrayBuffer>, headers?: Record<string, string>) => (await post(body, headers)).status
    expect(await status(upload(1, sound, { mime: 'text/html' }))).toBe(400)
    expect(await status(upload(0.1, sound))).toBe(400)
    expect(await status(upload(1, sound, { durationMs: 9000 }))).toBe(400)
    expect(await status(upload(1, sound, { peaks: ['<b>'] }))).toBe(400)
    expect(await status(upload(1, sound, { pcmBytes: 999_999 }))).toBe(400)
    expect(await status(upload(1, new Uint8Array(0)))).toBe(400)
    expect(await status(new Uint8Array([255, 255, 255, 255, 1]))).toBe(400)
    expect(await status(upload(1, sound, { durationMs: (LIMITS.audioSeconds + 5) * 1000 }))).toBe(413)
    expect(await status(upload(1, sound), { 'content-length': String(AUDIO_UPLOAD_LIMIT + 1) })).toBe(413)
    expect(await status(upload(1, sound), { origin: 'http://evil.example' })).toBe(403)
    expect(await status(upload(1, sound), { 'content-type': 'application/json' })).toBe(415)
    expect((await t.request('POST', '/api/sessions', { kind: 'ideia' })).status).toBe(201)
    expect(audios()).toBe(0)
  })

  test('sem a voz instalada, diz o que falta', async () => {
    const plain = startTestApp(7791)
    try {
      const res = await plain.send('POST', '/api/audios', upload(1, sound), { 'content-type': 'application/octet-stream' })
      expect(res.status).toBe(409)
      expect(((await res.json()) as { error: string }).error).toBe('A voz ainda não está instalada.')
    } finally {
      plain.close()
    }
  })
})
