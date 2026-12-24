import type { Depth, GpuInfo, TierInfo } from '../../shared/types'
import type { ModelDetails } from './modelo'

// A tabela de placas é o único lugar com nomes de modelo (fora dos Ajustes).
// Fonte e motivo de cada escolha: docs/desenho.md, seção 2.

interface Tier extends TierInfo {
  minVramGb: number
}

export const TIERS: Tier[] = [
  {
    id: 'gpu-32',
    label: 'Placa NVIDIA com 32 GB ou mais',
    minVramGb: 30,
    model: 'qwen3.8:27b-q4_K_M',
    alternatives: ['qwen3.8:27b-q8_0', 'gemma4:31b-it-q4_K_M'],
    numCtx: 65536,
    dense: true,
  },
  {
    id: 'gpu-24',
    label: 'Placa NVIDIA com 24 GB',
    minVramGb: 22,
    model: 'qwen3.8:27b-q4_K_M',
    alternatives: ['gemma4:31b-it-q4_K_M'],
    numCtx: 32768,
    dense: true,
  },
  {
    id: 'gpu-16',
    label: 'Placa NVIDIA com 16 GB',
    minVramGb: 15,
    model: 'gemma4:26b-a4b-it-qat',
    alternatives: ['qwen3.8:27b-q4_K_M'],
    numCtx: 32768,
    dense: false,
  },
  {
    id: 'gpu-12',
    label: 'Placa NVIDIA com 12 GB',
    minVramGb: 11,
    model: 'gemma4:26b-a4b-it-qat',
    alternatives: ['gemma4:12b-it-q8_0'],
    numCtx: 16384,
    dense: false,
  },
  {
    id: 'gpu-8',
    label: 'Placa NVIDIA com 8 GB',
    minVramGb: 7,
    model: 'gemma4:12b-it-q4_K_M',
    alternatives: ['gemma4:e4b-it-q4_K_M'],
    numCtx: 16384,
    dense: true,
  },
  {
    id: 'cpu',
    label: 'Sem placa NVIDIA',
    minVramGb: 0,
    model: 'gemma4:e4b-it-q4_K_M',
    alternatives: ['gemma4:e2b-it-q4_K_M', 'qwen3.5:2b-q4_K_M', 'qwen3:1.7b'],
    numCtx: 8192,
    dense: true,
  },
]

/**
 * Qualidade dos modelos da tabela, do melhor para o mais simples. O teste de
 * velocidade recomenda o primeiro desta lista que roda num ritmo bom.
 */
export const QUALITY_ORDER = [
  'qwen3.8:27b-q8_0',
  'qwen3.8:27b-q4_K_M',
  'gemma4:31b-it-q4_K_M',
  'gemma4:26b-a4b-it-qat',
  'gemma4:12b-it-q8_0',
  'gemma4:12b-it-q4_K_M',
  'gemma4:e4b-it-q4_K_M',
  'gemma4:e2b-it-q4_K_M',
  'qwen3.5:2b-q4_K_M',
  'qwen3:1.7b',
]

/** O mais leve que enxerga bem: empresta os olhos quando o modelo da conversa só lê texto. */
export const EYES = 'qwen3.5:2b-q4_K_M'

/** Posição na ordem de qualidade; modelo fora da tabela fica no fim. */
export function qualityRank(model: string): number {
  const i = QUALITY_ORDER.indexOf(model)
  return i < 0 ? QUALITY_ORDER.length : i
}

export function pickTier(gpus: GpuInfo[], ramGb: number): TierInfo {
  // Só a NVIDIA tem aceleração garantida no Ollama; outras placas o teste confirma.
  const vram = Math.max(0, ...gpus.filter((g) => g.vendor === 'nvidia').map((g) => g.vramGb))
  const tier = TIERS.find((t) => vram >= t.minVramGb) ?? (TIERS.at(-1) as Tier)
  const { minVramGb: _min, ...info } = tier
  // Sem placa e com pouca memória, o modelo menor.
  if (info.id === 'cpu' && ramGb < 12) return { ...info, model: 'gemma4:e2b-it-q4_K_M', alternatives: ['qwen3.5:2b-q4_K_M', 'qwen3:1.7b'] }
  return info
}

export function tierModels(): Set<string> {
  return new Set(TIERS.flatMap((t) => [t.model, ...t.alternatives]).concat('gemma4:e2b-it-q4_K_M'))
}

/** Amostragem recomendada nos cartões oficiais de cada família. */
export function samplingFor(family: string | null, thinking: boolean): Record<string, number> {
  const f = (family ?? '').toLowerCase()
  if (f.startsWith('qwen')) {
    return thinking
      ? { temperature: 1.0, top_p: 0.95, top_k: 20, min_p: 0 }
      : { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.5 }
  }
  if (f.startsWith('gemma')) return { temperature: 1.0, top_p: 0.95, top_k: 64 }
  return { temperature: 0.7, top_p: 0.9 }
}

/** Para olhar uma foto: pouco sorteio, porque inventar o que não está nela é o pior erro. */
export const LOOKING_SAMPLING = { temperature: 0.3, top_p: 0.9 }

/** Extração de dossiê e perfil: previsível, sem criatividade. */
export const EXTRACTION_SAMPLING = { temperature: 0.2, top_p: 0.9 }

const LEVELS = ['off', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const rank = (level: string) => {
  const i = LEVELS.indexOf(level.toLowerCase())
  return i < 0 ? 4 : i
}

/**
 * Valor do parâmetro `think` para a profundidade pedida, a partir do que o modelo
 * declara em /api/show. Sem pensamento, o parâmetro não vai.
 */
export function thinkParam(details: ModelDetails, depth: Depth): boolean | string | undefined {
  if (!details.capabilities.includes('thinking')) return undefined
  const values = details.thinkingValues ?? [false, true]
  const levels = values.filter((v): v is string => typeof v === 'string').sort((a, b) => rank(a) - rank(b))
  if (depth === 'rapido') {
    if (values.includes(false)) return false
    return levels[0]
  }
  if (levels.length) return levels.at(-1)
  return true
}

/**
 * O `think` de uma leitura antecipada. O Qwen 3.5 só retoma uma leitura de um ponto que fica 4
 * tokens antes do fim do pedido. Com o pensamento ligado, o modelo da conversa termina 2 tokens
 * antes, e esse ponto cai bem onde a próxima fala começa: sem isto, ele releria tudo.
 * Nas outras famílias, ligar o pensamento muda o começo do pedido e perderia a leitura.
 */
export function warmThink(details: ModelDetails, think: boolean | string | undefined): boolean | string | undefined {
  return think === false && (details.family ?? '').toLowerCase().startsWith('qwen') ? true : think
}
