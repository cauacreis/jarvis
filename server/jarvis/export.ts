import { DEFAULT_ASSISTANT_NAME, isOrder, PHASE_LABELS, type ActionState, type SessionDetail } from '../../shared/types'
import type { Repo } from '../db/repo'
import { dossierToText } from './dossier'
import { expandUserContent, formatDate } from './prompts'

export function slugify(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'sessao'
  )
}

export function attachment(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

const ACTION_LABELS: Record<ActionState, string> = { fazendo: 'interrompido', feito: 'feito', falhou: 'não deu certo', recusado: 'não autorizado' }
const STATUS_LABELS = { ativa: 'em andamento', arquivada: 'arquivada', concluida: 'encerrada' } as const

export function sessionMarkdown(detail: SessionDetail, assistantName = DEFAULT_ASSISTANT_NAME): string {
  const { session, messages, dossier, document } = detail
  const kind = session.kind === 'apresentacao' ? 'Apresentação' : 'Sessão'
  const lines = [
    `# ${session.title || 'Sessão sem título'}`,
    '',
    `${kind} de ${formatDate(new Date(session.createdAt))}, etapa ${PHASE_LABELS[session.phase]}, ${STATUS_LABELS[session.status]}`,
    '',
  ]
  if (document) lines.push('## Documento de consenso', '', document.content, '')
  const dossierText = dossierToText(dossier)
  if (dossierText) lines.push('## Dossiê', '', dossierText, '')
  lines.push('## Conversa', '')
  for (const m of messages) {
    const who = m.role === 'user' ? 'Você' : assistantName
    lines.push(`**${m.seq}. ${who}**${m.audio ? ' (áudio transcrito)' : ''}${m.image ? ' (com uma foto)' : ''}`, '')
    if (m.actions?.length) lines.push(...m.actions.map((a) => `- ${a.title}: ${ACTION_LABELS[a.state]}${a.detail ? `, ${a.detail}` : ''}`), '')
    if (m.content) lines.push(m.content, '')
  }
  return lines.join('\n')
}

/**
 * As avaliações e correções em JSONL, para o ajuste fino da fase 5:
 * "exemplo" (conversa até ali e a resposta boa), "preferencia" (a correção
 * contra a resposta original) e "negativo" (resposta marcada como ruim).
 */
export function datasetJsonl(repo: Repo): string {
  const lines: string[] = []
  for (const session of repo.listAllSessions()) {
    const messages = repo.listMessages(session.id).filter((m) => !isOrder(m))
    messages.forEach((m, index) => {
      if (m.role !== 'assistant' || m.model === null) return
      if (m.rating === 0 && !m.correction) return
      // Sem a foto, a resposta sobre ela ensinaria a inventar.
      if (messages.slice(0, index).findLast((h) => h.role === 'user')?.image) return
      const history = messages.slice(0, index).map((h) => ({
        role: h.role,
        content: h.role === 'user' ? expandUserContent(h) : h.content,
      }))
      const base = { sessao: session.id, tipo_sessao: session.kind, fala: m.seq, modelo: m.model }
      if (m.correction) {
        lines.push(JSON.stringify({ ...base, tipo: 'exemplo', messages: [...history, { role: 'assistant', content: m.correction }] }))
        lines.push(JSON.stringify({ ...base, tipo: 'preferencia', prompt: history, chosen: m.correction, rejected: m.content }))
      } else if (m.rating === 1) {
        lines.push(JSON.stringify({ ...base, tipo: 'exemplo', messages: [...history, { role: 'assistant', content: m.content }] }))
      } else {
        lines.push(JSON.stringify({ ...base, tipo: 'negativo', prompt: history, rejected: m.content }))
      }
    })
  }
  return lines.length ? `${lines.join('\n')}\n` : ''
}
