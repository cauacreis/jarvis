import { describe, expect, test } from 'bun:test'
import { markdownToHtml } from '../src/markdown-core'

describe('texto do modelo na tela', () => {
  test('HTML vira texto, nunca tag', () => {
    const html = markdownToHtml('<script>alert(1)</script> <img src=x onerror=alert(1)> <iframe src="https://x.example">')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<iframe')
    expect(html).toContain('&lt;script&gt;')
  })

  test('imagem externa não carrega: vira só o texto alternativo', () => {
    const html = markdownToHtml('![grafico](https://evil.example/p.png?conversa=segredo)')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('evil.example')
    expect(html).toContain('[imagem: grafico]')
  })

  test('só links http, https e mailto', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'vbscript:x', 'file:///C:/']) {
      expect(markdownToHtml(`[clique](${bad})`)).not.toContain('href')
    }
    expect(markdownToHtml('[ok](mailto:a@b.com)')).toContain('href="mailto:a@b.com"')
  })

  test('links abrem fora, sem mandar de onde vieram', () => {
    const html = markdownToHtml('[site](https://exemplo.com) e https://outro.exemplo.com')
    expect(html).toContain('<a href="https://exemplo.com" target="_blank" rel="noopener noreferrer">')
    expect(html).toContain('href="https://outro.exemplo.com" target="_blank" rel="noopener noreferrer"')
  })

  test('linha separada continua separada, como num bilhete copiado', () => {
    expect(markdownToHtml('Comprar:\nleite\ncafé')).toBe('<p>Comprar:<br>\nleite<br>\ncafé</p>\n')
    expect(markdownToHtml('Está escrito:\n\n> leite  \n> café')).toContain('<p>leite<br>\ncafé</p>')
  })

  test('Markdown comum continua funcionando', () => {
    const html = markdownToHtml('## Riscos\n\n- **Caixa** curto\n- `prazo`')
    expect(html).toContain('<h2>Riscos</h2>')
    expect(html).toContain('<strong>Caixa</strong>')
    expect(html).toContain('<code>prazo</code>')
  })
})
