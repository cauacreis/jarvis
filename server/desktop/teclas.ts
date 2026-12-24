// Teclas e combinações, do jeito que a pessoa fala ou digita.

import { fold } from './texto'

const NAMES: Record<string, string> = {
  control: 'ctrl',
  escape: 'esc',
  windows: 'win',
  return: 'enter',
  del: 'delete',
  space: 'espaco',
  'seta para cima': 'cima',
  'seta para baixo': 'baixo',
  'seta para a esquerda': 'esquerda',
  'seta para a direita': 'direita',
}
const KEY = /^(ctrl|alt|shift|win|enter|tab|esc|espaco|backspace|delete|insert|home|end|pageup|pagedown|esquerda|direita|cima|baixo|f([1-9]|1[0-9]|2[0-4])|[a-z0-9])$/
const MODIFIERS = ['ctrl', 'alt', 'shift', 'win']

/** "Control C" e "ctrl + c" viram "ctrl+c"; o que não é tecla dá nulo. */
export function keyCombo(text: string): string | null {
  let plain = fold(text).trim()
  for (const [name, key] of Object.entries(NAMES)) plain = plain.replace(new RegExp(`\\b${name}\\b`, 'g'), key)
  const parts = plain.split(/\s*\+\s*|\s+(?:mais |e )?/).filter(Boolean)
  return parts.length && parts.length <= 4 && parts.every((p) => KEY.test(p)) ? parts.join('+') : null
}

/** O atalho que chama o assistente: "ctrl+alt+j" vira "Ctrl+Alt+J". Uma tecla solta tiraria ela de todos os programas. */
export function normalizeHotkey(text: string): string | null {
  const parts = keyCombo(text)?.split('+') ?? []
  const held = MODIFIERS.filter((m) => parts.includes(m))
  const keys = parts.filter((p) => !MODIFIERS.includes(p))
  const alone = /^f\d+$/.test(keys[0] ?? '')
  if (keys.length !== 1 || held.length + 1 !== parts.length || (!held.some((m) => m !== 'shift') && !alone)) return null
  return [...held, keys[0] as string].map((k) => (k as string).replace(/^./, (c) => c.toUpperCase())).join('+')
}
