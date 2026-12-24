import { inWords } from './numeros'

// O texto da resposta vira fala: sai o que não se fala (Markdown, links, emojis) e
// o fluxo é cortado em frases, para a voz começar antes de a resposta terminar.

/** Tira do texto o que não faz sentido em voz alta. Os números ficam como estão: só `inWords`, na hora de falar, os escreve por extenso. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // Nota entre colchetes não se fala.
    .replace(/\[[^\]\n]{1,80}\]/g, ' ')
    .replace(/https?:\/\/\S+/g, 'o link')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+•]\s+/gm, '')
    .replace(/^\s*(\d+)[.)]\s+/gm, '$1: ')
    .replace(/\*\*|__|~~/g, '')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, '$1$2')
    // Tabela: some a linha de separação e cada linha vira uma frase.
    .replace(/^[ \t]*\|?[ \t:|-]+\|?[ \t]*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_m, inner: string) => `${inner.split('|').map((c) => c.trim()).filter(Boolean).join(', ')}.`)
    .replace(/[ \t]*\|[ \t]*/g, ', ')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    // "JARVIS" e "SEBRAE" são lidos como palavra; sigla sem vogal, como CNPJ, fica como está.
    .replace(/\p{Lu}{4,}/gu, (w) => (/[AEIOUÁÉÍÓÚÂÊÔÃÕ]/.test(w) ? w[0] + w.slice(1).toLowerCase() : w))
    .replace(/\s+/g, ' ')
    .trim()
}

const ABBREVIATIONS = new Set(['sr', 'sra', 'srta', 'dr', 'dra', 'prof', 'profa', 'etc', 'ex', 'obs', 'vs', 'av', 'pág', 'p', 'n', 'nº'])
/** A primeira frase longa é cortada numa vírgula, para a voz começar logo. */
const FIRST_SOFT_LIMIT = 48
const MAX_CHUNK = 260
const MIN_CHUNK = 18

/** Recebe a resposta aos pedaços e devolve frases inteiras, prontas para falar. */
export class SentenceSplitter {
  private buffer = ''
  private carry = ''
  private emitted = 0

  push(text: string): string[] {
    this.buffer += text
    const out: string[] = []
    for (;;) {
      const cut = this.findBoundary()
      if (cut < 0) break
      this.take(this.buffer.slice(0, cut), out)
      this.buffer = this.buffer.slice(cut)
    }
    return out
  }

  flush(): string[] {
    const out: string[] = []
    this.take(this.buffer, out, true)
    this.buffer = ''
    if (this.carry.trim()) out.push(this.carry.trim())
    this.carry = ''
    return out
  }

  private take(piece: string, out: string[], final = false) {
    const text = (this.carry ? `${this.carry} ` : '') + piece.trim()
    this.carry = ''
    if (!text.trim()) return
    // Frase muito curta no meio da resposta vai junto com a próxima, para a
    // entonação não picotar. A primeira sai sozinha: quanto antes, melhor.
    if (!final && this.emitted > 0 && text.length < MIN_CHUNK) {
      this.carry = text
      return
    }
    for (const part of splitLong(text)) {
      out.push(part)
      this.emitted++
    }
  }

  private findBoundary(): number {
    const b = this.buffer
    const newline = b.search(/\n\s*\n|\n(?=\s*[-*+•\d])/)
    const re = /[.!?…:;]+["”')\]]*(?=\s)/g
    let match: RegExpExecArray | null
    while ((match = re.exec(b))) {
      const end = match.index + match[0].length
      if (newline >= 0 && newline < end) break
      const before = b.slice(0, match.index).match(/(\S+)$/)?.[1]?.toLowerCase() ?? ''
      if (match[0] === '.' && ABBREVIATIONS.has(before.replace(/^[("“]/, ''))) continue
      if (match[0] === '.' && /^\d+$/.test(before) && /^\s*\d/.test(b.slice(end))) continue
      return end
    }
    if (newline >= 0) return newline + 1
    if (this.emitted === 0 && b.length > FIRST_SOFT_LIMIT) {
      const comma = b.lastIndexOf(', ', FIRST_SOFT_LIMIT)
      if (comma >= MIN_CHUNK) return comma + 1
    }
    if (b.length > MAX_CHUNK) {
      const space = b.lastIndexOf(' ', MAX_CHUNK)
      return space > 40 ? space : MAX_CHUNK
    }
    return -1
  }
}

function splitLong(text: string): string[] {
  const parts: string[] = []
  let rest = text.trim()
  while (rest.length > MAX_CHUNK) {
    let cut = rest.lastIndexOf(', ', MAX_CHUNK)
    if (cut < 40) cut = rest.lastIndexOf(' ', MAX_CHUNK)
    if (cut < 40) cut = MAX_CHUNK
    parts.push(rest.slice(0, cut + 1).trim())
    rest = rest.slice(cut + 1).trim()
  }
  if (rest) parts.push(rest)
  return parts
}

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

/**
 * O microfone pegou a própria voz do assistente: o texto ouvido é, quase todo,
 * um trecho do que ele acabou de falar.
 */
export function looksLikeEcho(heard: string, spoken: string): boolean {
  // Ele fala "vinte e dois" e a transcrição escreve "22".
  const words = fold(inWords(heard))
  if (words.length < 3) return false
  const said = fold(inWords(spoken))
  if (!said.length) return false
  const joined = ` ${said.join(' ')} `
  if (joined.includes(` ${words.join(' ')} `)) return true
  // Reconhecimento imperfeito: conta quantos trios de palavras seguidas aparecem.
  const trios = new Set<string>()
  for (let i = 0; i + 2 < said.length; i++) trios.add(`${said[i]} ${said[i + 1]} ${said[i + 2]}`)
  let hits = 0
  let total = 0
  for (let i = 0; i + 2 < words.length; i++) {
    total++
    if (trios.has(`${words[i]} ${words[i + 1]} ${words[i + 2]}`)) hits++
  }
  return total > 0 && hits / total >= 0.6
}

const BACKCHANNEL = new Set([
  'a', 'ah', 'ah sim', 'ah ta', 'aham', 'ahan', 'beleza', 'certo', 'claro', 'e', 'entendi', 'exato', 'hum', 'hum hum',
  'isso', 'isso ai', 'isso mesmo', 'legal', 'ok', 'okay', 'pode ser', 'pois e', 'sei', 'sim', 'sim sim', 'ta', 'ta bom',
  'ta certo', 'ta ok', 'tranquilo', 'uhum', 'uhum uhum',
])

/** Quem só acompanha ("uhum", "tá bom") não está pedindo a palavra. */
export function isBackchannel(heard: string): boolean {
  return BACKCHANNEL.has(fold(heard).join(' '))
}

// Resposta a "posso apagar?". O sim precisa ser dito com todas as letras: "uhum" e "é" também
// saem de barulho, e um sim errado não tem volta. Na dúvida, null: ele pergunta outra vez.
const YES = new Set([
  'sim', 'pode', 'claro', 'confirmo', 'confirma', 'confirmado', 'autorizo', 'positivo', 'isso', 'ok', 'okay', 'beleza', 'certo',
  'certeza', 'ta', 'manda', 'faz', 'faca', 'vai', 'bora',
])
const NO = new Set([
  'nao', 'nunca', 'nem', 'cancela', 'cancele', 'cancelar', 'cancelado', 'negativo', 'esquece', 'esqueca', 'deixar', 'desisto', 'desisti', 'parar', 'errado',
])
/** No meio da frase são outra coisa: "pode mandar para a Lixeira". */
const NO_FIRST = new Set(['para', 'pare', 'deixa', 'espera', 'peraí', 'perai', 'calma'])
/** "Sim, mas só o primeiro" não é um sim para tudo. */
const EXCEPT = new Set(['mas', 'so', 'somente', 'apenas', 'menos', 'exceto', 'fora', 'tirando', 'antes', 'depois', 'qual', 'quais', 'que', 'quem', 'quanto', 'onde'])
const ANSWER_WORDS = 7

/** Só repete palavras da pergunta: é o microfone pegando a voz do assistente, ou a pessoa lendo a tela. */
export function repeatsQuestion(heard: string, question: string): boolean {
  const words = fold(inWords(heard))
  const said = new Set(fold(inWords(question)))
  return words.length > 1 && words.every((w) => said.has(w))
}

export function yesOrNo(heard: string): boolean | null {
  const words = fold(heard)
  const first = words[0]
  if (!first || words.length > ANSWER_WORDS) return null
  if (NO_FIRST.has(first) || words.some((w) => NO.has(w))) return false
  if (words.some((w) => EXCEPT.has(w)) || heard.trim().endsWith('?')) return null
  if (YES.has(first)) return true
  // "Ah, sim", "Eu confirmo", "Com certeza", "Jarvis, pode"
  return words.slice(1, 3).some((w) => w === 'sim' || w === 'pode' || w === 'confirmo' || w === 'certeza' || w === 'claro') || null
}
