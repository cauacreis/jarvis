// Comparar o que a pessoa disse com o que existe no computador: sem acento, sem caixa e
// tolerando o que o reconhecimento de fala escreve diferente ("crome", "ispotifai").

/** A mesma frase sem acento e em minúscula, letra por letra: as posições continuam valendo no original. */
export function fold(text: string): string {
  return Array.from(text.normalize('NFC'), (c) => {
    const plain = (c.normalize('NFD')[0] as string).toLowerCase()
    return plain.length === c.length ? plain : c
  }).join('')
}

export const wordsOf = (text: string) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Como soa, para quem escreve de ouvido. */
function sound(text: string): string {
  return text
    .replace(/ph/g, 'f')
    .replace(/ck|[kq]/g, 'c')
    .replace(/y/g, 'i')
    .replace(/w/g, 'u')
    .replace(/h/g, '')
    .replace(/(.)\1+/g, '$1')
    .replace(/^i(?=s[^aeiou])/, '')
    .replace(/(ai|e|i)$/, 'i')
}

/** Quantas letras é preciso trocar, tirar ou pôr para um texto virar o outro. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min((row[j] as number) + 1, (next[j - 1] as number) + 1, (row[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length] as number
}

/** A partir daqui o nome combina de verdade; abaixo, só parece. */
export const SURE = 70

/** Quanto um nome combina com o que foi dito, de 0 a 100. */
export function likeness(said: string, name: string): number {
  const q = wordsOf(said)
  const n = wordsOf(name)
  if (!q.length || !n.length) return 0
  const qs = q.join(' ')
  const ns = n.join(' ')
  const extra = Math.min(9, Math.max(0, n.length - q.length))
  if (qs === ns || q.join('') === n.join('')) return 100
  if (ns.startsWith(`${qs} `)) return 95 - extra
  if (q.every((w) => n.includes(w))) return 85 - extra
  const spoken = sound(q.join(''))
  if (spoken === sound(n.join('')) || n.some((w) => sound(w) === spoken)) return 74
  if (qs.length >= 4 && ns.startsWith(qs)) return SURE
  const slips = spoken.length >= 8 ? 2 : spoken.length >= 5 ? 1 : 0
  if (slips && [n.join(''), ...n.filter((w) => w.length >= 4)].some((w) => distance(spoken, sound(w)) <= slips)) return 50
  return 0
}

/** Como um nome soa, juntando o que se confunde ao ouvir: "b" e "p", "d" e "t", "z" e "s". */
function heardLike(text: string, ch: 'x' | 'c'): string {
  return wordsOf(text)
    .join('')
    .replace(/ph/g, 'f')
    .replace(/ch/g, ch)
    .replace(/sh/g, 'x')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/g(?=[eiy])|j/g, 'x')
    .replace(/ck|[kqg]/g, 'c')
    .replace(/b/g, 'p')
    .replace(/d/g, 't')
    .replace(/v/g, 'f')
    .replace(/z/g, 's')
    .replace(/y/g, 'i')
    .replace(/w/g, 'u')
    .replace(/h/g, '')
    .replace(/(.)\1+/g, '$1')
}

const VOWEL = /[aeiou]/
/** Vogal se perde e se troca fácil na fala; consoante, bem menos. */
const lost = (c: string) => (VOWEL.test(c) ? 0.6 : 1)
const swapped = (a: string, b: string) => (a === b ? 0 : VOWEL.test(a) && VOWEL.test(b) ? 0.3 : 1)

function soundDistance(a: string, b: string): number {
  let row = [0]
  for (const c of b) row.push((row.at(-1) as number) + lost(c))
  for (const x of a) {
    const next = [(row[0] as number) + lost(x)]
    for (let j = 1; j <= b.length; j++) {
      const y = b[j - 1] as string
      next[j] = Math.min((row[j] as number) + lost(x), (next[j - 1] as number) + lost(y), (row[j - 1] as number) + swapped(x, y))
    }
    row = next
  }
  return row[b.length] as number
}

/** Até aqui, quanto do som pode estar diferente. */
const HEARD = 0.2

/**
 * Quanto do som separa o que foi ouvido de um nome, de 0 a 0,2, ou nulo se não parecem. É para o
 * que sobra do reconhecimento de fala, que escreve "os potifi" quando ouve "o Spotify": por isso
 * o artigo vai junto, em `said`.
 */
export function misheard(said: string, name: string): number | null {
  const article = /^[oa](?=s? )/.exec(fold(said))?.[0] ?? ''
  const far = Math.min(
    ...(['x', 'c'] as const).map((ch) => {
      const target = heardLike(article + name, ch)
      return target.length < 5 ? 1 : soundDistance(heardLike(said, ch), target) / target.length
    }),
  )
  return far <= HEARD ? far : null
}

/** O que vem antes do nome de quem se chama. */
const CALLING = new Set(['ei', 'hey', 'oi', 'o', 'e', 'ai', 'opa', 'fala', 'alo', 'ola'])

/**
 * A pessoa só disse o nome do assistente, para chamar. O reconhecimento de fala escreve "Cheves" ou
 * "Jervich" quando ouve "Jarvis". Conta palavra por palavra, porque "já fiz" também soa parecido.
 */
export function isJustName(said: string, name: string): boolean {
  const heard = wordsOf(said)
  const target = wordsOf(name)
  while (heard.length > target.length && CALLING.has(heard[0] as string)) heard.shift()
  if (!target.length || heard.length !== target.length) return false
  if (heard.join(' ') === target.join(' ')) return true
  const sound = heardLike(name, 'x')
  return sound.length >= 5 && soundDistance(heardLike(heard.join(' '), 'x'), sound) / sound.length <= 0.3
}

const UNITS = ['zero', 'um', 'dois', 'tres', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove']
const TENS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa']

/** "40", "40%", "quarenta e cinco por cento", "metade" ou "máximo" viram um número de 0 a 100. */
export function percent(text: string): number | null {
  const plain = fold(text).replace(/%|\bpor cento\b/g, ' ').trim().replace(/\s+/g, ' ')
  if (/^\d{1,3}$/.test(plain)) return Math.min(100, Number(plain))
  if (/^(?:o |no )?(?:maximo|talo|topo)$/.test(plain) || plain === 'cem') return 100
  if (/^(?:o |no )?minimo$/.test(plain)) return 0
  if (/^(?:a |na )?(?:metade|meio)$/.test(plain)) return 50
  const unit = UNITS.indexOf(plain === 'catorze' ? 'quatorze' : plain)
  if (unit >= 0) return unit
  const [ten = '', one, more] = plain.split(' e ')
  const base = TENS.indexOf(ten)
  if (base < 2 || more) return null
  if (one === undefined) return base * 10
  const rest = UNITS.indexOf(one)
  return rest > 0 && rest < 10 ? base * 10 + rest : null
}
