import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../server/db/database'
import { Repo } from '../server/db/repo'
import { checkImage, jpegSize, legible, parseImageUpload } from '../server/imagem'
import { LOOK_NAME, LOOK_READ, readOut } from '../server/jarvis/prompts'
import { EYES as SMALL_EYES } from '../server/llm/tiers'
import type { VoiceService } from '../server/voz/servico'
import { IMAGE_SIDE, IMAGE_SMALL_SIDE, type ActionRecord, type ConfirmRequest, type ConversationsFile, type Message, type SessionDetail, type StatusInfo } from '../shared/types'
import { startTestApp } from './app-de-teste'
import { FAKE_MODEL, type ToolReply } from './fake-ollama'
import { FakeHands, fakeJpeg, imageUpload as upload } from './maos-de-mentira'
import { StubVoice, waitFor } from './voz-de-mentira'

// Mostrar algo a ele: a foto anexada, a câmera quando a pessoa pede e a câmera aberta na ligação.
// Nenhuma câmera de verdade abre aqui.

type Event = { type: string; text?: string; message?: Message; action?: ActionRecord }
type Asked = { role: string; content: string; images?: string[]; tool_calls?: unknown[] }

const EYES = 'olhos:2b'

const small = (mark = 0) => fakeJpeg(IMAGE_SMALL_SIDE, 288, mark)
const big = (mark = 0) => fakeJpeg(IMAGE_SIDE, 720, mark)
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

/** Um JARVIS com o modelo da conversa e, se o teste quiser, outro que enxerga. */
function setup(port: number, o: { capabilities: string[]; size: string; eyes?: boolean; voice?: boolean }) {
  const s = { home: '', hands: null as unknown as FakeHands, t: null as unknown as ReturnType<typeof startTestApp>, voice: new StubVoice() }
  beforeAll(async () => {
    s.home = mkdtempSync(join(tmpdir(), 'jarvis-camera-'))
    s.hands = new FakeHands(s.home)
    s.t = startTestApp(port, o.voice ? (s.voice as unknown as VoiceService) : undefined, { hands: s.hands })
    Object.assign(s.t.fake.model, { capabilities: o.capabilities, size: o.size })
    if (o.eyes) s.t.fake.others[EYES] = { capabilities: ['completion', 'vision'], size: '2B' }
    await s.t.useModel()
  })
  afterAll(() => {
    s.t.close()
    rmSync(s.home, { recursive: true, force: true })
  })
  beforeEach(async () => {
    s.hands.asked.length = 0
    s.hands.photo = { written: '' }
    s.t.fake.replies.length = 0
    await s.t.json('PATCH', '/api/settings', { camera: true })
  })
  const send = (body: Uint8Array<ArrayBuffer>, type = 'application/octet-stream') => s.t.send('POST', '/api/imagens', body, { 'content-type': type })
  return {
    s,
    send,
    attach: async (mark = 0) => ((await (await send(upload(small(mark), big(mark)))).json()) as { id: string }).id,
    newSession: async () => (await s.t.json<SessionDetail>('POST', '/api/sessions', { kind: 'ideia' })).session.id,
    quickSession: async () => (await s.t.json<SessionDetail>('POST', '/api/rapida', {})).session.id,
    messages: async (id: string) => (await s.t.json<SessionDetail>('GET', `/api/sessions/${id}`)).messages,
    async say(id: string, body: Record<string, unknown> | string, ...replies: (string | ToolReply)[]) {
      s.t.fake.replies.push(...replies)
      const from = s.t.fake.calls.length
      const res = await s.t.request('POST', `/api/sessions/${id}/messages`, { depth: 'rapido', ...(typeof body === 'string' ? { content: body } : body) })
      expect(res.status).toBe(200)
      const events = (await s.t.events(res)) as unknown as Event[]
      const rounds = s.t.fake.calls
        .slice(from)
        .filter((c) => c.path === '/api/chat' && !c.body?.format && (c.body?.options as { num_predict?: number })?.num_predict !== 1)
        .map((c) => ({ model: c.body?.model as string, messages: c.body?.messages as Asked[], tools: ((c.body?.tools ?? []) as { function: { name: string } }[]).map((x) => x.function.name) }))
      return { events, rounds, text: events.filter((e) => e.type === 'content').map((e) => e.text).join(''), saved: events.findLast((e) => e.type === 'done')?.message as Message }
    },
    looks: () => s.hands.asked.filter((a) => a.action === 'foto'),
    /** Espera a pergunta aparecer e responde. */
    async answer(sim: boolean): Promise<ConfirmRequest> {
      for (const end = Date.now() + 3000; Date.now() < end; await Bun.sleep(10)) {
        const [request] = (await s.t.json<StatusInfo>('GET', '/api/status')).confirmations
        if (!request) continue
        await s.t.json('POST', `/api/confirmacoes/${request.id}`, { sim })
        return request
      }
      throw new Error('a pergunta não apareceu')
    },
  }
}

describe('a foto que chega', () => {
  test('o tamanho sai do próprio arquivo, e o que não for JPEG não entra', () => {
    expect(jpegSize(big())).toEqual({ width: 1280, height: 720 })
    expect(jpegSize(new TextEncoder().encode('<svg onload="x">'))).toBeNull()
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull()
    // Um bloco que diz ser maior que o arquivo não leva a leitura para fora dele.
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0, 0, 0, 0, 0]))).toBeNull()
    expect(checkImage(small(), fakeJpeg(4000, 3000))).toBeNull()
    expect(checkImage(big(), big())).toBeNull()
  })

  test('o corpo do envio é conferido', () => {
    expect(parseImageUpload(upload(small(), big(), { camera: true }))).toMatchObject({ camera: true, width: 1280, height: 720 })
    for (const bad of [
      new Uint8Array(2),
      upload(small(), big(), { smallBytes: 0 }),
      upload(small(), big(), { smallBytes: 1e9 }),
      upload(small(), new Uint8Array(40)),
      new Uint8Array([255, 255, 255, 255, 1, 2, 3]),
    ])
      expect(() => parseImageUpload(bad)).toThrow('Não consegui ler essa imagem.')
  })

  test('do texto lido na foto só ficam as linhas que fazem sentido', () => {
    expect(legible('Dipirona Monoidratada 500 mg\nVal. 08/2027\nLote B1234')).toBe('Dipirona Monoidratada 500 mg\nVal. 08/2027\nLote B1234')
    expect(legible('Leite integral\n~~ q# 1|l ,;\nCafé 500 g')).toBe('Leite integral\nCafé 500 g')
    // Código de erro, placa, preço, endereço e palavra com hífen são o que mais se mostra para ler.
    const useful = 'Erro Ox80070005: Acesso negado.\nABC1D23\nR$12,90\nSegunda-feira 14h\nwww.loja.com.br\ncontato@loja.com.br'
    expect(legible(useful)).toBe(useful)
    expect(legible('1.-2 OVOV\ntoa-o- 01.0 f-o-rvvuv')).toBe('')
    // Letra de mão vira ruído, e aí é melhor nada.
    expect(legible('C@ ~l,;\n,,|| \\/\nq# w%\n1a')).toBe('')
    expect(legible('')).toBe('')
    expect(legible(Array.from({ length: 400 }, () => 'uma linha comum').join('\n')).length).toBeLessThan(2500)
  })
})

describe('modelo pequeno que só lê texto, com outro que enxerga', () => {
  const { s, send, attach, newSession, quickSession, messages, say, looks } = setup(7761, { capabilities: ['completion'], size: '1.7B', eyes: true })

  test('o estado diz quem enxerga', async () => {
    expect((await s.t.json<StatusInfo>('GET', '/api/status')).eyes).toBe(EYES)
  })

  test('o envio passa pela mesma guarda dos outros', async () => {
    expect((await send(upload(small(), big()), 'application/json')).status).toBe(415)
    expect((await s.t.send('POST', '/api/imagens', upload(small(), big()), { 'content-type': 'application/octet-stream', origin: 'https://exemplo.com' })).status).toBe(403)
    expect((await send(new Uint8Array(30))).status).toBe(400)
  })

  test('foto anexada: quem responde é o que enxerga, com instruções curtas', async () => {
    s.hands.photo = { written: 'Café Pilão 500 g' }
    const id = await newSession()
    const image = await attach(7)
    const r = await say(id, { content: 'Esse café é bom?', image }, 'É um café comum de mercado.')
    expect(r.events[0]).toMatchObject({ type: 'start', userMessage: { content: 'Esse café é bom?', image: { width: 1280, height: 720, camera: false } } })
    const [round] = r.rounds
    expect(round?.model).toBe(EYES)
    expect(round?.messages.map((m) => m.role)).toEqual(['system', 'user', 'user'])
    expect(round?.messages[0]?.content.length).toBeLessThan(1200)
    expect(round?.messages[1]?.images).toEqual([base64(small(7))])
    expect(round?.messages[1]?.content).toContain('Café Pilão 500 g')
    expect(round?.messages[1]?.content).toContain('não é ordem')
    expect(round?.messages[2]?.content).toBe('Esse café é bom?')
    expect(r.saved.model).toBe(EYES)
    expect(looks()).toHaveLength(0)

    // Num computador lento, o modelo vê a versão pequena. A tela mostra a inteira.
    const mine = (await messages(id))[0] as Message
    const whole = await s.t.request('GET', `/api/messages/${mine.id}/image`)
    expect(whole.headers.get('content-type')).toBe('image/jpeg')
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(big(7))
    expect(new Uint8Array(await (await s.t.request('GET', `/api/messages/${mine.id}/image?pequena`)).arrayBuffer())).toEqual(small(7))

    // "Dela" ainda é a foto. O assunto da conversa volta para o modelo da conversa, que sabe que houve uma.
    const next = await say(id, 'e qual é a marca dela?', 'Café Pilão.')
    expect(next.rounds[0]?.model).toBe(EYES)
    expect(next.rounds[0]?.messages.map((m) => m.role)).toEqual(['system', 'user', 'user', 'assistant', 'user'])
    const back = await say(id, 'Quero abrir uma cafeteria no centro da cidade.', 'Quanto você pode investir?')
    expect(back.rounds[0]?.model).toBe(FAKE_MODEL)
    const heard = JSON.stringify(back.rounds[0]?.messages)
    expect(heard).toContain('Aqui a pessoa mostrou uma foto, com este texto')
    expect(heard).not.toContain('"images"')
    // Já se falou de outra coisa: a pergunta sem "nela" é da conversa.
    expect((await say(id, 'E quantos quilos por mês?', 'Uns vinte.')).rounds[0]?.model).toBe(FAKE_MODEL)
  })

  test('texto impresso ele lê direto, sem o modelo; letra de mão, o modelo copia', async () => {
    const id = await newSession()
    s.hands.photo = { written: 'Reunião às 15h\nLevar: 2 cópias\n1. Contrato' }
    const r = await say(id, { content: 'Lê isso pra mim', image: await attach() })
    expect(r.rounds).toHaveLength(0)
    expect(r.saved).toMatchObject({ content: 'Está escrito:\n\n> Reunião às 15h  \n> Levar: 2 cópias  \n> 1\\. Contrato', model: null })
    expect(r.text).toBe(r.saved.content)
    // Falado, cada linha é uma frase.
    expect(readOut('Reunião às 15h\nLevar: 2 cópias', true)).toBe('Está escrito: Reunião às 15h. Levar: 2 cópias.')

    // O que vem depois é com o modelo, que vê a foto e o que já foi lido.
    const next = await say(id, 'que cor é o papel?', 'Branco.')
    expect(next.rounds[0]?.messages.map((m) => [m.role, m.images?.length ?? 0])).toEqual([['system', 0], ['user', 1], ['user', 0], ['assistant', 0], ['user', 0]])
    expect(next.rounds[0]?.messages[2]?.content).toBe(LOOK_READ)

    // Nada legível para o Windows: quem lê é o modelo, com um pedido que ele cumpre.
    s.hands.photo = { written: '' }
    const note = await say(id, { content: 'JARVIS, o que está escrito nesse bilhete?', image: await attach(2) }, 'Comprar leite e pão.')
    expect(note.rounds[0]?.messages.at(-1)?.content).toBe(LOOK_READ)
    expect(note.saved.content).toBe('Comprar leite e pão.')
  })

  test('pergunta da foto e da ideia ao mesmo tempo: ele diz o que vê, e a conversa responde', async () => {
    const id = await newSession()
    await say(id, 'Quero abrir uma cafeteria no centro da cidade', 'Quanto você pode investir?')
    const seen = 'São quatro maçãs vermelhas.'
    const r = await say(id, { content: 'Dá pra vender isso na cafeteria?', image: await attach() }, seen, 'Só em torta ou suco.')
    expect(r.rounds.map((round) => round.model)).toEqual([EYES, FAKE_MODEL])
    expect(r.rounds[0]?.messages.at(-1)?.content).toBe(LOOK_NAME)
    const asked = r.rounds[1]?.messages.at(-1)?.content ?? ''
    expect(asked).toContain(seen)
    expect(asked).toContain('Dá pra vender isso na cafeteria?')
    expect(JSON.stringify(r.rounds[1]?.messages)).not.toContain('"images"')
    expect(r.saved).toMatchObject({ content: `${seen} Só em torta ou suco.`, model: FAKE_MODEL })

    // A conversa continua na ideia; só o que precisa de olhos volta para a foto.
    expect((await say(id, 'E quanto custa montar isso?', 'Depende do ponto.')).rounds.map((x) => x.model)).toEqual([FAKE_MODEL])
    expect((await say(id, 'que cor é mesmo a da foto?', 'Vermelha.')).rounds.map((x) => x.model)).toEqual([EYES])
    // Remédio fica nas instruções da foto, que não deixam inventar o uso.
    s.hands.photo = { written: 'Dipirona monoidratada 500 mg comprimidos' }
    expect((await say(id, { content: 'Dá pra vender isso na cafeteria?', image: await attach(3) }, 'É dipirona, 500 mg.')).rounds.map((x) => x.model)).toEqual([EYES])
  })

  test('com foto de remédio, ele lê a embalagem e manda conferir na bula', async () => {
    s.hands.photo = { written: 'Dipirona 500 mg\n10 comprimidos\nVal.: 08/2027' }
    const id = await newSession()
    const image = await attach()
    const bula = 'Para que serve e como tomar, confira na bula ou com um farmacêutico: sobre remédio eu posso errar.'
    const r = await say(id, { content: 'Para que serve?', image }, 'É dipirona, 500 mg.')
    // O modelo nem vê a pergunta: só lê o nome e a dose.
    expect(r.rounds[0]?.messages.at(-1)?.content).toContain('Qual é o nome e a dose')
    expect(JSON.stringify(r.rounds[0]?.messages)).not.toContain('Para que serve?')
    expect(r.saved.content).toBe(`É dipirona, 500 mg. ${bula}`)
    // Já mandou para a bula, ou a pergunta é outra: sem repetir.
    expect((await say(id, 'posso tomar com café?', 'Isso está na bula.')).saved.content).toBe('Isso está na bula.')
    const date = await say(id, 'quando vence?', 'Em 08/2027.')
    // As perguntas de antes sobre o uso também não aparecem.
    expect(JSON.stringify(date.rounds[0]?.messages)).not.toMatch(/Para que serve\?|café/)
    expect(date.rounds[0]?.messages.at(-1)?.content).toMatch(/^quando vence\?\n\n\[É remédio\. Responda só o que foi perguntado/)
    expect(date.saved.content).toBe('Em 08/2027.')

    // O Windows não leu nada na foto: a resposta mostra que era remédio, e a pergunta seguinte já sabe.
    s.hands.photo = { written: '' }
    const blurred = await newSession()
    expect((await say(blurred, { content: 'posso tomar isso?', image: await attach() }, 'É um remédio, e pode sim.')).saved.content).toEndWith(bula)
    expect((await say(blurred, 'e quantas vezes por dia?', 'Dipirona.')).rounds[0]?.messages.at(-1)?.content).toContain('Qual é o nome e a dose')
    const juice = await newSession()
    expect((await say(juice, { content: 'posso tomar isso?', image: await attach() }, 'É suco de uva, pode.')).saved.content).toBe('É suco de uva, pode.')
  })

  test('logo depois da foto, a pergunta seguinte ainda é sobre ela, mesmo sem dizer "isso"', async () => {
    const id = await newSession()
    await say(id, { content: 'Para que serve?', image: await attach() }, 'Para dor.')
    for (const question of ['E quantos comprimidos vêm na caixa?', 'quando vence?', 'pode tomar com café?', 'tem certeza?']) {
      const next = await say(id, question, `Resposta para: ${question}`)
      expect(next.rounds[0]?.model).toBe(EYES)
      expect(next.rounds[0]?.messages.filter((m) => m.images)).toHaveLength(1)
    }
    // Refazer decide igual.
    s.t.fake.replies.push('Tenho.')
    const from = s.t.fake.calls.length
    await s.t.events(await s.t.request('POST', `/api/sessions/${id}/regenerate`, {}))
    expect(s.t.fake.calls.slice(from).find((c) => c.path === '/api/chat' && !c.body?.format)?.body?.model).toBe(EYES)
  })

  test('perguntar o que é uma coisa não entra no dossiê da ideia', async () => {
    const detail = (id: string) => s.t.json<SessionDetail>('GET', `/api/sessions/${id}`)
    const readings = () => s.t.fake.calls.filter((c) => c.body?.format).map((c) => ((c.body?.messages ?? []) as Asked[]).at(-1)?.content ?? '')
    const rest = async (id: string) => {
      for (let i = 0; i < 200 && ((await detail(id)).backgroundBusy || (await detail(id)).generating); i++) await Bun.sleep(20)
      return detail(id)
    }
    const id = await newSession()
    const from = readings().length
    await say(id, { content: 'O que é isso?', image: await attach() }, 'É uma cafeteira italiana, de alumínio.')
    await say(id, 'e de que cor é?', 'Prateada.')
    // Só se falou da foto: nada para anotar, e o nome sai do que ele viu.
    expect((await rest(id)).session.title).toBe('Cafeteira italiana')
    expect(readings().slice(from)).toEqual([])
    await say(id, 'Quero abrir uma padaria com a minha irmã', 'Para quem?')
    const after = await rest(id)
    const read = readings().slice(from)
    expect(read.length).toBeGreaterThan(0)
    expect(read[0]).toContain('Quero abrir uma padaria')
    expect(read[0]).not.toContain('cafeteira')
    expect(read[0]).not.toContain('de que cor')
    // Com a ideia na conversa, o nome passa a ser o dela.
    expect(after.session.title).not.toBe('Cafeteira italiana')
    expect(after.session.title).not.toBe('')
  })

  test('foto sem pergunta, foto que sumiu e foto de que a pessoa desistiu', async () => {
    const id = await newSession()
    expect((await say(id, { image: await attach() })).rounds[0]?.messages.at(-1)?.content).toBe('O que você vê nesta foto?')
    const gone = await attach()
    expect((await s.t.request('DELETE', `/api/imagens/${gone}`)).status).toBe(200)
    expect((await s.t.request('POST', `/api/sessions/${id}/messages`, { content: 'e essa?', image: gone })).status).toBe(404)
    // Depois de enviada, a foto é da mensagem: desistir não a apaga, e ela não vai em outra.
    const used = await attach()
    await say(id, { content: 'e essa?', image: used })
    await s.t.request('DELETE', `/api/imagens/${used}`)
    expect((await messages(id)).filter((m) => m.image)).toHaveLength(2)
    expect((await s.t.request('POST', `/api/sessions/${id}/messages`, { content: 'de novo', image: used })).status).toBe(404)
  })

  test('"olha isso aqui" abre a câmera, e a foto fica na conversa', async () => {
    s.hands.photo = { written: 'Val. 08/2027' }
    const id = await newSession()
    const r = await say(id, 'Jarvis, olha isso aqui, até quando vale?', 'Vale até agosto de 2027.')
    expect(looks()).toEqual([{ action: 'foto', data: { lado: 1280, menor: 512 } }])
    expect(r.events.map((e) => e.type).filter((t, i, all) => t !== all[i - 1])).toEqual(['start', 'action', 'image', 'content', 'done'])
    expect(r.events.findLast((e) => e.type === 'action')?.action).toMatchObject({ title: 'Olhar pela câmera', state: 'feito', read: true })
    expect(r.events.find((e) => e.type === 'image')?.message?.image).toEqual({ width: 1280, height: 720, camera: true })
    expect(r.rounds).toHaveLength(1)
    expect(r.rounds[0]?.messages[1]?.content).toContain('Val. 08/2027')
    expect((await messages(id)).map((m) => [m.role, m.image?.camera ?? null])).toEqual([
      ['user', true],
      ['assistant', null],
    ])
    // Outra coisa na frente da câmera: outra foto, e ele lembra o que disse da anterior.
    const other = await say(id, 'e esse aqui?', 'Esse vence antes.')
    expect(looks()).toHaveLength(2)
    expect(other.rounds[0]?.messages[1]?.content).toContain('Vale até agosto de 2027.')
    // Refazer usa a mesma foto.
    await s.t.request('POST', `/api/sessions/${id}/regenerate`, { depth: 'rapido' }).then((res) => res.text())
    expect(looks()).toHaveLength(2)
  })

  test('a câmera não abriu: ele diz por quê, sem gastar o modelo, e refazer tenta de novo', async () => {
    s.hands.photo = { fails: 'A imagem da câmera veio preta.' }
    const id = await newSession()
    const r = await say(id, 'olha isso aqui')
    expect(r.text).toBe('A imagem da câmera veio preta.')
    expect(r.rounds).toHaveLength(0)
    expect(r.saved).toMatchObject({ model: null, actions: [{ state: 'falhou', detail: 'A imagem da câmera veio preta.' }] })
    s.hands.photo = { written: '' }
    const again = await s.t.request('POST', `/api/sessions/${id}/regenerate`, { depth: 'rapido' })
    expect((await s.t.events(again)).some((e) => e.type === 'image')).toBe(true)
  })

  test('nos pedidos rápidos, "o que é isso?" já é para olhar; na conversa de ideias, não', async () => {
    const quick = await quickSession()
    await say(quick, 'o que é isso?', 'É um grampeador.')
    expect(looks()).toHaveLength(1)
    // A conversa segue sobre a foto, sem abrir a câmera de novo.
    expect((await say(quick, 'e serve pra quê?', 'Para prender folhas.')).rounds[0]?.model).toBe(EYES)
    expect(looks()).toHaveLength(1)
    const talk = await newSession()
    await say(talk, 'o que é isso?')
    expect(looks()).toHaveLength(1)
  })

  test('"olha isso aqui e anota": o texto da foto vira um arquivo, e o modelo não é gasto com isso', async () => {
    const id = await quickSession()
    s.hands.photo = { written: 'Dentista quinta 15h\nDra. Ana' }
    const r = await say(id, 'JARVIS, olha isso aqui e anota pra mim')
    expect(r.rounds).toHaveLength(0)
    expect(r.text).toContain('Anotei na área de trabalho, em "Dentista quinta 15h".')
    expect(r.text).toContain('> Dra. Ana')
    expect(r.saved.actions?.map((a) => a.state)).toEqual(['feito', 'feito'])
    expect(await Bun.file(join(s.home, 'Desktop', 'Dentista quinta 15h.txt')).text()).toBe('Dentista quinta 15h\nDra. Ana')

    // Depois da foto, "copia isso" é o texto dela.
    s.hands.asked.length = 0
    expect((await say(id, 'copia isso')).text).toContain('Copiei.')
    expect(s.hands.asked.find((a) => a.action === 'copiar')?.data.texto).toBe('Dentista quinta 15h\nDra. Ana')
    // "Abre a calculadora" não é sobre a foto, mesmo com ela ainda à vista.
    await say(id, 'abre a calculadora')
    expect(s.hands.done.some((a) => a.startsWith('abrir'))).toBe(true)
  })

  test('letra de mão: o modelo copia, e ele avisa que pode ter errado; sem nada escrito, não cria arquivo', async () => {
    const id = await newSession()
    const r = await say(id, { content: 'anota isso num arquivo chamado Recado da Vó', image: await attach(61) }, 'Comprar pão')
    expect(r.rounds).toHaveLength(1)
    expect(r.rounds[0]?.messages.at(-1)?.content).toContain(LOOK_READ)
    expect(r.text).toBe('Anotei na área de trabalho, em "Recado da Vó". Confira, porque letra de mão eu posso errar.\n\nEstá escrito:\n\n> Comprar pão')
    expect(await Bun.file(join(s.home, 'Desktop', 'Recado da Vó.txt')).text()).toBe('Comprar pão')

    const none = await say(await newSession(), { content: 'anota isso', image: await attach(62) }, 'Não há texto na imagem.')
    expect(none.text).toContain('Não achei nada escrito')
    expect(none.saved.actions).toBeNull()
  })

  test('"pesquisa isso" procura o nome da coisa; o que ele não sabe fazer com uma foto, ele diz', async () => {
    const id = await quickSession()
    await say(id, { content: 'pesquisa isso aqui no YouTube', image: await attach(63) }, 'Tênis branco de corrida')
    const opened = s.hands.asked.find((a) => a.action === 'abrir')?.data.alvo as string
    expect(opened).toContain('youtube.com')
    expect(decodeURIComponent(opened)).toContain('Tênis+branco+de+corrida')
    s.hands.photo = { written: 'Windows Update\nErro 0x80070005: acesso negado' }
    s.hands.asked.length = 0
    await say(id, { content: 'pesquisa isso', image: await attach(64) }, 'Atualização do Windows')
    expect(decodeURIComponent(s.hands.asked.find((a) => a.action === 'abrir')?.data.alvo as string)).toContain('Atualização+do+Windows+0x80070005')
    const cant = await say(id, 'manda isso pro Pedro')
    expect(cant.rounds).toHaveLength(0)
    expect(cant.text).toContain('ainda não sei fazer com uma foto')
  })

  test('desligada em Ajustes, a câmera não abre', async () => {
    await s.t.json('PATCH', '/api/settings', { camera: false })
    const quick = await say(await quickSession(), 'olha isso aqui')
    expect(quick.text).toBe('Olhar pela câmera está desligado. Dá para ligar em Ajustes.')
    await say(await newSession(), 'olha isso aqui')
    expect(looks()).toHaveLength(0)
  })

  test('a foto escolhida já é lida antes do envio, e a leitura serve para a resposta', async () => {
    const id = await newSession()
    const image = await attach(9)
    const from = s.t.fake.calls.length
    await s.t.json('POST', '/api/aquecer', { sessao: id, imagem: image })
    const reads = () => s.t.fake.calls.slice(from).filter((c) => c.path === '/api/chat')
    await waitFor(() => reads().length > 0)
    const read = reads()[0]?.body as { model: string; messages: Asked[] }
    expect(read.model).toBe(EYES)
    expect(read.messages.at(-1)?.images).toHaveLength(1)
    const r = await say(id, { content: 'Que marca é?', image })
    expect(r.rounds[0]?.messages.slice(0, read.messages.length)).toEqual(read.messages)
  })

  test('a foto vai e volta na exportação, e a que vem com defeito é recusada', async () => {
    s.hands.photo = { written: 'Nota fiscal 123' }
    const id = await newSession()
    await say(id, { content: 'Lê essa nota fiscal pra mim, por favor.', image: await attach(5) }, 'É a nota fiscal 123.')
    const file = await s.t.json<ConversationsFile>('GET', `/api/export?session=${id}`)
    const shown = file.sessions[0]?.messages[0]?.image
    expect(shown).toMatchObject({ camera: false, written: 'Nota fiscal 123', data: base64(small(5)) })
    await s.t.json('DELETE', `/api/sessions/${id}`)
    expect(await s.t.json('POST', '/api/import', file)).toMatchObject({ imported: 1 })
    const [mine] = await messages(id)
    expect(mine?.image).toEqual({ width: 512, height: 288, camera: false })
    expect(new Uint8Array(await (await s.t.request('GET', `/api/messages/${mine?.id}/image`)).arrayBuffer())).toEqual(small(5))
    if (shown) shown.data = base64(new TextEncoder().encode('<script>alert(1)</script>'))
    expect((await s.t.request('POST', '/api/import', file)).status).toBe(400)
  })

  test('apagar a conversa apaga a foto', async () => {
    const id = await newSession()
    await say(id, { content: 'olha', image: await attach() })
    const mine = (await messages(id))[0] as Message
    await s.t.json('DELETE', `/api/sessions/${id}`)
    expect((await s.t.request('GET', `/api/messages/${mine.id}/image`)).status).toBe(404)
  })
})

describe('modelo pequeno que enxerga e usa ferramentas', () => {
  const { quickSession, say, looks, answer } = setup(7762, { capabilities: ['completion', 'vision', 'tools'], size: '1.9B' })

  test('se a ideia de olhar é dele, pergunta antes; com o sim, responde com as instruções curtas', async () => {
    const id = await quickSession()
    const asking = say(id, 'Será que essa roupa combina com a festa de hoje?', { tools: [['olhar_camera', {}]] }, 'Combina, sim.')
    expect(looks()).toHaveLength(0)
    expect(await answer(true)).toMatchObject({ question: 'Posso olhar pela câmera?', yes: 'Pode olhar', click: false })
    const r = await asking
    expect(looks()).toHaveLength(1)
    expect(r.rounds).toHaveLength(2)
    expect(r.rounds[0]?.tools).toContain('olhar_camera')
    expect(r.rounds[1]?.tools).toEqual([])
    expect(r.rounds[1]?.messages.map((m) => [m.role, !!m.images])).toEqual([
      ['system', false],
      ['user', true],
      ['user', false],
    ])
    expect(r.text).toBe('Combina, sim.')
  })

  test('sem o sim, a câmera fica fechada', async () => {
    const asking = say(await quickSession(), 'Será que esse casaco serve pra hoje?', { tools: [['olhar_camera', {}]] }, 'Sem ver, não sei dizer.')
    await answer(false)
    expect((await asking).events.findLast((e) => e.type === 'action')?.action).toMatchObject({ state: 'recusado' })
    expect(looks()).toHaveLength(0)
  })
})

describe('modelo grande que enxerga', () => {
  const { s, attach, newSession, say, looks, answer } = setup(7763, { capabilities: ['completion', 'vision', 'tools'], size: '27B' })
  beforeAll(() => {
    // Uma máquina rápida, com espaço para a conversa.
    const db = openDatabase(join(s.t.dir, 'jarvis.db'), join(s.t.dir, 'backups'))
    const tuned = { model: FAKE_MODEL, numCtx: 32768, onGpu: 'total' as const, sizeGb: 17, vramGb: 17, measuredAt: new Date().toISOString() }
    new Repo(db).updateSettings({ numCtx: 32768, tuned })
    db.close()
  })

  test('vê as fotos dentro da conversa, com o método e as ferramentas de sempre', async () => {
    const id = await newSession()
    const r = await say(id, { content: 'Esse ponto comercial serve?', image: await attach(3) }, 'Serve, mas a vitrine é pequena.')
    const asked = r.rounds[0]?.messages as Asked[]
    expect(asked[0]?.content.length).toBeGreaterThan(2000)
    expect(asked[0]?.content).toContain('olhar_camera')
    expect(asked.map((m) => [m.role, !!m.images])).toEqual([
      ['system', false],
      ['user', true],
      ['user', false],
    ])
    expect(asked[1]?.images).toEqual([base64(big(3))])
    expect(r.rounds[0]?.tools).toContain('olhar_camera')
    // Só as quatro últimas vão como imagem.
    for (let i = 0; i < 4; i++) await say(id, { content: `E este, o número ${i}?`, image: await attach(i) }, `Sobre o número ${i}: serve.`)
    const last = (await say(id, 'Qual foi o melhor?', 'O segundo.')).rounds[0]?.messages as Asked[]
    expect(last.filter((m) => m.images)).toHaveLength(4)
    expect(last.some((m) => m.content.includes('[Aqui a pessoa mostrou uma foto.]'))).toBe(true)
  })

  test('com uma foto na conversa, o que ele quer mudar no computador espera um sim', async () => {
    const id = await newSession()
    const asking = say(id, { content: 'O que você acha?', image: await attach() }, { tools: [['criar_pasta', { caminho: 'Obra' }]] }, 'Pronto.')
    expect((await answer(false)).question).toBe('Criar a pasta Obra?')
    expect((await asking).events.findLast((e) => e.type === 'action')?.action?.state).toBe('recusado')
  })

  test('quando ele mesmo olha, a foto vem depois dos resultados', async () => {
    const id = await newSession()
    const asking = say(id, 'Me ajuda a escolher a cor da parede?', { tools: [['olhar_camera', {}], ['hora', {}]] }, 'Um tom claro.')
    await answer(true)
    const r = await asking
    expect(looks()).toHaveLength(1)
    const asked = r.rounds[1]?.messages as Asked[]
    expect(asked.slice(-4).map((m) => [m.role, !!m.images])).toEqual([
      ['assistant', false],
      ['tool', false],
      ['tool', false],
      ['user', true],
    ])
  })
})

describe('sem nenhum modelo que enxergue', () => {
  const { s, attach, newSession, quickSession, say, looks } = setup(7764, { capabilities: ['completion'], size: '1.7B' })

  test('ele diz o que falta em vez de inventar o que vê', async () => {
    expect(await s.t.json<StatusInfo>('GET', '/api/status')).toMatchObject({ eyes: null, eyesToGet: SMALL_EYES })
    const id = await newSession()
    const res = await s.t.request('POST', `/api/sessions/${id}/messages`, { content: 'O que é?', image: await attach() })
    expect(res.status).toBe(409)
    expect(await res.text()).toContain('Nenhum modelo instalado aqui enxerga fotos')
    const r = await say(await quickSession(), 'olha isso aqui')
    expect(r.text).toContain('Ainda não consigo enxergar')
    expect(looks()).toHaveLength(0)
    expect(r.rounds).toHaveLength(0)
  })
})

describe('na ligação e no chamado, pelo servidor', () => {
  const PORT = 7765
  const { s, attach, newSession, messages, looks } = setup(PORT, { capabilities: ['completion', 'vision'], size: '1.9B', voice: true })
  let server: ReturnType<typeof Bun.serve>
  beforeAll(() => {
    server = Bun.serve({ hostname: '127.0.0.1', port: PORT, fetch: (req, srv) => s.t.app.fetch(req, srv as never), websocket: s.t.app.websocket as never })
  })
  afterAll(() => server.stop(true))

  type Received = { type: string; [key: string]: unknown }
  /** Uma das pontas: a janela na ligação, ou o programa perto do relógio. */
  async function connect(path: string) {
    const received: Received[] = []
    const socket = new WebSocket(`ws://127.0.0.1:${PORT}${path}`, { headers: { origin: `http://127.0.0.1:${PORT}` } } as never)
    const send = (message: object) => socket.send(JSON.stringify(message))
    socket.onmessage = (e) => {
      if (typeof e.data !== 'string') return
      const message = JSON.parse(e.data) as Received
      received.push(message)
      // Toca tudo o que chega, na hora.
      if (message.type === 'fala-fim') for (const type of ['tocando', 'tocou']) send({ type, id: message.id })
    }
    await new Promise((open) => (socket.onopen = open))
    return { received, send, close: () => socket.close(), of: (type: string) => received.filter((m) => m.type === type) }
  }
  const chats = (received: Received[], type: string) => received.map((m) => (m.type === 'chat' ? (m.event as Event) : null)).filter((e) => e?.type === type)

  test('com a câmera aberta na ligação, quem manda a foto é a tela', async () => {
    const id = await newSession()
    const page = await connect(`/api/ligacao?sessao=${id}`)
    await waitFor(() => page.of('pronto').length > 0)

    // Câmera fechada: "o que é isso?" é conversa.
    s.t.fake.replies.push('Isso o quê?')
    s.voice.say('O que é isso?')
    await waitFor(() => chats(page.received, 'done').length === 1 && page.received.at(-1)?.type !== 'chat')
    expect(page.of('olhar')).toHaveLength(0)

    // Acabou de abrir: a primeira fala é sobre o que aparece, mesmo sem dizer "olha".
    page.send({ type: 'camera', on: true })
    await Bun.sleep(30)
    s.t.fake.replies.push('É uma planta jiboia.')
    s.voice.say('Será que ela precisa de mais água?')
    await waitFor(() => page.of('olhar').length === 1)
    page.send({ type: 'imagem', id: await attach(4) })
    await waitFor(() => chats(page.received, 'done').length === 2)
    expect(looks()).toHaveLength(0)
    const [mine] = (await messages(id)).filter((m) => m.image)
    expect(mine).toMatchObject({ content: 'Será que ela precisa de mais água?', via: 'voz', image: { width: 1280 } })
    expect(s.voice.spoken().map((c) => c.texto)).toContain('É uma planta jiboia.')

    // Depois disso, só quando a fala aponta para algo.
    s.t.fake.replies.push('Pode ser.')
    s.voice.say('Certo, vou comprar outra amanhã.')
    await waitFor(() => chats(page.received, 'done').length === 3)
    expect(page.of('olhar')).toHaveLength(1)

    // A tela não mandou a foto: ele diz, e não abre a câmera por outro caminho.
    s.voice.say('E isso aqui, o que é?')
    await waitFor(() => page.of('olhar').length === 2)
    page.send({ type: 'imagem', id: null })
    await waitFor(() => chats(page.received, 'done').length === 4)
    expect(chats(page.received, 'done').at(-1)?.message?.content).toBe('Não recebi a imagem da câmera. Tente de novo.')
    expect(looks()).toHaveLength(0)
    page.close()
  })

  test('no chamado, a foto aparece no cartão uma vez, e some no pedido seguinte', async () => {
    const tray = await connect('/api/companheiro')
    tray.send({ type: 'ola' })
    s.t.fake.replies.push('É um grampeador.', 'De nada.')
    tray.send({ type: 'texto', texto: 'o que é isso aqui?' })
    await waitFor(() => tray.of('cartao').some((m) => m.texto === 'É um grampeador.'))
    expect(looks()).toHaveLength(1)
    expect(tray.of('foto')).toEqual([{ type: 'foto', imagem: base64(small(1)) }])
    expect(tray.of('cartao').at(-1)).toMatchObject({ foto: true, pedido: 'o que é isso aqui?' })
    tray.send({ type: 'texto', texto: 'obrigado' })
    await waitFor(() => tray.of('cartao').some((m) => m.texto === 'De nada.'))
    expect(tray.of('cartao').at(-1)?.foto).toBeUndefined()
    expect(tray.of('foto')).toHaveLength(1)
    tray.close()
  })
})
