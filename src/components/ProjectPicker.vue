<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Check, Folder, FolderPlus } from 'lucide-vue-next'
import { moveSession, store } from '@/store'
import { toast, toastError, ui } from '@/ui'

const list = ref<HTMLElement | null>(null)
const session = computed(() => store.sessions.find((s) => s.id === ui.movingSession) ?? null)
const options = computed(() => [{ id: null as string | null, name: 'Nenhum projeto' }, ...store.projects.map((p) => ({ id: p.id as string | null, name: p.name }))])

watch(
  () => ui.movingSession,
  (id) => {
    if (id) void nextTick(() => list.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
  },
)

function close() {
  ui.movingSession = null
}

async function choose(projectId: string | null, name: string) {
  const current = session.value
  close()
  if (!current || current.projectId === projectId) return
  try {
    await moveSession(current.id, projectId)
    toast(projectId ? `Conversa movida para ${name}` : 'Conversa fora de projetos')
  } catch (error) {
    toastError(error)
  }
}

function createNew() {
  const id = ui.movingSession
  close()
  if (id) ui.projectForm = { id: null, moveSession: id }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const buttons = [...(list.value?.querySelectorAll<HTMLElement>('button') ?? [])]
  const at = buttons.indexOf(document.activeElement as HTMLElement)
  buttons[(at + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
}
</script>

<template>
  <Transition name="fundo">
    <div v-if="session" class="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-6" @mousedown.self="close" @keydown="onKeydown">
      <div
        ref="list"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mover-titulo"
        class="entra flex max-h-full w-full max-w-[380px] flex-col rounded-2xl border hairline bg-card p-2 shadow-float"
      >
        <h2 id="mover-titulo" class="px-3 pb-2 pt-2.5 text-[14px] font-medium leading-5">{{ session.projectId ? 'Mudar de projeto' : 'Mover para um projeto' }}</h2>
        <div role="radiogroup" aria-labelledby="mover-titulo" class="min-h-0 overflow-y-auto">
          <button
            v-for="option in options"
            :key="option.id ?? 'nenhum'"
            type="button"
            role="radio"
            :aria-checked="session.projectId === option.id"
            class="flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[14px] transition-colors hover:bg-fg/6"
            :class="option.id ? 'text-fg' : 'text-fg-2'"
            @click="choose(option.id, option.name)"
          >
            <Folder v-if="option.id" :size="16" :stroke-width="1.5" class="shrink-0 text-fg-3" />
            <span v-else class="size-4 shrink-0" />
            <span class="min-w-0 flex-1 truncate">{{ option.name }}</span>
            <Check v-if="session.projectId === option.id" :size="16" :stroke-width="1.5" class="shrink-0 text-accent-ink" />
          </button>
        </div>
        <div class="mt-1 border-t hairline pt-1">
          <button
            type="button"
            class="flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[14px] transition-colors hover:bg-fg/6"
            @click="createNew"
          >
            <FolderPlus :size="16" :stroke-width="1.5" class="shrink-0 text-fg-3" />
            Novo projeto
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
