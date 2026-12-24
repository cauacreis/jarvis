import type { GestureName } from './types'

// Como cada gesto se chama e como se faz, para a tela de Ajustes e para o aviso no canto da tela.

export const GESTURE_NAMES: Record<GestureName, string> = {
  acenar: 'Acenar',
  ligar: 'Telefone com a mão',
  mao: 'Mão aberta',
  joinha: 'Joinha',
  negativo: 'Polegar para baixo',
  silencio: 'Dedo nos lábios',
  paz: 'Paz e amor',
  ok: 'Ok com a mão',
  rock: 'Rock',
  tres: 'Três dedos',
  quatro: 'Quatro dedos',
  punho: 'Punho fechado',
  um: 'Um dedo',
}
