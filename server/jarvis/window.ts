import type { ChatMessage } from '../llm/ollama'

/** Estimativa conservadora para português: menos caracteres por token do que em inglês. */
export const CHARS_PER_TOKEN = 3

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN) + 4
}

export function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const half = Math.max(50, Math.floor((maxChars - 40) / 2))
  return `${text.slice(0, half)}\n\n[… trecho omitido …]\n\n${text.slice(-half)}`
}

/**
 * Monta o que vai para o modelo: o prompt do sistema e as falas mais recentes que
 * cabem no contexto, deixando espaço para a resposta. A última fala sempre entra.
 * O que sai da janela continua representado no dossiê.
 */
export function buildWindow(
  system: string,
  history: ChatMessage[],
  numCtx: number,
  reserve: number,
): { messages: ChatMessage[]; dropped: number } {
  const budget = Math.max(256, numCtx - reserve - estimateTokens(system))
  const kept: ChatMessage[] = []
  let used = 0
  let index = history.length - 1

  if (index >= 0) {
    const last = history[index] as ChatMessage
    const cost = estimateTokens(last.content)
    if (cost > budget) {
      kept.unshift({ ...last, content: truncateMiddle(last.content, Math.max(400, (budget - 20) * CHARS_PER_TOKEN)) })
      used = budget
    } else {
      kept.unshift(last)
      used = cost
    }
    index--
  }
  for (; index >= 0; index--) {
    const message = history[index] as ChatMessage
    const cost = estimateTokens(message.content)
    if (used + cost > budget) break
    kept.unshift(message)
    used += cost
  }
  return { messages: [{ role: 'system', content: system }, ...kept], dropped: index + 1 }
}
