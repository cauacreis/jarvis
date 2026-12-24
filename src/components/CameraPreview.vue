<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { attachPreview, camera } from '@/camera'

const video = ref<HTMLVideoElement | null>(null)
onMounted(() => attachPreview(video.value))
onBeforeUnmount(() => attachPreview(null))
</script>

<template>
  <div class="relative aspect-video overflow-hidden rounded-lg bg-black">
    <!-- Espelhada, como em qualquer chamada de vídeo: mover o objeto fica natural. A foto sai do lado certo. -->
    <video ref="video" autoplay muted playsinline class="size-full -scale-x-100 object-contain" aria-label="O que a câmera está vendo" />
    <p v-if="camera.phase === 'abrindo'" class="absolute inset-0 flex items-center justify-center text-[13px] text-white/70" role="status">
      Abrindo a câmera
    </p>
  </div>
</template>
