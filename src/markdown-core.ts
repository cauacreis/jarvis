import MarkdownIt from 'markdown-it'

// Primeira camada do texto do modelo: Markdown sem HTML, sem imagens e só com
// links http, https e mailto. Uma imagem externa numa resposta poderia vazar a
// conversa pelo endereço dela. A segunda camada (DOMPurify) fica em markdown.ts.

const md = new MarkdownIt({ html: false, linkify: true, breaks: false, typographer: false })

md.validateLink = (url) => /^(https?:|mailto:)/i.test(url.trim())

md.renderer.rules.image = (tokens, index) => {
  const alt = tokens[index]?.content ?? ''
  return alt ? `<span class="md-img">[imagem: ${md.utils.escapeHtml(alt)}]</span>` : ''
}

const renderLinkOpen =
  md.renderer.rules.link_open ?? ((tokens, index, options, _env, self) => self.renderToken(tokens, index, options))
md.renderer.rules.link_open = (tokens, index, options, env, self) => {
  const token = tokens[index]
  if (token) {
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
  }
  return renderLinkOpen(tokens, index, options, env, self)
}

export function markdownToHtml(text: string): string {
  return md.render(text)
}
