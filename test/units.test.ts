import { describe, expect, test } from 'bun:test'
import { loadConfig } from '../server/config'
import { Router } from '../server/http'
import { expandUserContent, fitTranscript, parseProfileProposals } from '../server/jarvis/prompts'
import { buildWindow, estimateTokens, truncateMiddle } from '../server/jarvis/window'
import { isIntegrated, mergeGpus, parseNvidiaSmi, parseWindowsReport, vendorOf } from '../server/llm/hardware'
import { readNdjson } from '../server/llm/ndjson'
import type { ModelDetails } from '../server/llm/modelo'
import { countWords, judge, recommend } from '../server/llm/speed'
import { pickTier, qualityRank, QUALITY_ORDER, samplingFor, thinkParam, TIERS } from '../server/llm/tiers'
import type { GpuInfo, SpeedResult } from '../shared/types'

const nv = (name: string, vramGb: number): GpuInfo => ({ name, vramGb, vendor: 'nvidia', integrated: false })

describe('janela de contexto', () => {
  const history = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', content: `fala ${i} `.repeat(60) }))

  test('a última fala sempre entra e as antigas saem primeiro', () => {
    const { messages, dropped } = buildWindow('sistema', history, 4096, 1024)
    expect(messages[0]).toEqual({ role: 'system', content: 'sistema' })
    expect(messages.at(-1)?.content).toBe(history.at(-1)?.content as string)
    expect(dropped).toBeGreaterThan(0)
    const used = messages.reduce((sum, m) => sum + estimateTokens(m.content), 0)
    expect(used).toBeLessThanOrEqual(4096 - 1024 + estimateTokens('sistema'))
  })

  test('uma última fala enorme é cortada no meio, não descartada', () => {
    const huge = [{ role: 'user' as const, content: `começo ${'x'.repeat(100_000)} fim` }]
    const { messages } = buildWindow('s', huge, 4096, 1024)
    const last = messages.at(-1)?.content ?? ''
    expect(last.startsWith('começo')).toBe(true)
    expect(last.endsWith('fim')).toBe(true)
    expect(last).toContain('trecho omitido')
  })

  test('texto curto não é cortado', () => {
    expect(truncateMiddle('curto', 100)).toBe('curto')
  })
})

describe('tabela de placas', () => {
  test('escolhe pela maior placa', () => {
    expect(pickTier([nv('RTX 4090', 24)], 64).id).toBe('gpu-24')
    expect(pickTier([nv('RTX 5090', 32)], 64).id).toBe('gpu-32')
    expect(pickTier([nv('A', 8), nv('B', 16)], 32).id).toBe('gpu-16')
    expect(pickTier([nv('RTX 3060', 12)], 32).id).toBe('gpu-12')
    expect(pickTier([nv('RTX 4060', 8)], 32).id).toBe('gpu-8')
    expect(pickTier([nv('GTX 1650', 4)], 32).id).toBe('cpu')
  })

  test('placa que não é NVIDIA não sobe de faixa sozinha: o teste de velocidade confirma', () => {
    const amd: GpuInfo = { name: 'AMD Radeon RX 7900 XTX', vramGb: 24, vendor: 'amd', integrated: false }
    expect(pickTier([amd], 32).id).toBe('cpu')
  })

  test('todo modelo da tabela está na ordem de qualidade', () => {
    for (const tier of TIERS) {
      for (const model of [tier.model, ...tier.alternatives]) expect(QUALITY_ORDER).toContain(model)
    }
    expect(qualityRank('qwen3.8:27b-q4_K_M')).toBeLessThan(qualityRank('gemma4:e4b-it-q4_K_M'))
    expect(qualityRank('llama3.2:latest')).toBe(QUALITY_ORDER.length)
  })

  test('sem placa, a memória decide o tamanho', () => {
    expect(pickTier([], 15.4).model).toBe('gemma4:e4b-it-q4_K_M')
    expect(pickTier([], 8).model).toBe('gemma4:e2b-it-q4_K_M')
  })

  test('lê a saída do nvidia-smi', () => {
    expect(parseNvidiaSmi('NVIDIA GeForce RTX 4090, 24564\r\nNVIDIA, Inc. Card, 8192\n\nlixo')).toEqual([
      nv('NVIDIA GeForce RTX 4090', 24),
      nv('NVIDIA, Inc. Card', 8),
    ])
  })

  test('amostragem dos cartões oficiais', () => {
    expect(samplingFor('qwen3', true)).toMatchObject({ temperature: 1, top_p: 0.95, top_k: 20 })
    expect(samplingFor('qwen3', false)).toMatchObject({ temperature: 0.7, top_p: 0.8, presence_penalty: 1.5 })
    expect(samplingFor('gemma4', false)).toMatchObject({ temperature: 1, top_k: 64 })
  })

  test('parâmetro de pensamento conforme o modelo', () => {
    const details = (capabilities: string[], thinkingValues: (boolean | string)[] | null): ModelDetails => ({
      capabilities,
      thinkingValues,
      contextLength: null,
      family: null,
      experts: null,
      billions: null,
    })
    expect(thinkParam(details(['completion'], null), 'profundo')).toBeUndefined()
    expect(thinkParam(details(['thinking'], null), 'rapido')).toBe(false)
    expect(thinkParam(details(['thinking'], null), 'profundo')).toBe(true)
    expect(thinkParam(details(['thinking'], ['high', 'low', 'medium']), 'rapido')).toBe('low')
    expect(thinkParam(details(['thinking'], ['high', 'low', 'medium']), 'profundo')).toBe('high')
  })
})

describe('NDJSON', () => {
  function streamOf(parts: string[]) {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(new TextEncoder().encode(part))
        controller.close()
      },
    })
  }

  test('junta linhas partidas entre pedaços', async () => {
    const out: unknown[] = []
    for await (const item of readNdjson(streamOf(['{"a":', '1}\n{"b"', ':2}\n', '{"c":3}']))) out.push(item)
    expect(out).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }])
  })

  test('parar no meio cancela a leitura', async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('{"x":1}\n'))
      },
      cancel() {
        cancelled = true
      },
    })
    for await (const _ of readNdjson(body)) break
    expect(cancelled).toBe(true)
  })
})

describe('prompts', () => {
  test('ação rápida vira instrução, texto comum fica igual', () => {
    expect(expandUserContent({ content: 'Atacar a ideia', action: 'atacar' })).toContain('pré-mortem')
    expect(expandUserContent({ content: 'Oi', action: null })).toBe('Oi')
  })

  test('transcrição numerada e cortada pelas falas mais recentes', () => {
    const messages = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, role: 'user' as const, content: 'x'.repeat(100), action: null }))
    const text = fitTranscript(messages, 350)
    expect(text).toContain('[fala 10]')
    expect(text).not.toContain('[fala 1]')
  })

  test('propostas de perfil validadas', () => {
    expect(parseProfileProposals('nada', 5)).toEqual([])
    const proposals = parseProfileProposals(
      JSON.stringify({
        observacoes: [
          { tipo: 'pensamento', texto: ' Você decide rápido ', fala: 2 },
          { tipo: 'inventado', texto: 'x', fala: 2 },
          { tipo: 'valores', texto: '', fala: 2 },
          { tipo: 'objetivos', texto: 'Você quer viver disso', fala: 99 },
        ],
      }),
      5,
    )
    expect(proposals).toEqual([
      { kind: 'pensamento', text: 'Você decide rápido', source: 2 },
      { kind: 'objetivos', text: 'Você quer viver disso', source: null },
    ])
  })
})

describe('privacidade da tela', () => {
  test('o corretor e as sugestões do navegador ficam desligados, e nenhum campo religa', async () => {
    const html = await Bun.file('index.html').text()
    expect(html).toMatch(/<html[^>]* spellcheck="false"[^>]* writingsuggestions="false"/)
    for (const file of new Bun.Glob('src/**/*.vue').scanSync('.')) {
      expect([file, /spellcheck|writingsuggestions/i.test(await Bun.file(file).text())]).toEqual([file, false])
    }
  })
})

describe('configuração e rotas', () => {
  test('o Ollama precisa ser local', () => {
    expect(() => loadConfig({ OLLAMA_URL: 'http://192.168.0.10:11434' })).toThrow()
    expect(loadConfig({ OLLAMA_URL: 'http://localhost:11434/' }).ollamaUrl).toBe('http://localhost:11434')
  })

  test('porta inválida é recusada', () => {
    expect(() => loadConfig({ JARVIS_PORT: '80' })).toThrow()
    expect(() => loadConfig({ JARVIS_PORT: 'abc' })).toThrow()
  })

  test('origens do Vite só no modo de desenvolvimento', () => {
    expect(loadConfig({}).devOrigins).toEqual([])
    expect(loadConfig({ JARVIS_DEV: '1' }).devOrigins).toContain('http://127.0.0.1:5173')
  })

  test('rotas: id precisa ser UUID e método errado é diferente de rota inexistente', () => {
    const router = new Router().get('/api/x/:id', () => new Response('ok'))
    expect(router.match('GET', '/api/x/01a29a36-5c18-7037-97e9-e6f1f0c92811')).not.toBeNull()
    expect(router.match('GET', '/api/x/abc')).toBeNull()
    expect(router.match('POST', '/api/x/01a29a36-5c18-7037-97e9-e6f1f0c92811')).toBe('method')
    expect(router.match('GET', '/api/y')).toBeNull()
  })
})

describe('peças do computador', () => {
  test('lê o relatório do Windows, com uma placa só (objeto) ou várias (lista)', () => {
    const one = parseWindowsReport(
      JSON.stringify({
        cpu: 'AMD Ryzen 7 5825U with Radeon Graphics         ',
        cores: 8,
        threads: 16,
        gpus: { name: 'AMD Radeon (TM) Graphics', bytes: 536870912, pnp: 'PCI\\VEN_1002&DEV_15E7' },
      }),
    )
    expect(one.cpu).toEqual({ name: 'AMD Ryzen 7 5825U with Radeon Graphics', cores: 8, threads: 16 })
    expect(one.gpus).toEqual([{ name: 'AMD Radeon (TM) Graphics', vramGb: 0.5, vendor: 'amd', integrated: true }])

    const many = parseWindowsReport(
      JSON.stringify({
        gpus: [
          { name: 'Intel(R) UHD Graphics 770', bytes: 2147483648, pnp: 'PCI\\VEN_8086&DEV_4680' },
          { name: 'NVIDIA GeForce RTX 4070', bytes: 12884901888, pnp: 'PCI\\VEN_10DE&DEV_2786' },
          { name: 'Microsoft Basic Display Adapter', bytes: 0 },
        ],
      }),
    )
    expect(many.gpus.map((g) => [g.vendor, g.integrated, g.vramGb])).toEqual([
      ['intel', true, 2],
      ['nvidia', false, 12],
    ])
  })

  test('relatório quebrado não derruba a leitura', () => {
    expect(parseWindowsReport('isto não é json')).toEqual({ cpu: {}, gpus: [] })
  })

  test('fabricante e placa integrada', () => {
    expect(vendorOf('PCI\\VEN_10DE&DEV_2684')).toBe('nvidia')
    expect(vendorOf('Intel(R) Arc(TM) A770')).toBe('intel')
    expect(isIntegrated('AMD Radeon RX 7800 XT', 'amd', 16)).toBe(false)
    expect(isIntegrated('Intel(R) Arc(TM) A770 Graphics', 'intel', 16)).toBe(false)
    expect(isIntegrated('AMD Radeon(TM) Graphics', 'amd', 2)).toBe(true)
  })

  test('para NVIDIA vale a memória do nvidia-smi', () => {
    const system: GpuInfo[] = [
      { name: 'NVIDIA GeForce RTX 4090', vramGb: 4, vendor: 'nvidia', integrated: false },
      { name: 'Intel(R) UHD Graphics', vramGb: 1, vendor: 'intel', integrated: true },
    ]
    expect(mergeGpus(system, [nv('NVIDIA GeForce RTX 4090', 24)]).map((g) => g.vramGb)).toEqual([24, 1])
    expect(mergeGpus(system, [])).toBe(system)
  })
})

describe('teste de velocidade', () => {
  const result = (model: string, wordsPerSecond: number | null, firstWordSeconds: number | null, ok = true): SpeedResult => {
    const base: SpeedResult = {
      model,
      ok,
      error: ok ? null : 'falhou',
      sizeGb: 1,
      gpuShare: 0,
      loadSeconds: 1,
      firstWordSeconds,
      wordsPerSecond,
      readTokensPerSecond: 100,
      goodForText: false,
      goodForVoice: false,
    }
    return { ...base, ...judge(base) }
  }

  test('conta palavras, não pontuação solta', () => {
    expect(countWords('O primeiro ponto — o aluguel, sem dúvida. 3 meses?')).toBe(9)
  })

  test('ritmo bom para texto e para a ligação', () => {
    expect(judge({ ok: true, wordsPerSecond: 6, firstWordSeconds: 2 })).toEqual({ goodForText: true, goodForVoice: true })
    expect(judge({ ok: true, wordsPerSecond: 4.5, firstWordSeconds: 8 })).toEqual({ goodForText: true, goodForVoice: false })
    expect(judge({ ok: true, wordsPerSecond: 2, firstWordSeconds: 1 })).toEqual({ goodForText: false, goodForVoice: false })
    expect(judge({ ok: false, wordsPerSecond: 9, firstWordSeconds: 1 })).toEqual({ goodForText: false, goodForVoice: false })
  })

  test('recomenda o melhor modelo da tabela que roda no ritmo bom', () => {
    const choice = recommend(
      [result('qwen3:1.7b', 14, 1), result('gemma4:e4b-it-q4_K_M', 6, 3), result('gemma4:12b-it-q4_K_M', 1.5, 20)],
      qualityRank,
    )
    expect(choice.model).toBe('gemma4:e4b-it-q4_K_M')
    expect(choice.reason).toContain('também na ligação')
  })

  test('modelo fora da tabela só ganha se nenhum da tabela servir', () => {
    expect(recommend([result('llama3.2:latest', 12, 1), result('qwen3:1.7b', 9, 1)], qualityRank).model).toBe('qwen3:1.7b')
    expect(recommend([result('llama3.2:latest', 12, 1), result('qwen3:1.7b', 1, 30)], qualityRank).model).toBe('llama3.2:latest')
  })

  test('sem nenhum no ritmo bom, fica o mais rápido; sem nenhum rodando, nenhum', () => {
    const slow = recommend([result('gemma4:12b-it-q4_K_M', 1.5, 20), result('qwen3:1.7b', 3, 15)], qualityRank)
    expect(slow.model).toBe('qwen3:1.7b')
    expect(slow.reason).toContain('Nenhum modelo ficou no ritmo bom')
    expect(recommend([result('qwen3:1.7b', null, null, false)], qualityRank).model).toBeNull()
  })
})
