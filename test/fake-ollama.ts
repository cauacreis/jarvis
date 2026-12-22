// Um Ollama de mentira para os testes: responde rápido, previsível e registra o
// que recebeu. Mensagem com "devagar" gera uma resposta lenta, para testar o Parar; com
// "sem pressa", ele demora para dizer a primeira palavra.

interface Call {
  path: string
  body: Record<string, unknown> | null
}

export interface FakeOllama {
  url: string
  calls: Call[]
  /** Quantas gerações foram interrompidas pelo cliente. */
  aborted: () => number
  stop: () => void
}

export const FAKE_MODEL = 'fake:1b'

export const DOSSIER_REPLY = {
  titulo: 'Ideia de teste',
  etapa: 'destino',
  ideia: { texto: 'Um app de teste', fala: 1 },
  destino: { texto: '', fala: 1 },
  fatos: [
    { texto: 'Tem 6 meses de reserva', fala: 1 },
    { texto: 'Fato que só o JARVIS disse', fala: 2 },
  ],
  premissas: [],
  perguntas: [{ texto: 'Quanto pode investir?', fala: 2 }],
  caminhos: [{ texto: 'Caminho A', fala: 2, status: 'em-analise', motivo: '' }],
  decisoes: [],
  proximosPassos: [],
}

export const PROFILE_REPLY = {
  observacoes: [
    { tipo: 'pensamento', texto: 'Você decide com números na mesa', fala: 2 },
    { tipo: 'valores', texto: 'Observação que cita o JARVIS', fala: 1 },
  ],
}

const encoder = new TextEncoder()
const line = (value: unknown) => encoder.encode(`${JSON.stringify(value)}\n`)

function finalLine(content = '') {
  return {
    message: { role: 'assistant', content },
    done: true,
    done_reason: 'stop',
    prompt_eval_count: 42,
    eval_count: 7,
    prompt_eval_duration: 100_000_000,
    eval_duration: 500_000_000,
    load_duration: 1_000_000,
  }
}

export function startFakeOllama(port = 0): FakeOllama {
  const calls: Call[] = []
  let aborted = 0

  function chat(req: Request, body: Record<string, unknown>): Response {
    const messages = (body.messages as { role: string; content: string }[]) ?? []
    const last = messages.at(-1)?.content ?? ''
    if (body.format) {
      const properties = ((body.format as { properties?: object }).properties ?? {}) as object
      const reply = 'observacoes' in properties ? PROFILE_REPLY : DOSSIER_REPLY
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(line({ message: { role: 'assistant', content: JSON.stringify(reply) }, done: false }))
            controller.enqueue(line(finalLine()))
            controller.close()
          },
        }),
      )
    }
    const slow = last.includes('devagar')
    let cancelled = false
    return new Response(
      new ReadableStream({
        async start(controller) {
          if (body.think === true) controller.enqueue(line({ message: { role: 'assistant', content: '', thinking: 'Pensando no assunto. ' }, done: false }))
          if (last.includes('sem pressa')) await Bun.sleep(2500)
          const words = slow ? Array.from({ length: 120 }, () => 'palavra ') : ['Entendi. ', 'Qual é o ', 'seu destino?']
          for (const word of words) {
            if (cancelled || req.signal.aborted) {
              aborted++
              return
            }
            controller.enqueue(line({ message: { role: 'assistant', content: word }, done: false }))
            if (slow) await Bun.sleep(25)
          }
          controller.enqueue(line(finalLine()))
          controller.close()
        },
        cancel() {
          cancelled = true
        },
      }),
    )
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(req) {
      const url = new URL(req.url)
      const body = req.method === 'POST' ? ((await req.json().catch(() => ({}))) as Record<string, unknown>) : null
      calls.push({ path: url.pathname, body })
      switch (url.pathname) {
        case '/api/version':
          return Response.json({ version: '0.0.0-teste' })
        case '/api/tags':
          return Response.json({
            models: [{ name: FAKE_MODEL, size: 1_000_000_000, details: { family: 'qwen3', parameter_size: '1B', quantization_level: 'Q4_K_M' } }],
          })
        case '/api/show':
          if (body?.model !== FAKE_MODEL) return Response.json({ error: `model '${String(body?.model)}' not found` }, { status: 404 })
          return Response.json({
            capabilities: ['completion', 'thinking'],
            model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960 },
            details: { family: 'qwen3' },
          })
        case '/api/ps':
          return Response.json({ models: [] })
        case '/api/generate':
          return Response.json({ done: true })
        case '/api/chat':
          return chat(req, body ?? {})
      }
      return Response.json({ error: 'not found' }, { status: 404 })
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}`,
    calls,
    aborted: () => aborted,
    stop: () => void server.stop(true),
  }
}
