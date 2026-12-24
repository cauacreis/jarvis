// O que o motor da conversa espera de um modelo, venha ele do Ollama deste computador
// ou de uma IA de fora conectada pela pessoa.

/** Erro vindo do modelo, com uma mensagem que pode ir para a tela. */
export class ModelError extends Error {
  constructor(
    readonly userMessage: string,
    readonly status: number | null = null,
    /** Quem responde pelo modelo não está no ar: Ollama fechado ou sem internet. */
    readonly unavailable = false,
  ) {
    super(userMessage)
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    !!error && typeof error === 'object' && 'name' in error && (error.name === 'AbortError' || error.name === 'TimeoutError')
  )
}

/** Uma ação que o modelo pode pedir. */
export interface ToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface ToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  thinking?: string | null
  toolCalls?: ToolCall[]
  /** Numa mensagem "tool": a que pedido ela responde. */
  toolCallId?: string
  toolName?: string
  /** Fotos em JPEG que vão com a mensagem, em base64. */
  images?: string[]
  /** A resposta como a IA mandou. Algumas só continuam se receberem de volta tudo igual. */
  raw?: unknown
}

export interface ChatRequest {
  model: string
  messages: ChatMessage[]
  think?: boolean | string
  format?: unknown
  tools?: ToolSpec[]
  options?: Record<string, unknown>
  keepAlive?: string
  signal?: AbortSignal
}

export interface ChatChunk {
  thinking: string
  content: string
  toolCalls?: ToolCall[]
  done: boolean
  doneReason: string | null
  promptEvalCount: number | null
  evalCount: number | null
  /** Durações em nanossegundos, só na última linha e só do Ollama. */
  promptEvalDuration: number | null
  evalDuration: number | null
  loadDuration: number | null
  /** Na última linha, o que devolver em ChatMessage.raw se houver ações a fazer. */
  raw?: unknown
}

export interface ModelDetails {
  capabilities: string[]
  thinkingValues: (boolean | string)[] | null
  contextLength: number | null
  family: string | null
  /** Número de especialistas num modelo MoE; null num modelo denso. */
  experts: number | null
  /** Tamanho, em bilhões de parâmetros. */
  billions: number | null
}

/** Enxerga: aceita foto junto com o texto. */
export const sees = (model: Pick<ModelDetails, 'capabilities'>) => model.capabilities.includes('vision')

/** Abaixo de 5 bilhões de parâmetros, o modelo se perde com muitas instruções e reconta em quase toda resposta. */
export const isSmall = (model: Pick<ModelDetails, 'billions'>) => model.billions !== null && model.billions < 5

export interface ChatModel {
  show(model: string): Promise<ModelDetails>
  chat(request: ChatRequest): AsyncGenerator<ChatChunk>
}

/** A mesma chamada, juntando o texto. Usada nas extrações em segundo plano. */
export async function chatText(source: ChatModel, request: ChatRequest): Promise<{ content: string; thinking: string }> {
  let content = ''
  let thinking = ''
  for await (const chunk of source.chat(request)) {
    content += chunk.content
    thinking += chunk.thinking
  }
  return { content, thinking }
}
