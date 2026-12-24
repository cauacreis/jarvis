import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { voicePaths } from '../server/voz/servico'

// A parte do serviço de voz que decide o que foi ouvido, com o detector e o reconhecimento de
// mentira. Precisa do Python que a instalação da voz cria; sem ele, estes testes ficam de fora.

const paths = voicePaths(join(import.meta.dir, '..', 'voz'))

function python<T>(code: string): T {
  const load = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("servico", ${JSON.stringify(paths.script)})
S = importlib.util.module_from_spec(spec); spec.loader.exec_module(S)
`
  const run = Bun.spawnSync([paths.python, '-X', 'utf8', '-c', load + code])
  if (run.exitCode !== 0) throw new Error(run.stderr.toString())
  return JSON.parse(run.stdout.toString()) as T
}

describe.skipIf(!existsSync(paths.python))('o que foi ouvido', () => {
  test('a limpeza tira o código inventado e deixa os números falados', () => {
    const heard = ['RKA4JL Oi, tudo bem?', 'RKA4JL', '. 12345', '012345, testando.', '50000 reais por mês', '<unk> Alô.', 'PADARIA nova']
    expect(python<string[]>(`print(json.dumps([S.limpar(t) for t in ${JSON.stringify(heard)}]))`)).toEqual([
      'Oi, tudo bem?',
      '',
      '12345',
      '012345, testando.',
      '50000 reais por mês',
      'Alô.',
      'PADARIA nova',
    ])
  })

  // O detector de fala errava com o microfone de verdade, e o áudio era recusado sem ninguém ouvir.
  test('o detector não veta sozinho: com som, quem decide é o reconhecimento', () => {
    const result = python<Record<string, { text: string; asked: string[]; voiced: number }>>(`
import numpy as np
from concurrent.futures import Future
class Detector:
    def __init__(self, p): self.p = p
    def zerar(self): pass
    def alimentar(self, audio): return [(None, self.p) for _ in range(len(audio) // S.PEDACO)]
class Transcritor:
    def __init__(self, texto): self.texto = texto; self.pedidos = []
    def responde(self, nome):
        self.pedidos.append(nome); f = Future(); f.set_result({"texto": self.texto, "segundos": 0}); return f
    def pedir(self, audio): return self.responde("tentativa")
    def pedir_fala(self, audio): return self.responde("fala")
class Saida:
    def evento(self, **e): self.ultimo = e
def ouvir(prob, volume, texto):
    saida, t = Saida(), Transcritor(texto)
    som = (np.sin(np.arange(2 * S.TAXA_MIC) / 9) * volume * 32767).astype("<i2").tobytes()
    S.Ditado(saida, t, Detector(prob), np).transcrever(1, som)
    return {"text": saida.ultimo["texto"], "asked": t.pedidos, "voiced": saida.ultimo["voz"]}
print(json.dumps({
    "voz": ouvir(0.9, 0.3, "Oi."),
    "detector em dúvida": ouvir(0.2, 0.3, "Oi."),
    "silêncio": ouvir(0.01, 0.0005, "Oi."),
    "barulho": ouvir(0.2, 0.3, ""),
    "voz sem texto": ouvir(0.9, 0.3, ""),
}))
`)
    expect(result.voz).toEqual({ text: 'Oi.', asked: ['fala'], voiced: 2 })
    expect(result['detector em dúvida']).toEqual({ text: 'Oi.', asked: ['tentativa'], voiced: 0 })
    expect(result['silêncio']).toEqual({ text: '', asked: [], voiced: 0 })
    expect(result.barulho).toEqual({ text: '', asked: ['tentativa'], voiced: 0 })
    // Já houve segunda chance na própria fala: o áudio inteiro não é lido outra vez.
    expect(result['voz sem texto']).toEqual({ text: '', asked: ['fala'], voiced: 2 })
  })

  test('os jeitos de escrever o nome que o modelo pode ter ouvido', () => {
    const forms = python<Record<string, string[]>>(`print(json.dumps({n: S.Nome.grafias(S.Nome, n) for n in ["jarvis", "sexta feira", "zé", "bob"]}))`)
    expect(forms).toEqual({
      jarvis: ['Jarvis', 'Járvis', 'Javis', 'Jávis'],
      'sexta feira': ['Sexta feira', 'Séxta feira'],
      zé: ['Zé'],
      bob: ['Bob', 'Bób'],
    })
  })

  // Esperando o nome: o microfone está aberto o dia todo, então o que não é com ele não pode sair.
  test('sem o nome, nada do que se diz por perto vira texto', () => {
    type Heard = { events: string[]; searches: number; transcribed: number; mode: string; seconds: number }
    const result = python<Record<string, Heard>>(`
import numpy as np
from concurrent.futures import Future
MS = S.PEDACO_MS
pronto = lambda v: (lambda f: (f.set_result(v), f)[1])(Future())
class Detector:
    def zerar(self): pass
class Transcritor:
    def __init__(self, texto): self.texto, self.vezes, self.ultimo_tempo, self.som = texto, 0, 0.0, 0
    def responde(self, audio):
        self.vezes += 1; self.som = len(audio); return pronto({"texto": self.texto, "segundos": 0})
    pedir = pedir_fala = responde
class Nome:
    def __init__(self, fim_ms): self.fim_ms, self.vezes = fim_ms, 0
    def escolher(self, nome, sensibilidade): self.nome = nome
    def pedir(self, audio):
        self.vezes += 1; return pronto((self.fim_ms is not None, 0.0, (self.fim_ms or 0) * 16))
class Saida:
    def __init__(self): self.eventos = []
    def evento(self, **e): self.eventos.append(e["ev"] + (":" + e["motivo"] if "motivo" in e else ":" + e["texto"] if "texto" in e else ""))
S.Nome = lambda transcritor, np: None
def ouvir(sons, fim_ms, texto="Abre o Spotify."):
    "sons: pares (ms, volume); volume 0 é silêncio."
    saida, t, nome = Saida(), Transcritor(texto), Nome(fim_ms)
    o = S.Ouvido(saida, t, Detector(), np); o.nome = nome
    o.configurar({"modo": "espera", "nome": "Jarvis", "sensibilidade": "normal"})
    for ms, volume in sons:
        for _ in range(ms // MS):
            pedaco = np.full(S.PEDACO, volume, dtype=np.float32)
            (o.esperar if o.modo == "espera" else o.passo)(pedaco, 0.9 if volume else 0.0)
            o.checar_final()
    return {"events": saida.eventos, "searches": nome.vezes, "transcribed": t.vezes, "mode": o.modo, "seconds": round(t.som / S.TAXA_MIC, 1)}
print(json.dumps({
    "conversa alheia": ouvir([(3000, .1), (800, 0), (4000, .1), (800, 0)], None),
    "nome e pedido": ouvir([(320, 0), (2400, .1), (1200, 0)], 800),
    "só o nome": ouvir([(320, 0), (640, .1), (1600, 0)], 840),
    "nome, pausa e pedido": ouvir([(320, 0), (640, .1), (320, 0), (1600, .1), (1200, 0)], 840),
    "alguém mais alto que a TV": ouvir([(9000, .02), (1600, .2), (400, 0)], None),
    "a TV sozinha": ouvir([(9000, .02)], None),
}))
`)
    const quiet = { transcribed: 0, mode: 'espera', events: [] as string[], seconds: 0 }
    expect(result['conversa alheia']).toEqual({ ...quiet, searches: 2 })
    expect(result['a TV sozinha']).toEqual({ ...quiet, searches: 1 })
    expect(result['alguém mais alto que a TV']).toEqual({ ...quiet, searches: 2 })

    expect(result['nome e pedido']).toMatchObject({ mode: 'maos-livres', searches: 1 })
    expect(result['nome e pedido']?.events.filter((e) => !e.startsWith('parcial'))).toEqual(['chamou', 'fala_inicio', 'fala_pausa', 'fala_fim', 'final:Abre o Spotify.'])
    // O nome fica de fora do que é transcrito: 2,4 s de fala menos os 0,6 s dele, mais a pausa.
    expect(result['nome e pedido']?.seconds).toBeCloseTo(2.1, 0)

    expect(result['só o nome']?.events).toEqual(['chamou', 'descartado:nome'])
    expect(result['nome, pausa e pedido']?.events[0]).toBe('chamou')
    expect(result['nome, pausa e pedido']?.events.at(-1)).toBe('final:Abre o Spotify.')
  })
})
