import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const LIMIT_MS = 2 * 60_000
const MAX_OUTPUT = 200_000

/** Roda no PowerShell do Windows exatamente o texto que a pessoa viu e aceitou. */
export async function runCommand(command: string, cwd: string, signal: AbortSignal): Promise<{ output: string; code: number | null; late: boolean }> {
  const shell = join(Bun.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  // A primeira linha só acerta os acentos da saída.
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $ProgressPreference = 'SilentlyContinue'\n${command}`
  const child = Bun.spawn([shell, '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    cwd,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    windowsHide: true,
  })
  let late = false
  // O que o comando abriu vai embora junto com ele.
  const kill = () => void spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
  const timer = setTimeout(() => {
    late = true
    kill()
  }, LIMIT_MS)
  signal.addEventListener('abort', kill)
  try {
    const [out, err] = await Promise.all([read(child.stdout), read(child.stderr)])
    const code = await child.exited
    return { output: [out.trim(), err.trim()].filter(Boolean).join('\n'), code: late ? null : code, late }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', kill)
  }
}

async function read(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder()
  let text = ''
  for await (const chunk of stream) if (text.length < MAX_OUTPUT) text += decoder.decode(chunk, { stream: true })
  return text + decoder.decode()
}
