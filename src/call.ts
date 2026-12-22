import { reactive } from 'vue'
import type { CallClientMessage, CallMode, CallServerMessage, CallState } from '@shared/types'
import { applyLiveChat, loadSession, store } from './store'
import { toast } from './ui'

// A ligação no navegador: o microfone vai para o servidor em quadros de 20 ms
// (16 kHz), e a voz do assistente volta frase a frase e toca em sequência. Duas
// trilhas de áudio separadas: pausar a voz não pode parar o microfone.

export type CallPhase = CallState | 'desligada' | 'conectando'

export const call = reactive({
  sessionId: null as string | null,
  phase: 'desligada' as CallPhase,
  muted: false,
  mode: 'maos-livres' as CallMode,
  pressing: false,
  partial: '',
  notice: null as string | null,
  startedAt: 0,
})

/** Para a forma de onda: o microfone e a voz do assistente. */
export const meters: { mic: AnalyserNode | null; voice: AnalyserNode | null } = { mic: null, voice: null }

interface Playing {
  id: number
  source: AudioBufferSourceNode
  startAt: number
  started: boolean
  cancelled: boolean
}

let ws: WebSocket | null = null
let micStream: MediaStream | null = null
let captureCtx: AudioContext | null = null
let playCtx: AudioContext | null = null
let playing: Playing[] = []
let playhead = 0
let ticker: number | null = null

function send(message: CallClientMessage) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
}

export async function startCall(sessionId: string, mode: CallMode) {
  if (call.sessionId) endCall()
  Object.assign(call, {
    sessionId,
    phase: 'conectando',
    muted: false,
    mode,
    pressing: false,
    partial: '',
    notice: null,
    startedAt: Date.now(),
  })
  store.inCall = sessionId
  // As duas trilhas nascem no clique, antes de qualquer espera: o navegador só
  // deixa tocar áudio que começou num gesto da pessoa.
  captureCtx = new AudioContext()
  playCtx = new AudioContext()
  meters.voice = playCtx.createAnalyser()
  meters.voice.fftSize = 512
  meters.voice.connect(playCtx.destination)

  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    })
  } catch (error) {
    const denied = error instanceof DOMException && error.name === 'NotAllowedError'
    fail(
      denied
        ? 'O navegador não liberou o microfone. Libere o microfone para este endereço e ligue de novo.'
        : 'Não encontrei um microfone neste computador.',
    )
    return
  }
  if (call.sessionId !== sessionId || !captureCtx) return

  try {
    await captureCtx.audioWorklet.addModule('/voz-captura.js')
  } catch {
    fail('Não consegui preparar o microfone.')
    return
  }
  if (call.sessionId !== sessionId || !captureCtx || !micStream) return
  const source = captureCtx.createMediaStreamSource(micStream)
  meters.mic = captureCtx.createAnalyser()
  meters.mic.fftSize = 512
  source.connect(meters.mic)
  // Sem saídas: o navegador processa o nó mesmo sem tocar nada.
  const capture = new AudioWorkletNode(captureCtx, 'voz-captura', { numberOfOutputs: 0 })
  capture.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(event.data)
  }
  source.connect(capture)

  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const socket = new WebSocket(`${scheme}://${location.host}/api/ligacao?sessao=${encodeURIComponent(sessionId)}`)
  socket.binaryType = 'arraybuffer'
  ws = socket
  socket.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
    if (typeof event.data === 'string') onMessage(JSON.parse(event.data) as CallServerMessage)
    else onAudio(event.data)
  }
  socket.onclose = (event) => {
    if (ws !== socket) return
    ws = null
    if (call.sessionId === sessionId) fail(event.code === 1000 ? '' : event.reason || 'A ligação caiu.')
  }
  ticker = window.setInterval(tick, 40)
}

function onMessage(message: CallServerMessage) {
  const sessionId = call.sessionId
  if (!sessionId) return
  switch (message.type) {
    case 'estado':
      call.phase = message.estado
      break
    case 'pronto':
      call.notice = null
      break
    case 'parcial':
      call.partial = message.texto
      break
    case 'chat':
      if (message.event.type === 'start') call.partial = ''
      applyLiveChat(sessionId, message.event)
      break
    case 'pausar':
      void playCtx?.suspend()
      break
    case 'continuar':
      void playCtx?.resume()
      break
    case 'calar':
      stopPlayback()
      break
    case 'aviso':
      call.notice = message.texto
      break
    case 'erro':
      call.phase = 'erro'
      call.notice = message.mensagem
      break
    case 'fala':
      break
  }
}

function onAudio(data: ArrayBuffer) {
  if (!playCtx || !meters.voice || data.byteLength < 6) return
  const id = new DataView(data).getUint32(0, true)
  const pcm = new Int16Array(data, 4, Math.floor((data.byteLength - 4) / 2))
  const buffer = playCtx.createBuffer(1, pcm.length, 24_000)
  const channel = buffer.getChannelData(0)
  for (let i = 0; i < pcm.length; i++) channel[i] = (pcm[i] as number) / 32768
  const source = playCtx.createBufferSource()
  source.buffer = buffer
  source.connect(meters.voice)
  const startAt = Math.max(playCtx.currentTime + 0.05, playhead)
  playhead = startAt + buffer.duration
  const item: Playing = { id, source, startAt, started: false, cancelled: false }
  source.onended = () => {
    playing = playing.filter((p) => p !== item)
    if (!item.cancelled) send({ type: 'tocou', id })
  }
  source.start(startAt)
  playing.push(item)
}

/** Avisa quando cada frase começa a tocar: é o que a pessoa já ouviu. */
function tick() {
  if (!playCtx || playCtx.state !== 'running') return
  for (const item of playing) {
    if (!item.started && playCtx.currentTime >= item.startAt) {
      item.started = true
      send({ type: 'tocando', id: item.id })
    }
  }
}

function stopPlayback() {
  for (const item of playing) {
    item.cancelled = true
    try {
      item.source.stop()
    } catch {
      // já tinha terminado
    }
  }
  playing = []
  playhead = 0
  if (playCtx?.state === 'suspended') void playCtx.resume()
}

export function setMuted(on: boolean) {
  call.muted = on
  for (const track of micStream?.getAudioTracks() ?? []) track.enabled = !on
  send({ type: 'mudo', on })
}

export function setMode(mode: CallMode) {
  call.mode = mode
  call.pressing = false
  send({ type: 'modo', modo: mode })
}

export function press(down: boolean) {
  if (call.mode !== 'aperte' || call.pressing === down) return
  call.pressing = down
  send({ type: 'apertar', baixo: down })
}

export function interrupt() {
  send({ type: 'interromper' })
}

export function endCall() {
  send({ type: 'fim' })
  const socket = ws
  ws = null
  socket?.close(1000)
  cleanup()
}

function fail(message: string) {
  if (message) toast(message, 'erro')
  cleanup()
}

function cleanup() {
  const sessionId = call.sessionId
  if (ticker) window.clearInterval(ticker)
  ticker = null
  stopPlayback()
  for (const track of micStream?.getTracks() ?? []) track.stop()
  micStream = null
  void captureCtx?.close().catch(() => {})
  void playCtx?.close().catch(() => {})
  captureCtx = null
  playCtx = null
  meters.mic = null
  meters.voice = null
  if (ws) {
    ws.close(1000)
    ws = null
  }
  Object.assign(call, { sessionId: null, phase: 'desligada', pressing: false, partial: '' })
  if (store.inCall === sessionId) store.inCall = null
  if (sessionId) {
    delete store.streams[sessionId]
    void loadSession(sessionId).catch(() => {})
  }
}
