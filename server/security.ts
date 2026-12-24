// Defesas de um app local: só aceita o próprio endereço (contra DNS rebinding),
// só aceita mudanças vindas da própria página (contra sites maliciosos abertos
// no mesmo navegador) e manda cabeçalhos que proíbem carregar qualquer coisa de fora.

export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'microphone=(self), camera=(self), geolocation=(), payment=(), usb=()',
}

export interface Guard {
  hosts: Set<string>
  origins: Set<string>
  binaryPaths: Set<string>
}

export function createGuard(port: number, extraOrigins: string[] = [], binaryPaths: string[] = []): Guard {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
  const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`])
  for (const origin of extraOrigins) {
    origins.add(origin)
    hosts.add(new URL(origin).host)
  }
  return { hosts, origins, binaryPaths: new Set(binaryPaths) }
}

const SAFE_METHODS = new Set(['GET', 'HEAD'])
const BODY_METHODS = new Set(['POST', 'PATCH', 'PUT'])

export function checkRequest(req: Request, guard: Guard): { status: number; message: string } | null {
  const host = (req.headers.get('host') ?? '').toLowerCase()
  if (!guard.hosts.has(host)) return { status: 421, message: 'Endereço não permitido' }
  if (SAFE_METHODS.has(req.method)) return null

  const origin = req.headers.get('origin')
  if (!origin || !guard.origins.has(origin)) return { status: 403, message: 'Origem não permitida' }
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') return { status: 403, message: 'Origem não permitida' }

  if (BODY_METHODS.has(req.method)) {
    // JSON (ou binário, na restauração) obriga o navegador a fazer a checagem prévia:
    // um formulário de outro site não consegue imitar essa requisição.
    const type = (req.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase()
    const path = new URL(req.url).pathname
    const expected = guard.binaryPaths.has(path) ? 'application/octet-stream' : 'application/json'
    if (type !== expected) return { status: 415, message: 'Formato não suportado' }
  }
  return null
}

export function withSecurityHeaders(res: Response): Response {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) res.headers.set(key, value)
  return res
}
