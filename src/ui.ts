import { reactive } from 'vue'
import type { GestureName } from '@shared/types'

// Estado de interface que não é dado: avisos, confirmação, paleta e o rastro em foco.

export const ui = reactive({
  paletteOpen: false,
  sidebarOpen: false,
  /** Fala destacada enquanto o ponteiro está sobre um item do dossiê. */
  hoverSeq: null as number | null,
  /** Projeto sendo criado (sem id) ou editado; moveSession entra nele depois de criado. */
  projectForm: null as { id: string | null; moveSession?: string } | null,
  /** Conversa que está escolhendo um projeto. */
  movingSession: null as string | null,
  /** Uma tela pedida de fora desta janela, como ao clicar no aviso de um lembrete. */
  goTo: null as string | null,
  /** O último gesto visto enquanto a pessoa experimenta em Ajustes. */
  gesture: null as { name: GestureName } | null,
  /** Conversa sendo arrastada na lista lateral. */
  draggingSession: null as string | null,
})

/** O que vai junto ao arrastar uma conversa: um tipo só nosso, para não confundir com arquivo ou texto. */
export const SESSION_DRAG = 'application/x-jarvis-sessao'

export interface Toast {
  id: number
  text: string
  tone: 'normal' | 'erro'
  action?: { label: string; run: () => void }
}

export const toasts = reactive<Toast[]>([])
let nextToast = 1

export function toast(text: string, tone: Toast['tone'] = 'normal', action?: Toast['action']) {
  const id = nextToast++
  toasts.push({ id, text, tone, action })
  if (toasts.length > 4) toasts.shift()
  setTimeout(() => dismissToast(id), tone === 'erro' || action ? 8000 : 4000)
}

export function dismissToast(id: number) {
  const index = toasts.findIndex((t) => t.id === id)
  if (index >= 0) toasts.splice(index, 1)
}

export function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Algo deu errado. Tente de novo.'
}

export function toastError(error: unknown) {
  toast(errorText(error), 'erro')
}

export interface ConfirmRequest {
  title: string
  body: string
  confirmLabel: string
  danger: boolean
  resolve: (ok: boolean) => void
}

export const confirmState = reactive<{ current: ConfirmRequest | null }>({ current: null })

export function confirmDialog(options: {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
}): Promise<boolean> {
  confirmState.current?.resolve(false)
  return new Promise((resolve) => {
    confirmState.current = { ...options, danger: options.danger ?? false, resolve }
  })
}

/** Sem a voz instalada, oferece o caminho até ela. Devolve se a pessoa quer ir. */
export function offerVoiceInstall(purpose: string): Promise<boolean> {
  return confirmDialog({
    title: 'A voz ainda não está instalada',
    body: `Para ${purpose}, instale a voz em Ajustes. É cerca de 1 GB, baixado uma vez; depois tudo roda neste computador, sem internet.`,
    confirmLabel: 'Ir para Ajustes',
  })
}

/** Sem um modelo que enxergue, oferece o caminho até ele. */
export function offerEyes(): Promise<boolean> {
  return confirmDialog({
    title: 'Nenhum modelo instalado enxerga fotos',
    body: 'Em Ajustes dá para baixar um. É baixado uma vez; depois as fotos são vistas neste computador, sem internet.',
    confirmLabel: 'Ir para Ajustes',
  })
}

// Formatos

const timeFormat = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' })
const dayFormat = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' })
const fullFormat = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })

export function time(iso: string): string {
  return timeFormat.format(new Date(iso))
}

/** Hora se for hoje, senão o dia: "14:32" ou "18 dez". */
export function when(iso: string): string {
  const date = new Date(iso)
  if (date.toDateString() === new Date().toDateString()) return timeFormat.format(date)
  return dayFormat.format(date).replace('.', '').replace(' de ', ' ')
}

export function fullDate(iso: string): string {
  return fullFormat.format(new Date(iso))
}

export function seconds(ms: number): string {
  return `${decimal.format(ms / 1000)} s`
}

export function gigabytes(n: number): string {
  return `${decimal.format(n)} GB`
}

export function decimalText(n: number): string {
  return decimal.format(n)
}

/** Quanto de conversa cabe na memória do modelo, em palavras aproximadas de português. */
const CONTEXT_WORDS: Record<number, string> = {
  4096: '2,5 mil',
  8192: '5 mil',
  16384: '10 mil',
  32768: '20 mil',
  65536: '40 mil',
  131072: '85 mil',
}
export function contextWords(numCtx: number): string {
  return CONTEXT_WORDS[numCtx] ?? `${Math.round(numCtx / 1500)} mil`
}

export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export interface MenuItem {
  label: string
  icon?: import('vue').Component
  danger?: boolean
  run: () => void
}
