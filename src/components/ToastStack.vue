<script setup lang="ts">
import { CircleAlert, X } from 'lucide-vue-next'
import { dismissToast, toasts, type Toast } from '@/ui'

function runAction(item: Toast) {
  item.action?.run()
  dismissToast(item.id)
}
</script>

<template>
  <div
    class="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[min(380px,calc(100vw-40px))] flex-col gap-2"
    aria-live="polite"
  >
    <TransitionGroup name="surge">
      <div
        v-for="item in toasts"
        :key="item.id"
        class="pointer-events-auto flex items-start gap-3 rounded-xl border hairline bg-card px-4 py-3 text-[14px] leading-5 shadow-float"
        :role="item.tone === 'erro' ? 'alert' : 'status'"
      >
        <CircleAlert v-if="item.tone === 'erro'" :size="16" :stroke-width="1.5" class="mt-0.5 shrink-0 text-bad" />
        <p class="min-w-0 flex-1">{{ item.text }}</p>
        <button
          v-if="item.action"
          type="button"
          class="shrink-0 text-[13px] font-medium text-accent-ink hover:underline"
          @click="runAction(item)"
        >
          {{ item.action.label }}
        </button>
        <button
          type="button"
          class="-mr-1 shrink-0 rounded text-fg-3 transition-colors hover:text-fg"
          aria-label="Fechar aviso"
          @click="dismissToast(item.id)"
        >
          <X :size="16" :stroke-width="1.5" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>
