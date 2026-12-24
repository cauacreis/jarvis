<script setup lang="ts">
import { computed, nextTick, ref, watch, type Component } from 'vue'
import { useRouter } from 'vue-router'
import { Bell, FileText, Folder, FolderPlus, MessageSquare, Search, SlidersHorizontal, SquarePen, UserRound } from 'lucide-vue-next'
import type { Session } from '@shared/types'
import { api } from '@/api'
import { projectById, sessionTitle, store } from '@/store'
import { normalize, ui, when } from '@/ui'

interface Entry {
  key: string
  group: string
  label: string
  meta?: string
  icon: Component
  run: () => void
}

const router = useRouter()
const query = ref('')
const active = ref(0)
const input = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)
const found = ref<Session[]>([])
let searchTimer: ReturnType<typeof setTimeout> | null = null

function close() {
  ui.paletteOpen = false
}
function go(path: string) {
  close()
  void router.push(path)
}
function newProject() {
  close()
  ui.projectForm = { id: null }
}

const actions: Entry[] = [
  { key: 'nova', group: 'Ações', label: 'Nova sessão', icon: SquarePen, run: () => go('/') },
  { key: 'projeto', group: 'Ações', label: 'Novo projeto', icon: FolderPlus, run: newProject },
  { key: 'lembretes', group: 'Ações', label: 'Lembretes', icon: Bell, run: () => go('/lembretes') },
  { key: 'voce', group: 'Ações', label: 'Você', icon: UserRound, run: () => go('/voce') },
  { key: 'ajustes', group: 'Ações', label: 'Ajustes', icon: SlidersHorizontal, run: () => go('/ajustes') },
]

const entries = computed<Entry[]>(() => {
  const q = normalize(query.value)
  const matching = actions.filter((a) => !q || normalize(a.label).includes(q))
  const projects = store.projects
    .filter((p) => !q || normalize(p.name).includes(q))
    .slice(0, 5)
    .map((p): Entry => ({ key: p.id, group: 'Projetos', label: p.name, icon: Folder, run: () => go(`/p/${p.id}`) }))
  const byTitle = store.sessions.filter((s) => !q || normalize(sessionTitle(s)).includes(q)).slice(0, 8)
  const shown = new Set(byTitle.map((s) => s.id))
  const byContent = q ? found.value.filter((s) => !shown.has(s.id)).slice(0, 6) : []
  const toEntry =
    (group: string) =>
    (session: Session): Entry => ({
      key: session.id,
      group,
      label: sessionTitle(session),
      meta: [session.projectId && projectById(session.projectId)?.name, when(session.updatedAt)].filter(Boolean).join(' · '),
      icon: session.status === 'concluida' ? FileText : MessageSquare,
      run: () => go(`/s/${session.id}`),
    })
  return [...matching, ...projects, ...byTitle.map(toEntry('Sessões')), ...byContent.map(toEntry('Na conversa'))]
})

const activeId = computed(() => {
  const entry = entries.value[active.value]
  return entry ? `paleta-${entry.key}` : undefined
})

watch(query, (value) => {
  active.value = 0
  if (searchTimer) clearTimeout(searchTimer)
  const q = value.trim()
  if (q.length < 3) {
    found.value = []
    return
  }
  searchTimer = setTimeout(async () => {
    try {
      found.value = await api.get<Session[]>(`/api/sessions?q=${encodeURIComponent(q)}`)
    } catch {
      found.value = []
    }
  }, 200)
})

watch(
  () => ui.paletteOpen,
  (open) => {
    if (!open) return
    query.value = ''
    active.value = 0
    void nextTick(() => input.value?.focus())
  },
)

watch(active, () => {
  void nextTick(() => list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }))
})

function onKeydown(event: KeyboardEvent) {
  const total = entries.value.length
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    active.value = total ? (active.value + 1) % total : 0
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    active.value = total ? (active.value - 1 + total) % total : 0
  } else if (event.key === 'Enter') {
    event.preventDefault()
    entries.value[active.value]?.run()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
  }
}
</script>

<template>
  <Transition name="fundo">
    <div
      v-if="ui.paletteOpen"
      class="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-6 pt-[12vh]"
      @mousedown.self="close"
    >
      <div
        class="entra w-full max-w-[560px] overflow-hidden rounded-2xl border hairline bg-card shadow-float"
        role="dialog"
        aria-modal="true"
        aria-label="Buscar e ir para"
      >
        <div class="flex h-12 items-center gap-3 border-b hairline px-4">
          <Search :size="16" :stroke-width="1.5" class="shrink-0 text-fg-3" />
          <input
            ref="input"
            v-model="query"
            class="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none"
            placeholder="Buscar sessões, projetos e ações"
            role="combobox"
            aria-expanded="true"
            aria-controls="paleta-lista"
            :aria-activedescendant="activeId"
            @keydown="onKeydown"
          />
          <kbd class="keycap">Esc</kbd>
        </div>
        <ul id="paleta-lista" ref="list" role="listbox" class="max-h-[min(420px,55vh)] overflow-y-auto p-2">
          <template v-for="(entry, index) in entries" :key="entry.group + entry.key">
            <li
              v-if="index === 0 || entries[index - 1]?.group !== entry.group"
              role="presentation"
              class="px-2.5 pb-1 text-[12px] font-medium text-fg-3"
              :class="index === 0 ? 'pt-1' : 'pt-3'"
            >
              {{ entry.group }}
            </li>
            <li
              :id="`paleta-${entry.key}`"
              role="option"
              :aria-selected="index === active"
              class="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[14px]"
              :class="index === active ? 'bg-raised text-fg' : 'text-fg-2'"
              @mousemove="active = index"
              @click="entry.run()"
            >
              <component :is="entry.icon" :size="16" :stroke-width="1.5" class="shrink-0 text-fg-3" />
              <span class="min-w-0 flex-1 truncate">{{ entry.label }}</span>
              <span v-if="entry.meta" class="meta max-w-[45%] shrink-0 truncate">{{ entry.meta }}</span>
            </li>
          </template>
          <li v-if="!entries.length" class="px-2.5 py-6 text-center text-[13px] text-fg-3">Nada encontrado</li>
        </ul>
      </div>
    </div>
  </Transition>
</template>
