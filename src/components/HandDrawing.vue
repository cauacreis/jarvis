<script setup lang="ts">
import { computed, useId } from 'vue'
import type { GestureName } from '@shared/types'

// Cada gesto em contorno. A mão é feita de traços grossos com um mais fino recortado por dentro: as
// partes que se tocam viram uma forma só, e o desenho acompanha a cor do texto.

const props = defineProps<{ gesture: GestureName }>()
const id = useId()

const PALM = 'M14 22H27V31L23 35H17L14 31Z'
const FINGERS = {
  indicador: 'M14 22L9.5 8',
  medio: 'M18.4 22L17 4.5',
  anelar: 'M22.8 22L24.8 5.5',
  minimo: 'M27 23L32.5 11',
} as const
type Finger = keyof typeof FINGERS
const ORDER = Object.keys(FINGERS) as Finger[]
/** Entre um dedo dobrado e o seguinte. */
const FOLDS = ['M16.2 20V26', 'M20.6 20V26', 'M24.9 20V26']
const THUMB_OUT = 'M14.5 31L8 27L4.5 21'
const THUMB_IN = 'M13.5 30.5L20.5 29'

/** Os dedos abertos e o que o polegar faz. */
const HANDS: Partial<Record<GestureName, { open: Finger[]; thumb: string; extra?: string }>> = {
  acenar: { open: ORDER, thumb: THUMB_OUT },
  mao: { open: ORDER, thumb: THUMB_OUT },
  quatro: { open: ORDER, thumb: THUMB_IN },
  tres: { open: ['indicador', 'medio', 'anelar'], thumb: THUMB_IN },
  paz: { open: ['indicador', 'medio'], thumb: THUMB_IN },
  rock: { open: ['indicador', 'minimo'], thumb: THUMB_IN },
  um: { open: ['indicador'], thumb: THUMB_IN },
  silencio: { open: ['indicador'], thumb: THUMB_IN },
  punho: { open: [], thumb: THUMB_IN },
  ligar: { open: ['minimo'], thumb: THUMB_OUT },
  // O polegar e o indicador fecham um círculo.
  ok: { open: ['medio', 'anelar', 'minimo'], thumb: '', extra: 'M14.4 23A5.4 5.4 0 1 1 3.6 23A5.4 5.4 0 1 1 14.4 23' },
}

const shape = computed(() => {
  const hand = HANDS[props.gesture]
  // De lado, com o polegar para cima; para baixo é a mesma mão virada.
  if (!hand) return { under: ['M13 20H27V33H13Z', 'M15 21L17.5 13.5L17 6.5'], folds: ['M20.5 22.6H29.4', 'M20.5 26.6H29.4', 'M20.5 30.6H29.4'], over: '' }
  const { open, thumb, extra } = hand
  const closed = (finger: Finger | undefined) => !!finger && !open.includes(finger) && !(extra && finger === 'indicador')
  return {
    under: [PALM, ...open.map((finger) => FINGERS[finger]), ...(thumb === THUMB_OUT ? [thumb] : []), ...(extra ? [extra] : [])],
    folds: FOLDS.filter((_, i) => closed(ORDER[i]) && closed(ORDER[i + 1])),
    over: thumb === THUMB_IN ? thumb : '',
  }
})
const PLACE: Partial<Record<GestureName, string>> = {
  negativo: 'matrix(1 0 0 -1 0 40)',
  acenar: 'translate(5.6 6) rotate(8 20 24) scale(0.76)',
  silencio: 'translate(8 11) scale(0.7)',
}
</script>

<template>
  <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
    <mask :id="id" maskUnits="userSpaceOnUse" x="0" y="0" width="40" height="40">
      <g :transform="PLACE[gesture]" fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path v-for="d in shape.under" :key="`fora${d}`" :d="d" stroke="#fff" stroke-width="6" />
        <path v-for="(d, i) in shape.under" :key="`dentro${d}`" :d="d" stroke="#000" stroke-width="3" :fill="i ? 'none' : '#000'" />
        <path v-for="d in shape.folds" :key="d" :d="d" stroke="#fff" stroke-width="1.5" />
        <template v-if="shape.over">
          <path :d="shape.over" stroke="#fff" stroke-width="6" />
          <path :d="shape.over" stroke="#000" stroke-width="3" />
        </template>
      </g>
    </mask>
    <rect width="40" height="40" fill="currentColor" :mask="`url(#${id})`" />
    <g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.6">
      <!-- A boca, atrás do dedo -->
      <path v-if="gesture === 'silencio'" d="M4 16.5Q7 19.6 11 20.4M19.5 20.4Q23.5 19.6 26.5 16.5" />
      <!-- O vai e vem -->
      <path v-if="gesture === 'acenar'" d="M3.5 17Q2 11 6 6M37.5 20Q39 14 35.5 8.5" />
    </g>
  </svg>
</template>
