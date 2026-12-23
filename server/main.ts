import { createApp, RESTORE_LIMIT } from './app'
import { loadConfig } from './config'

const config = loadConfig()
const app = createApp(config)

let server: ReturnType<typeof Bun.serve>
try {
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: config.port,
    // Respostas longas chegam aos poucos; o máximo do Bun evita cortes no meio.
    idleTimeout: 255,
    maxRequestBodySize: RESTORE_LIMIT + 1024 * 1024,
    fetch: (req, server) => app.fetch(req, server),
    websocket: app.websocket,
  })
} catch (error) {
  app.close()
  console.error(`Não consegui abrir a porta ${config.port}. O JARVIS já está aberto?`, error)
  process.exit(1)
}

console.log(`JARVIS em http://127.0.0.1:${server.port}`)

const shutdown = () => {
  app.close()
  void server.stop(true)
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
