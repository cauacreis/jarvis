<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Bell, ChevronRight, FolderPlus, Plus, Search, SlidersHorizontal, SquarePen, UserRound, Zap } from 'lucide-vue-next'
import { assistantName, isBusy, moveSession, openQuick, projectById, store, waitingReminders } from '@/store'
import { SESSION_DRAG, toast, toastError, ui } from '@/ui'
import SidebarSession from './SidebarSession.vue'

const route = useRoute()
const router = useRouter()
const showArchived = ref(false)

const loose = computed(() => store.sessions.filter((s) => !s.quick && (!s.projectId || !projectById(s.projectId))))
const quick = computed(() => store.sessions.find((s) => s.quick) ?? null)

async function goQuick() {
  try {
    void router.push(`/s/${quick.value?.id ?? (await openQuick())}`)
  } catch (error) {
    toastError(error)
  }
}
const groups = computed(() => [
  { key: 'ativa', label: 'Em andamento', items: loose.value.filter((s) => s.status === 'ativa') },
  { key: 'concluida', label: 'Encerradas', items: loose.value.filter((s) => s.status === 'concluida') },
])

// Projetos: abertos à mão, ou porque a conversa na tela é de um deles.

const OPEN_KEY = 'jarvis-projetos-abertos'
const opened = ref(new Set<string>(readOpened()))
function readOpened(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}
function setOpened(id: string, open: boolean) {
  const next = new Set(opened.value)
  if (open) next.add(id)
  else next.delete(id)
  opened.value = next
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...next]))
  } catch {
    // sem armazenamento: vale só nesta janela
  }
}
const currentProject = computed(() => {
  const session = store.sessions.find((s) => route.path === `/s/${s.id}`)
  return session?.projectId ?? null
})
watch(
  currentProject,
  (id) => {
    if (id) setOpened(id, true)
  },
  { immediate: true },
)
const projects = computed(() =>
  store.projects.map((project) => ({
    project,
    open: opened.value.has(project.id),
    items: store.sessions.filter((s) => s.projectId === project.id && s.status !== 'arquivada'),
  })),
)

// Soltar uma conversa num projeto, ou em "Em andamento" para tirar de um.

const over = ref<string | null>(null)
const dragged = computed(() => store.sessions.find((s) => s.id === ui.draggingSession) ?? null)
function onDragOver(event: DragEvent, target: string | null) {
  if (!event.dataTransfer?.types.includes(SESSION_DRAG) || (dragged.value?.projectId ?? null) === target) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
  over.value = target ?? 'nenhum'
}
function onDragLeave(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) over.value = null
}
async function onDrop(event: DragEvent, target: string | null) {
  over.value = null
  const id = event.dataTransfer?.getData(SESSION_DRAG)
  if (!id) return
  event.preventDefault()
  try {
    await moveSession(id, target)
    if (target) setOpened(target, true)
    toast(target ? `Conversa movida para ${projectById(target)?.name}` : 'Conversa fora de projetos')
  } catch (error) {
    toastError(error)
  }
}
const archived = computed(() => store.sessions.filter((s) => s.status === 'arquivada'))
const pending = computed(() => store.status?.pendingProfile ?? 0)
const waiting = computed(() => waitingReminders.value.length)
const marked = computed(() => store.reminders.open.length)

function rowClass(active: boolean) {
  return active ? 'bg-raised text-fg shadow-top' : 'text-fg-2 hover:bg-fg/5 hover:text-fg'
}
</script>

<template>
  <aside class="w-[264px] shrink-0 flex-col border-r hairline bg-side">
    <div class="flex h-14 shrink-0 items-center justify-between px-3">
      <RouterLink to="/" class="rounded-md px-2 py-1 text-[15px] font-medium">{{ assistantName }}</RouterLink>
      <button
        type="button"
        class="btn btn-quiet btn-icon"
        title="Nova sessão"
        aria-label="Nova sessão"
        @click="router.push('/')"
      >
        <SquarePen :size="16" :stroke-width="1.5" />
      </button>
    </div>

    <div class="px-3">
      <button
        type="button"
        class="flex h-8 w-full items-center gap-2 rounded-lg border hairline bg-base px-2.5 text-[13px] text-fg-3 transition-colors hover:text-fg-2"
        @click="ui.paletteOpen = true"
      >
        <Search :size="16" :stroke-width="1.5" />
        <span class="flex-1 text-left">Buscar</span>
        <kbd class="keycap">Ctrl K</kbd>
      </button>
    </div>

    <div class="flex flex-col gap-0.5 px-3 pt-3">
      <button
        type="button"
        class="flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[14px] transition-colors"
        :class="rowClass(!!quick && route.path === `/s/${quick.id}`)"
        :aria-current="quick && route.path === `/s/${quick.id}` ? 'page' : undefined"
        title="Pedidos para o computador, como abrir um programa ou achar um arquivo"
        @click="goQuick"
      >
        <Zap :size="16" :stroke-width="1.5" class="shrink-0 text-fg-3" />
        <span class="flex-1">Pedidos rápidos</span>
        <span v-if="quick && isBusy(quick.id)" class="ponto-vivo size-1.5 shrink-0 rounded-full bg-accent" role="img" aria-label="Respondendo" />
      </button>
      <RouterLink
        to="/lembretes"
        class="flex h-9 items-center gap-2.5 rounded-lg px-2 text-[14px] transition-colors"
        :class="rowClass(route.path === '/lembretes')"
      >
        <Bell :size="16" :stroke-width="1.5" class="shrink-0 text-fg-3" />
        <span class="flex-1">Lembretes</span>
        <span v-if="waiting" class="meta text-accent-ink" :title="`${waiting} ${waiting === 1 ? 'espera' : 'esperam'} você`">{{ waiting }}</span>
        <span v-else-if="marked" class="meta" :title="`${marked} ${marked === 1 ? 'marcado' : 'marcados'}`">{{ marked }}</span>
      </RouterLink>
    </div>

    <nav class="min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label="Sessões">
      <p v-if="store.sessionsLoaded && !store.sessions.some((s) => !s.quick)" class="px-2 pt-6 text-[13px] leading-5 text-fg-3">
        Suas sessões aparecem aqui.
      </p>

      <section class="pt-5" aria-labelledby="lista-projetos">
        <div class="flex h-6 items-center justify-between pb-1 pl-2">
          <h2 id="lista-projetos" class="text-[12px] font-medium text-fg-3">Projetos</h2>
          <button
            v-if="store.projects.length"
            type="button"
            class="btn btn-quiet btn-icon-sm"
            title="Novo projeto"
            aria-label="Novo projeto"
            @click="ui.projectForm = { id: null }"
          >
            <Plus :size="16" :stroke-width="1.5" />
          </button>
        </div>
        <button
          v-if="!store.projects.length"
          type="button"
          class="flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[14px] text-fg-2 transition-colors hover:bg-fg/5 hover:text-fg"
          @click="ui.projectForm = { id: null }"
        >
          <FolderPlus :size="16" :stroke-width="1.5" class="shrink-0 text-fg-3" />
          Novo projeto
        </button>
        <ul v-else class="flex flex-col gap-0.5">
          <li
            v-for="{ project, open, items } in projects"
            :key="project.id"
            class="rounded-lg transition-colors"
            :class="over === project.id ? 'bg-accent/12' : ''"
            @dragover="onDragOver($event, project.id)"
            @dragleave="onDragLeave"
            @drop="onDrop($event, project.id)"
          >
            <div class="flex h-9 items-center rounded-lg pr-2 transition-colors" :class="rowClass(route.path === `/p/${project.id}`)">
              <button
                type="button"
                class="flex h-full w-8 shrink-0 items-center justify-center rounded-lg text-fg-3 transition-colors hover:text-fg"
                :aria-expanded="open"
                :aria-label="`${open ? 'Esconder' : 'Mostrar'} as conversas de ${project.name}`"
                @click="setOpened(project.id, !open)"
              >
                <ChevronRight :size="16" :stroke-width="1.5" class="transition-transform" :class="open ? 'rotate-90' : ''" />
              </button>
              <RouterLink
                :to="`/p/${project.id}`"
                class="flex h-full min-w-0 flex-1 items-center text-[14px]"
                :aria-current="route.path === `/p/${project.id}` ? 'page' : undefined"
                draggable="false"
              >
                <span class="truncate">{{ project.name }}</span>
              </RouterLink>
              <span v-if="items.length" class="meta shrink-0 pl-2">{{ items.length }}</span>
            </div>
            <ul v-if="open" class="mt-0.5 flex flex-col gap-0.5">
              <li v-for="session in items" :key="session.id"><SidebarSession :session="session" nested /></li>
              <li v-if="!items.length" class="flex h-9 items-center pl-8 text-[13px] text-fg-3">Nenhuma conversa ainda</li>
            </ul>
          </li>
        </ul>
      </section>

      <template v-for="group in groups" :key="group.key">
        <section
          v-if="group.items.length || (group.key === 'ativa' && dragged?.projectId)"
          class="pt-5"
          @dragover="onDragOver($event, null)"
          @dragleave="onDragLeave"
          @drop="onDrop($event, null)"
        >
          <h2 class="px-2 pb-2 text-[12px] font-medium text-fg-3">{{ group.label }}</h2>
          <ul class="flex flex-col gap-0.5 rounded-lg transition-colors" :class="over === 'nenhum' && group.key === 'ativa' ? 'bg-accent/12' : ''">
            <li v-for="session in group.items" :key="session.id"><SidebarSession :session="session" /></li>
            <li v-if="!group.items.length" class="flex h-9 items-center px-2 text-[13px] text-fg-3">Solte aqui para tirar do projeto</li>
          </ul>
        </section>
      </template>

      <section v-if="archived.length" class="pt-5">
        <button
          type="button"
          class="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-fg-3 transition-colors hover:text-fg-2"
          :aria-expanded="showArchived"
          @click="showArchived = !showArchived"
        >
          <ChevronRight :size="16" :stroke-width="1.5" class="transition-transform" :class="showArchived ? 'rotate-90' : ''" />
          Arquivadas
          <span class="meta ml-auto">{{ archived.length }}</span>
        </button>
        <ul v-if="showArchived" class="mt-1 flex flex-col gap-0.5">
          <li v-for="session in archived" :key="session.id"><SidebarSession :session="session" /></li>
        </ul>
      </section>
    </nav>

    <div class="flex flex-col gap-0.5 border-t hairline p-3">
      <RouterLink
        to="/voce"
        class="flex h-9 items-center gap-2.5 rounded-lg px-2 text-[14px] transition-colors"
        :class="rowClass(route.path === '/voce')"
      >
        <UserRound :size="16" :stroke-width="1.5" class="text-fg-3" />
        <span class="flex-1">Você</span>
        <span v-if="pending" class="meta text-accent-ink" :title="`${pending} observações para revisar`">{{ pending }}</span>
      </RouterLink>
      <RouterLink
        to="/ajustes"
        class="flex h-9 items-center gap-2.5 rounded-lg px-2 text-[14px] transition-colors"
        :class="rowClass(route.path === '/ajustes')"
      >
        <SlidersHorizontal :size="16" :stroke-width="1.5" class="text-fg-3" />
        <span class="flex-1">Ajustes</span>
      </RouterLink>
    </div>
  </aside>
</template>
