import { statfs } from 'node:fs/promises'
import { cpus, freemem, homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import type { CpuInfo, GpuInfo, GpuVendor } from '../../shared/types'

// Lê as peças que importam para rodar um modelo: processador, memória, placas de
// vídeo e espaço em disco. No Windows, a lista de placas vem do próprio sistema
// (qualquer fabricante); o nvidia-smi, quando existe, dá a memória exata da NVIDIA.

const round1 = (n: number) => Math.round(n * 10) / 10

export function vendorOf(pnpOrName: string): GpuVendor {
  const s = pnpOrName.toUpperCase()
  if (s.includes('VEN_10DE') || s.includes('NVIDIA')) return 'nvidia'
  if (s.includes('VEN_1002') || s.includes('AMD') || s.includes('RADEON')) return 'amd'
  if (s.includes('VEN_8086') || s.includes('INTEL')) return 'intel'
  return 'outra'
}

/** Placa integrada: divide a memória do computador e quase nunca acelera o Ollama. */
export function isIntegrated(name: string, vendor: GpuVendor, vramGb: number): boolean {
  if (vendor === 'nvidia') return false
  if (/\b(RX|Arc|Pro W|Radeon VII)\b/i.test(name) && vramGb >= 4) return false
  return vramGb < 4 || /Radeon\s*\(TM\)\s*Graphics|Radeon Graphics|Vega \d+|UHD|Iris|HD Graphics/i.test(name)
}

/** Lê a saída de `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`. */
export function parseNvidiaSmi(output: string): GpuInfo[] {
  const gpus: GpuInfo[] = []
  for (const line of output.split(/\r?\n/)) {
    const comma = line.lastIndexOf(',')
    if (comma < 0) continue
    const name = line.slice(0, comma).trim()
    const mib = Number(line.slice(comma + 1).trim())
    if (name && Number.isFinite(mib) && mib > 0) {
      gpus.push({ name, vramGb: round1(mib / 1024), vendor: 'nvidia', integrated: false })
    }
  }
  return gpus
}

interface WindowsReport {
  cpu?: string
  cores?: number
  threads?: number
  gpus?: { name?: string; bytes?: number; pnp?: string }[] | { name?: string; bytes?: number; pnp?: string }
}

/** Lê o JSON do script de detecção do Windows (processador e placas). */
export function parseWindowsReport(raw: string): { cpu: Partial<CpuInfo>; gpus: GpuInfo[] } {
  let report: WindowsReport
  try {
    report = JSON.parse(raw) as WindowsReport
  } catch {
    return { cpu: {}, gpus: [] }
  }
  // O ConvertTo-Json do PowerShell 5.1 devolve objeto, não lista, quando há uma placa só.
  const list = Array.isArray(report.gpus) ? report.gpus : report.gpus ? [report.gpus] : []
  const gpus: GpuInfo[] = []
  for (const g of list) {
    const name = (g.name ?? '').trim()
    if (!name || /Basic Display|Remote Display|Virtual/i.test(name)) continue
    const vendor = vendorOf(`${g.pnp ?? ''} ${name}`)
    const vramGb = round1(Math.max(0, Number(g.bytes) || 0) / 1024 ** 3)
    gpus.push({ name, vramGb, vendor, integrated: isIntegrated(name, vendor, vramGb) })
  }
  const cpu: Partial<CpuInfo> = {}
  if (typeof report.cpu === 'string' && report.cpu.trim()) cpu.name = report.cpu.replace(/\s+/g, ' ').trim()
  if (Number.isInteger(report.cores) && (report.cores as number) > 0) cpu.cores = report.cores as number
  if (Number.isInteger(report.threads) && (report.threads as number) > 0) cpu.threads = report.threads as number
  return { cpu, gpus }
}

/** Junta as duas leituras: para NVIDIA vale o nvidia-smi, que sabe a memória exata. */
export function mergeGpus(system: GpuInfo[], nvidia: GpuInfo[]): GpuInfo[] {
  if (!nvidia.length) return system
  return [...nvidia, ...system.filter((g) => g.vendor !== 'nvidia')]
}

const WINDOWS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$mem = @{}
Get-ChildItem 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}' | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath
  if ($p.DriverDesc) {
    $q = $p.'HardwareInformation.qwMemorySize'
    if (-not $q) { $q = $p.'HardwareInformation.MemorySize' }
    if ($q -is [byte[]]) { $q = [BitConverter]::ToUInt32($q, 0) }
    if ($q) { $mem[$p.DriverDesc] = [double]$q }
  }
}
$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
  $bytes = if ($mem[$_.Name]) { $mem[$_.Name] } else { [double]$_.AdapterRAM }
  [pscustomobject]@{ name = $_.Name; bytes = $bytes; pnp = $_.PNPDeviceID }
})
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
[pscustomobject]@{ cpu = $cpu.Name; cores = $cpu.NumberOfCores; threads = $cpu.NumberOfLogicalProcessors; gpus = $gpus } | ConvertTo-Json -Compress -Depth 4
`

async function run(cmd: string[], timeoutMs: number): Promise<string | null> {
  try {
    const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'ignore', stdin: 'ignore' })
    const timer = setTimeout(() => proc.kill(), timeoutMs)
    const output = await new Response(proc.stdout).text()
    await proc.exited
    clearTimeout(timer)
    return proc.exitCode === 0 ? output : null
  } catch {
    return null
  }
}

export async function detectNvidia(): Promise<GpuInfo[]> {
  const output = await run(['nvidia-smi', '--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], 5000)
  return output ? parseNvidiaSmi(output) : []
}

/** Onde o Ollama guarda os modelos: é ali que o espaço em disco importa. */
export function ollamaModelsDir(env: Record<string, string | undefined> = Bun.env): string {
  return env.OLLAMA_MODELS || join(homedir(), '.ollama', 'models')
}

async function diskFreeGb(path: string): Promise<number | null> {
  for (const candidate of [path, homedir()]) {
    try {
      const s = await statfs(candidate)
      return round1((s.bavail * s.bsize) / 1024 ** 3)
    } catch {
      // pasta ainda não existe: tenta a pasta do usuário
    }
  }
  return null
}

export interface Machine {
  cpu: CpuInfo
  gpus: GpuInfo[]
  ramGb: number
  freeRamGb: number
  diskFreeGb: number | null
}

export async function detectMachine(): Promise<Machine> {
  const [nvidia, windows, disk] = await Promise.all([
    detectNvidia(),
    process.platform === 'win32'
      ? run(['powershell', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT], 15_000)
      : Promise.resolve(null),
    diskFreeGb(ollamaModelsDir()),
  ])
  const parsed = windows ? parseWindowsReport(windows) : { cpu: {}, gpus: [] }
  const list = cpus()
  return {
    cpu: {
      name: parsed.cpu.name ?? list[0]?.model.replace(/\s+/g, ' ').trim() ?? 'Processador desconhecido',
      cores: parsed.cpu.cores ?? null,
      threads: parsed.cpu.threads ?? list.length,
    },
    gpus: mergeGpus(parsed.gpus, nvidia),
    ramGb: ramGb(),
    freeRamGb: round1(freemem() / 1024 ** 3),
    diskFreeGb: disk,
  }
}

export function ramGb(): number {
  return round1(totalmem() / 1024 ** 3)
}
