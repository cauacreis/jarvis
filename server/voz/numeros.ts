// A voz lê algarismos errado: "dia 26" sai "dezoito", "30%" vira um ruído e "7h" não é nada.
// Por extenso ela acerta todos (medido gerando e transcrevendo as mesmas frases dos dois jeitos).
// Por isso o que vai ser falado passa por aqui. Na tela e na conversa salva ficam os algarismos.

const SMALL = [
  'zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez',
  'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove',
]
const TENS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa']
const HUNDREDS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos']
const SCALES: [one: string, many: string][] = [['', ''], ['mil', 'mil'], ['milhão', 'milhões'], ['bilhão', 'bilhões'], ['trilhão', 'trilhões']]
const ORDINALS = ['', 'primeiro', 'segundo', 'terceiro', 'quarto', 'quinto', 'sexto', 'sétimo', 'oitavo', 'nono', 'décimo']
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const FRACTIONS: Record<string, string> = { '1/2': 'meio', '1/3': 'um terço', '2/3': 'dois terços', '1/4': 'um quarto', '3/4': 'três quartos', '1/5': 'um quinto', '1/10': 'um décimo' }

function small(n: number, feminine: boolean): string {
  if (feminine && n === 1) return 'uma'
  if (feminine && n === 2) return 'duas'
  return SMALL[n] as string
}

function underThousand(n: number, feminine: boolean): string {
  if (n === 100) return 'cem'
  const parts: string[] = []
  const hundreds = HUNDREDS[Math.floor(n / 100)] as string
  if (hundreds) parts.push(feminine ? hundreds.replace(/os$/, 'as') : hundreds)
  const rest = n % 100
  if (rest >= 20) {
    parts.push(TENS[Math.floor(rest / 10)] as string)
    if (rest % 10) parts.push(small(rest % 10, feminine))
  } else if (rest) parts.push(small(rest, feminine))
  return parts.join(' e ')
}

/** 1234 vira "mil duzentos e trinta e quatro". */
export function cardinal(n: number, feminine = false): string {
  if (n === 0) return 'zero'
  const groups: number[] = []
  for (let rest = n; rest > 0; rest = Math.floor(rest / 1000)) groups.push(rest % 1000)
  if (groups.length > SCALES.length) return digits(String(n))
  let out = ''
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i] as number
    if (!group) continue
    const [one, many] = SCALES[i] as [string, string]
    // "Duas mil pessoas", mas "dois milhões de pessoas".
    const words = i === 1 && group === 1 ? 'mil' : [underThousand(group, feminine && i < 2), group === 1 ? one : many].filter(Boolean).join(' ')
    const last = groups.slice(0, i).every((g) => !g)
    out += out ? `${last && (group < 100 || group % 100 === 0) ? ' e ' : ' '}${words}` : words
  }
  return out
}

const digits = (text: string) => [...text].map((d) => SMALL[Number(d)]).join(' ')

const NUM = '\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?(?!\\d)|\\d+(?:[.,]\\d+)?'

interface Parsed {
  whole: number
  /** O que vem depois da vírgula, como foi escrito. */
  fraction: string
  point: boolean
  value: number
  raw: string
}
function parse(raw: string): Parsed {
  const grouped = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(raw)
  const [whole = '', fraction = ''] = (grouped ? raw.replaceAll('.', '') : raw).split(/[.,]/)
  return { whole: Number(whole), fraction, point: !grouped && raw.includes('.'), value: Number(`${whole}.${fraction || 0}`), raw }
}

function say(n: Parsed, feminine = false): string {
  if (!n.fraction) {
    // Telefone, código e "007" se dizem um a um.
    return /^0\d/.test(n.raw) || /^\d{8,}$/.test(n.raw) ? digits(n.raw) : cardinal(n.whole, feminine)
  }
  const zeros = /^0*/.exec(n.fraction)?.[0].length ?? 0
  const rest = n.fraction.slice(zeros)
  const after = n.fraction.length > 3 ? digits(n.fraction) : [...Array<string>(zeros).fill('zero'), rest && cardinal(Number(rest))].filter(Boolean).join(' ')
  return `${cardinal(n.whole, feminine)} ${n.point ? 'ponto' : 'vírgula'} ${after}`
}

// "Duas lojas", "dois clientes": quem manda é a palavra que vem depois.

const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const MASCULINE_IN_A = /^(?:dia|problema|sistema|programa|tema|mapa|esquema|diagrama|(?:quilo|mili)?grama|clima|idioma|poema|dilema|lema|trauma|planeta|cometa|drama|fantasma|telefonema|aroma|panorama|paradigma|enigma|estigma|sintoma|diploma|sofa|cha|cracha|guarana|colega|atleta|\p{L}+ista|\p{L}+ma?gma)s?$/u
const FEMININE = /(?:(?:[cs]ao|coes|soes|xao|xoes|giao|gioes|niao|nioes|dades?|tudes?|gem|gens|series?|especies?|atriz(?:es)?)$)|^(?:noite|tarde|parte|fase|frase|classe|base|chave|rede|sede|parede|mulher|mae|mao|flor|cor|dor|vez|voz|luz|lei|gente|mente|ponte|fonte|ave|semente|corrente|vertente|patente|equipe|tese|crise|analise|hipotese|sintese|face|interface|api|url|ong|startup|foto|moto|tribo|nuvem|nuvens|ordem|ordens|vezes)(?:e?s)?$/
const NOT_NOUNS = /^(?:a|as|da|das|na|nas|pela|pelas|para|pra|cada|ha|ja|era|uma|umas|toda|todas|nenhuma|sao|coracao|coracoes|agora|ainda|fora|la|ca|mas)$/
const NEUTRAL = /^(?:grandes?|principais|possiveis|melhores|maiores|menores|piores|diferentes|simples|excelentes|ultim[oa]s|proxim[oa]s|mil)$/

function isFeminine(rest: string): boolean {
  // "2 a 3 lojas", "200 mil pessoas", "2 grandes lojas".
  const words = fold(rest.replace(/^(?:\s(?:a|ou|e|até)\s\d[\d.,]*)+/i, '')).match(/^(?:\s\p{L}+){1,3}/u)?.[0].trim().split(' ') ?? []
  for (const word of words) {
    if (NOT_NOUNS.test(word) || MASCULINE_IN_A.test(word)) return false
    if (/as?$/.test(word) || FEMININE.test(word)) return true
    if (!NEUTRAL.test(word)) return false
  }
  return false
}

const UNITS: Record<string, [one: string, many: string]> = {
  h: ['hora', 'horas'],
  min: ['minuto', 'minutos'],
  s: ['segundo', 'segundos'],
  seg: ['segundo', 'segundos'],
  km: ['quilômetro', 'quilômetros'],
  'km/h': ['quilômetro por hora', 'quilômetros por hora'],
  m: ['metro', 'metros'],
  'm²': ['metro quadrado', 'metros quadrados'],
  m2: ['metro quadrado', 'metros quadrados'],
  cm: ['centímetro', 'centímetros'],
  mm: ['milímetro', 'milímetros'],
  kg: ['quilo', 'quilos'],
  g: ['grama', 'gramas'],
  mg: ['miligrama', 'miligramas'],
  ml: ['mililitro', 'mililitros'],
  l: ['litro', 'litros'],
  L: ['litro', 'litros'],
  TB: ['terabyte', 'terabytes'],
  GB: ['giga', 'gigas'],
  MB: ['mega', 'megas'],
}
const MONEY: Record<string, [one: string, many: string]> = { R$: ['real', 'reais'], US$: ['dólar', 'dólares'], U$: ['dólar', 'dólares'], $: ['dólar', 'dólares'], '€': ['euro', 'euros'], '£': ['libra', 'libras'] }

function money(n: Parsed, [one, many]: [string, string], scale: string | undefined): string {
  // "Dois milhões de reais", mas "dez mil reais".
  if (scale) return `${say(n)} ${scale}${/^mil$/i.test(scale) ? '' : ' de'} ${many}`
  if (n.fraction.length !== 1 && n.fraction.length !== 2) return `${say(n)} ${n.value === 1 ? one : many}`
  const cents = Number(n.fraction.padEnd(2, '0'))
  const whole = n.whole ? `${cardinal(n.whole)}${n.whole % 1_000_000 === 0 ? ' de' : ''} ${n.whole === 1 ? one : many}` : ''
  const small = cents ? `${cardinal(cents)} ${cents === 1 ? 'centavo' : 'centavos'}` : ''
  return [whole, small].filter(Boolean).join(' e ') || `zero ${one}`
}

/** "às 9h30" é "às nove e meia"; "leva 2h30" é "leva duas horas e trinta minutos". */
function clock(before: string, hour: number, minute: number): string {
  const hours = `${cardinal(hour, true)} ${hour < 2 ? 'hora' : 'horas'}`
  if (!minute) return hours
  if (!/(?:^|[^\p{L}])(?:às|as|à|são|é|era|eram|das|da|pelas|pela|pras|umas?)\s$/iu.test(before)) return `${hours} e ${cardinal(minute)} ${minute === 1 ? 'minuto' : 'minutos'}`
  if (hour === 0) return minute === 30 ? 'meia-noite e meia' : `zero hora e ${cardinal(minute)}`
  return `${cardinal(hour, true)} e ${minute === 30 ? 'meia' : cardinal(minute)}`
}

const re = (source: string, flags = 'gu') => new RegExp(source, flags)
/** Não está no meio de outro número nem colado numa letra. */
const FREE = '(?<![\\p{L}\\d.,])'
const END = '(?![\\p{L}\\d])'

const MONEY_RE = re(`(R\\$|US\\$|U\\$|\\$|€|£)\\s?(${NUM})(?:\\s(mil|milh(?:ão|ões)|bilh(?:ão|ões)|trilh(?:ão|ões))${END})?`)
const REAIS_RE = re(`${FREE}(\\d{1,3}(?:\\.\\d{3})*|\\d+),(\\d{2}) reais${END}`)
const PERCENT_RE = re(`(${NUM})\\s?%`)
const CLOCK_RE = re(`${FREE}(\\d{1,2})(?:h(\\d{2})?(?:min)?|:(\\d{2})(?:h|(?!:?\\d)))${END}`)
const DATE_RE = re(`${FREE}(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?![\\p{L}\\d/])`)
const UNIT_RE = re(`(?<![\\p{L}\\d])(${NUM})\\s?(${Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\d²/])`)
const DEGREES_RE = re(`(${NUM})\\s?°\\s?(?:C${END})?`)
const ORDINAL_RE = re('(\\d{1,2})\\s?([ºª°])(?!\\s?C)')
const RANGE_RE = re(`${FREE}(\\d{1,4})\\s?[-–]\\s?(\\d{1,4})(?![\\p{L}\\d-])`)
const TIMES_RE = re(`${FREE}(${NUM})\\s?x${END}`)
const SIZE_RE = re(`${FREE}(${NUM})\\s?[x×]\\s?(${NUM})${END}`)
/** Colado no número e solto do resto: "caiu -5%", mas não "2-3" nem "10 - 4". */
const SIGN_RE = re('(?<=^|[\\s(])([-−+])(?=(?:R\\$|US\\$)?\\s?\\d)')
const NUMBER_RE = re(NUM)

/** O texto com todo número por extenso, do jeito que se diz em português. */
export function inWords(text: string): string {
  if (!/\d/.test(text)) return text
  return text
    .replace(SIGN_RE, (_m, sign: string) => (sign === '+' ? 'mais ' : 'menos '))
    .replace(/(?<=[\p{L}\d²])\/(?=(?:mês|mes|ano|dia|hora|semana|pessoa|cliente|unidade|kg|km)(?!\p{L}))/gu, ' por ')
    .replace(/(?<!\d)24\/7(?!\d)/g, 'vinte e quatro horas por dia')
    .replace(MONEY_RE, (_m, sign: string, n: string, scale?: string) => money(parse(n), MONEY[sign] as [string, string], scale))
    .replace(REAIS_RE, (_m, whole: string, cents: string) => money(parse(`${whole},${cents}`), ['real', 'reais'], undefined))
    .replace(PERCENT_RE, (_m, n: string) => `${say(parse(n))} por cento`)
    .replace(CLOCK_RE, (m, h: string, m1: string | undefined, m2: string | undefined, at: number, all: string) => {
      const [hour, minute] = [Number(h), Number(m1 ?? m2 ?? 0)]
      return hour > 24 || minute > 59 ? m : clock(all.slice(0, at), hour, minute)
    })
    .replace(DATE_RE, (m, d: string, mo: string, y: string | undefined, at: number, all: string) => {
      const dated = !!y || /(?:^|[^\p{L}])(?:dia|em|até|desde|para|pra)\s$/iu.test(all.slice(0, at))
      if (!dated && FRACTIONS[m]) return FRACTIONS[m]
      const [day, month] = [Number(d), MONTHS[Number(mo) - 1]]
      if (!month || day < 1 || day > 31) return `${cardinal(day)} por ${cardinal(Number(mo))}`
      return `${day === 1 ? 'primeiro' : cardinal(day)} de ${month}${y ? ` de ${cardinal(Number(y.length === 2 ? `20${y}` : y))}` : ''}`
    })
    .replace(UNIT_RE, (_m, n: string, unit: string) => {
      const value = parse(n)
      const [one, many] = UNITS[unit] as [string, string]
      return `${say(value, unit === 'h')} ${value.value < 2 ? one : many}`
    })
    .replace(/(?<!\p{L})n[º°]\.?\s?(?=\d)/giu, 'número ')
    .replace(/#(?=\d)/g, 'número ')
    .replace(ORDINAL_RE, (m, n: string, mark: string) => {
      const word = ORDINALS[Number(n)]
      if (!word || (mark === '°' && Number(n) > 10)) return mark === '°' ? m : cardinal(Number(n), mark === 'ª')
      return mark === 'ª' ? word.replace(/o$/, 'a') : word
    })
    .replace(DEGREES_RE, (_m, n: string) => `${say(parse(n))} ${parse(n).value < 2 ? 'grau' : 'graus'}`)
    .replace(SIZE_RE, (_m, a: string, b: string) => `${say(parse(a))} por ${say(parse(b))}`)
    .replace(TIMES_RE, (_m, n: string) => `${say(parse(n), true)} ${parse(n).value < 2 ? 'vez' : 'vezes'}`)
    .replace(re(`${FREE}(${NUM})\\s?k${END}`), (_m, n: string) => `${parse(n).value === 1 ? '' : `${say(parse(n))} `}mil`)
    .replace(RANGE_RE, '$1 a $2')
    .replace(NUMBER_RE, (m, at: number, all: string) => {
      const n = parse(m)
      const before = all.slice(0, at)
      const after = all.slice(at + m.length)
      const glue = (words: string) => `${/[\p{L}\d]$/u.test(before) ? ' ' : ''}${words}${/^\p{L}/u.test(after) ? ' ' : ''}`
      if (n.raw === '1' && /(?:^|[^\p{L}])dia\s$/iu.test(before)) return 'primeiro'
      const feminine = /(?:^|[^\p{L}])(?:às|as|à|das|pelas|pras)\s$/iu.test(before) || isFeminine(after)
      return glue(say(n, feminine))
    })
}
