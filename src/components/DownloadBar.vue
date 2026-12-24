<script setup lang="ts">
defineProps<{ status: string; percent: number | null; transferred: string }>()
const emit = defineEmits<{ cancel: [] }>()
</script>

<template>
  <div>
    <div class="flex items-center justify-between text-[13px]">
      <span class="text-fg-2" role="status">{{ status }}</span>
      <span class="meta">{{ percent !== null ? `${percent}%` : '' }}</span>
    </div>
    <div class="mt-2 h-1 overflow-hidden rounded-full bg-fg/8">
      <div class="h-full origin-left rounded-full bg-accent transition-transform duration-300" :style="{ transform: `scaleX(${(percent ?? 0) / 100})` }" />
    </div>
    <div class="mt-2 flex items-center justify-between">
      <span class="meta">{{ transferred }}</span>
      <button type="button" class="btn btn-quiet btn-xs" @click="emit('cancel')">Cancelar</button>
    </div>
  </div>
</template>
