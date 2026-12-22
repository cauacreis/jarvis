import DOMPurify from 'dompurify'
import { markdownToHtml } from './markdown-core'

// Segunda camada: o DOMPurify remove o que escapar de markdownToHtml.

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  }
})

export function renderMarkdown(text: string): string {
  return DOMPurify.sanitize(markdownToHtml(text), {
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
    FORBID_TAGS: ['img', 'style', 'svg', 'math', 'form', 'input', 'button', 'iframe', 'video', 'audio', 'source'],
    FORBID_ATTR: ['style', 'srcset'],
    ADD_ATTR: ['target'],
  })
}
