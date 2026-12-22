/**
 * Lê um corpo NDJSON (uma linha JSON por evento), tolerando linhas partidas entre
 * pedaços. Se quem consome parar antes do fim, cancela a leitura: isso fecha a
 * conexão e o Ollama para de gerar.
 */
export async function* readNdjson<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finished = false
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line) yield JSON.parse(line) as T
        newline = buffer.indexOf('\n')
      }
    }
    buffer += decoder.decode()
    const rest = buffer.trim()
    if (rest) yield JSON.parse(rest) as T
    finished = true
  } finally {
    if (!finished) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
