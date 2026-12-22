<script setup lang="ts">
import { computed } from 'vue'
import { renderMarkdown } from '@/markdown'

const props = defineProps<{ text: string }>()
const html = computed(() => renderMarkdown(props.text))
</script>

<template>
  <!-- O HTML vem do Markdown sem HTML de origem e passa pelo DOMPurify. -->
  <div class="prose-j" v-html="html" />
</template>
