import type { SpeedResult } from '../../shared/types'
import { errorMessage } from '../http'
import { isAbortError, type ChatMessage } from './modelo'
import type { Ollama } from './ollama'

// Teste de velocidade: carrega cada modelo, faz a mesma pergunta com um prompt do
// tamanho real e mede quanto demora para a primeira palavra e quantas palavras
// por segundo ele escreve neste computador.

/**
 * O que conta como ritmo bom. Ler é por volta de 4 palavras por segundo; a fala
 * do JARVIS é mais lenta que isso, mas a ligação precisa que ele comece logo.
 */
export const PACE = {
  textWordsPerSecond: 4,
  textFirstWordSeconds: 12,
  voiceWordsPerSecond: 5,
  voiceFirstWordSeconds: 4,
} as const

export const SPEED_QUESTION =
  'Quero abrir uma padaria pequena no meu bairro, com pouco dinheiro guardado. Qual é o primeiro ponto que você investigaria e por quê?'

/**
 * O teste entra numa conversa que já começou, como no uso: o Ollama reaproveita o que leu. Um
 * modelo como o Qwen3.5 só reaproveita se a pergunta continuar exatamente o que ele já tinha lido.
 */
const STARTED: ChatMessage[] = [
  { role: 'user', content: 'Oi.' },
  { role: 'assistant', content: 'Oi! Qual é a ideia?' },
]

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100

export function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
}

export function judge(result: Pick<SpeedResult, 'ok' | 'wordsPerSecond' | 'firstWordSeconds'>) {
  const wps = result.wordsPerSecond ?? 0
  const first = result.firstWordSeconds ?? Infinity
  return {
    goodForText: result.ok && wps >= PACE.textWordsPerSecond && first <= PACE.textFirstWordSeconds,
    goodForVoice: result.ok && wps >= PACE.voiceWordsPerSecond && first <= PACE.voiceFirstWordSeconds,
  }
}

export interface MeasureInput {
  model: string
  sizeGb: number
  numCtx: number
  system: string
  think: boolean | string | undefined
  options: Record<string, number>
  keepAlive: string
  signal: AbortSignal
}

function failed(input: MeasureInput, error: string): SpeedResult {
  return {
    model: input.model,
    ok: false,
    error,
    sizeGb: input.sizeGb,
    gpuShare: 0,
    loadSeconds: null,
    firstWordSeconds: null,
    wordsPerSecond: null,
    readTokensPerSecond: null,
    goodForText: false,
    goodForVoice: false,
  }
}

export async function measureModel(ollama: Ollama, input: MeasureInput): Promise<SpeedResult> {
  const started = performance.now()
  try {
    await ollama.load(input.model, input.numCtx, input.keepAlive)
  } catch (error) {
    if (isAbortError(error)) throw error
    return failed(input, errorMessage(error))
  }
  const loadSeconds = round1((performance.now() - started) / 1000)
  const running = (await ollama.ps()).find((m) => m.name === input.model)
  const gpuShare = running && running.size > 0 ? round2(Math.min(1, running.sizeVram / running.size)) : 0

  const chatOptions = { ...input.options, num_ctx: input.numCtx, seed: 7 }

  // Aquece: lê as instruções do sistema uma vez, como numa conversa em andamento,
  // em que o Ollama reaproveita essa leitura. Daí sai a velocidade de leitura.
  let readTokensPerSecond: number | null = null
  try {
    for await (const chunk of ollama.chat({
      model: input.model,
      messages: [{ role: 'system', content: input.system }, ...STARTED],
      think: input.think,
      options: { ...chatOptions, num_predict: 1 },
      keepAlive: input.keepAlive,
      signal: input.signal,
    })) {
      if (chunk.done && chunk.promptEvalCount && chunk.promptEvalDuration) {
        readTokensPerSecond = Math.round(chunk.promptEvalCount / (chunk.promptEvalDuration / 1e9))
      }
    }
  } catch (error) {
    if (isAbortError(error)) throw error
    return { ...failed(input, errorMessage(error)), loadSeconds, gpuShare }
  }

  const messages: ChatMessage[] = [
    { role: 'system', content: input.system },
    ...STARTED,
    { role: 'user', content: SPEED_QUESTION },
  ]
  const asked = performance.now()
  let firstWordAt: number | null = null
  let content = ''
  let evalDuration: number | null = null
  try {
    for await (const chunk of ollama.chat({
      model: input.model,
      messages,
      think: input.think,
      options: { ...chatOptions, num_predict: 120 },
      keepAlive: input.keepAlive,
      signal: input.signal,
    })) {
      if (chunk.content) {
        if (firstWordAt === null && /\S/.test(chunk.content)) firstWordAt = performance.now()
        content += chunk.content
      }
      if (chunk.done) evalDuration = chunk.evalDuration
    }
  } catch (error) {
    if (isAbortError(error)) throw error
    return { ...failed(input, errorMessage(error)), loadSeconds, gpuShare }
  }
  const words = countWords(content)
  const result: SpeedResult = {
    model: input.model,
    ok: words > 0,
    error: words > 0 ? null : 'O modelo não respondeu nada no teste.',
    sizeGb: input.sizeGb,
    gpuShare,
    loadSeconds,
    firstWordSeconds: firstWordAt === null ? null : round1((firstWordAt - asked) / 1000),
    wordsPerSecond: evalDuration ? round1(words / (evalDuration / 1e9)) : null,
    readTokensPerSecond,
    goodForText: false,
    goodForVoice: false,
  }
  return { ...result, ...judge(result) }
}

/**
 * O melhor modelo que roda num ritmo bom. A qualidade segue a ordem da tabela de
 * placas; um modelo fora da tabela só é recomendado se nenhum da tabela servir.
 */
export function recommend(results: SpeedResult[], rank: (model: string) => number): { model: string | null; reason: string } {
  const byQuality = (a: SpeedResult, b: SpeedResult) =>
    rank(a.model) - rank(b.model) || (b.wordsPerSecond ?? 0) - (a.wordsPerSecond ?? 0)
  const good = results.filter((r) => r.goodForText).sort(byQuality)
  const best = good[0]
  if (best) {
    return {
      model: best.model,
      reason: best.goodForVoice
        ? 'O melhor modelo que responde num ritmo bom aqui, também na ligação.'
        : 'O melhor modelo que responde num ritmo bom aqui. Na ligação ele demora um pouco para começar a falar.',
    }
  }
  const ran = results.filter((r) => r.ok).sort((a, b) => (b.wordsPerSecond ?? 0) - (a.wordsPerSecond ?? 0))
  const fastest = ran[0]
  if (fastest) {
    return {
      model: fastest.model,
      reason: 'Nenhum modelo ficou no ritmo bom neste computador. Este foi o mais rápido.',
    }
  }
  return { model: null, reason: 'Nenhum modelo rodou no teste. Confira se o Ollama está aberto e se há memória livre.' }
}
