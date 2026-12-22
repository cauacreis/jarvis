// Captura do microfone para a ligação. Roda na linha de áudio do navegador:
// filtra os agudos, reduz para 16 kHz, converte para 16 bits e entrega quadros de
// 20 ms. O áudio só vai para o servidor do próprio app, em 127.0.0.1.

const SAIDA_HZ = 16000
const QUADRO = 320 // 20 ms a 16 kHz
const CORTE_HZ = 7000

class VozCaptura extends AudioWorkletProcessor {
  constructor() {
    super()
    this.passo = sampleRate / SAIDA_HZ
    this.t = 0
    this.anterior = 0
    const alfa = 1 - Math.exp((-2 * Math.PI * CORTE_HZ) / sampleRate)
    this.alfa = Math.min(1, alfa)
    this.f1 = 0
    this.f2 = 0
    this.quadro = new Int16Array(QUADRO)
    this.n = 0
  }

  emitir(valor) {
    const v = valor > 1 ? 1 : valor < -1 ? -1 : valor
    this.quadro[this.n++] = Math.round(v * 32767)
    if (this.n === QUADRO) {
      this.port.postMessage(this.quadro.buffer, [this.quadro.buffer])
      this.quadro = new Int16Array(QUADRO)
      this.n = 0
    }
  }

  process(inputs) {
    const canal = inputs[0] && inputs[0][0]
    if (!canal) return true
    for (let i = 0; i < canal.length; i++) {
      // Dois passa-baixas simples em série: evita que agudos virem ruído ao reduzir a taxa.
      this.f1 += this.alfa * (canal[i] - this.f1)
      this.f2 += this.alfa * (this.f1 - this.f2)
      const atual = this.f2
      while (this.t <= 1) {
        this.emitir(this.anterior + (atual - this.anterior) * this.t)
        this.t += this.passo
      }
      this.t -= 1
      this.anterior = atual
    }
    return true
  }
}

registerProcessor('voz-captura', VozCaptura)
