import type { ChatMessage } from '../llm/modelo'

/** Estimativa conservadora para português: menos caracteres por token do que em inglês. */
export const CHARS_PER_TOKEN = 3

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN) + 4
}

/** Uma foto de 1280 de lado ocupa por volta disto na memória do modelo; a pequena, bem menos. */
const PHOTO_TOKENS = 1300
const SMALL_PHOTO_TOKENS = 320
/** Uma foto pequena, em base64, fica abaixo deste tanto de letras. */
const SMALL_PHOTO_CHARS = 90_000

/** O quanto uma mensagem ocupa, com o texto e as fotos. */
export function messageTokens(m: ChatMessage): number {
  const photos = (m.images ?? []).reduce((sum, i) => sum + (i.length < SMALL_PHOTO_CHARS ? SMALL_PHOTO_TOKENS : PHOTO_TOKENS), 0)
  return estimateTokens(m.content) + photos
}

export function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const half = Math.max(50, Math.floor((maxChars - 40) / 2))
  return `${text.slice(0, half)}\n\n[… trecho omitido …]\n\n${text.slice(-half)}`
}

const OLD_RESULT = '(resultado antigo, já usado)'

/** Depois de muitas ações, os resultados mais antigos dão lugar aos novos. */
export function dropOldResults(messages: ChatMessage[], budget: number) {
  let total = messages.reduce((sum, m) => sum + messageTokens(m), 0)
  for (const m of messages.filter((m) => m.role === 'tool').slice(0, -1)) {
    if (total <= budget) return
    if (m.content.length <= OLD_RESULT.length) continue
    total -= estimateTokens(m.content) - estimateTokens(OLD_RESULT)
    m.content = OLD_RESULT
  }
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
    const cost = messageTokens(last)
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
    const cost = messageTokens(message)
    if (used + cost > budget) break
    kept.unshift(message)
    used += cost
  }
  return { messages: [{ role: 'system', content: system }, ...kept], dropped: index + 1 }
}
