// Desenvolvimento: o servidor recarrega sozinho e a interface vem do Vite em
// http://127.0.0.1:5173, que repassa /api para o servidor.
const env = { ...process.env, JARVIS_DEV: '1' }

const server = Bun.spawn([process.execPath, '--watch', 'server/main.ts'], {
  stdout: 'inherit',
  stderr: 'inherit',
  env,
})
const vite = Bun.spawn([process.execPath, 'x', 'vite'], { stdout: 'inherit', stderr: 'inherit', env })

function stop() {
  server.kill()
  vite.kill()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

await Promise.race([server.exited, vite.exited])
stop()

export {}
