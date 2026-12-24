<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'

// A espera pela primeira palavra. Se a pergunta pede análise, a reação aparece na hora;
// se só está demorando, o texto muda em vez de ficar parado.
const props = defineProps<{ notice: string | null; startedAt: number; photo?: boolean }>()

const now = ref(Date.now())
const timer = setInterval(() => (now.value = Date.now()), 500)
onBeforeUnmount(() => clearInterval(timer))

const seconds = computed(() => Math.max(0, Math.floor((now.value - props.startedAt) / 1000)))
const text = computed(() => {
  if (seconds.value >= 25) return 'Está demorando mais que o normal neste computador, mas já vem'
  if (props.photo) return seconds.value >= 10 ? 'Ainda olhando a foto' : seconds.value >= 1 ? 'Olhando a foto' : ''
  if (props.notice) return seconds.value >= 10 ? 'Ainda pensando' : props.notice
  if (seconds.value >= 8) return 'Ainda organizando a resposta'
  return seconds.value >= 2 ? 'Só um instante' : ''
})
</script>

<template>
  <p class="flex min-h-6 items-baseline gap-2 text-[14px] text-fg-3" role="status">
    {{ text }}
    <span v-if="seconds >= 4" class="meta tabular-nums" aria-hidden="true">{{ seconds }} s</span>
  </p>
</template>
