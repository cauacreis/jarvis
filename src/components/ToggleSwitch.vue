<script setup lang="ts">
defineProps<{ on: boolean; label: string; disabled?: boolean }>()
const emit = defineEmits<{ change: [on: boolean] }>()
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="on"
    :aria-label="label"
    :disabled="disabled"
    class="relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-45"
    :class="on ? 'bg-accent' : 'bg-fg/20'"
    @click="emit('change', !on)"
  >
    <span class="absolute left-0.5 top-0.5 size-4 rounded-full transition-transform" :class="on ? 'translate-x-4 bg-on-accent' : 'bg-fg'" />
  </button>
</template>
