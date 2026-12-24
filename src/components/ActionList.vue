<script setup lang="ts">
import { Ban, Check, CircleAlert, LoaderCircle } from 'lucide-vue-next'
import type { ActionRecord } from '@shared/types'

/** "said" é a resposta logo abaixo: o motivo que ela já conta não se repete aqui. */
defineProps<{ actions: ActionRecord[]; said?: string }>()

const LOOK = {
  fazendo: { icon: LoaderCircle, color: 'animate-spin text-fg-3', label: 'Fazendo' },
  feito: { icon: Check, color: 'text-good', label: 'Feito' },
  falhou: { icon: CircleAlert, color: 'text-bad', label: 'Não deu certo' },
  recusado: { icon: Ban, color: 'text-fg-3', label: 'Não autorizado' },
} as const
</script>

<template>
  <ul class="mb-3 divide-y divide-fg/8 rounded-xl border hairline bg-card" aria-label="O que foi feito no computador">
    <li v-for="action in actions" :key="action.id" class="flex gap-2.5 px-3 py-2 text-[13px] leading-5">
      <component
        :is="LOOK[action.state].icon"
        :size="16"
        :stroke-width="1.5"
        class="mt-0.5 shrink-0"
        :class="LOOK[action.state].color"
        :aria-label="LOOK[action.state].label"
      />
      <p class="min-w-0 break-words">
        {{ action.title }}
        <span v-if="action.detail && !said?.includes(action.detail)" class="text-fg-3">· {{ action.detail }}</span>
      </p>
    </li>
  </ul>
</template>
