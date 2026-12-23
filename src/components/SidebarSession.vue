<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import type { Session } from '@shared/types'
import { isBusy, sessionTitle } from '@/store'
import { SESSION_DRAG, ui, when } from '@/ui'

const props = defineProps<{ session: Session; nested?: boolean }>()
const route = useRoute()
const current = computed(() => route.path === `/s/${props.session.id}`)

// Arrastar até um projeto; quem usa teclado tem o mesmo no menu da conversa.
function onDragStart(event: DragEvent) {
  if (props.session.kind !== 'ideia' || !event.dataTransfer) return
  event.dataTransfer.setData(SESSION_DRAG, props.session.id)
  event.dataTransfer.effectAllowed = 'move'
  ui.draggingSession = props.session.id
}
</script>

<template>
  <RouterLink
    :to="`/s/${session.id}`"
    class="flex h-9 items-center gap-2 rounded-lg pr-2 text-[14px] transition-colors"
    :class="[nested ? 'pl-8' : 'pl-2', current ? 'bg-raised text-fg shadow-top' : 'text-fg-2 hover:bg-fg/5 hover:text-fg']"
    :aria-current="current ? 'page' : undefined"
    :draggable="session.kind === 'ideia'"
    @dragstart="onDragStart"
    @dragend="ui.draggingSession = null"
  >
    <span class="min-w-0 flex-1 truncate">{{ sessionTitle(session) }}</span>
    <span v-if="isBusy(session.id)" class="ponto-vivo size-1.5 shrink-0 rounded-full bg-accent" role="img" aria-label="Respondendo" />
    <span v-else class="meta shrink-0">{{ when(session.updatedAt) }}</span>
  </RouterLink>
</template>
