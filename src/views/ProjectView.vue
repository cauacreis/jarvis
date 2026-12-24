<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Menu, Pencil, Trash2 } from 'lucide-vue-next'
import { PHASE_LABELS, type DepthChoice, type Session } from '@shared/types'
import type { Clip } from '@/audio'
import type { Photo } from '@/camera'
import ChatComposer from '@/components/ChatComposer.vue'
import DropdownMenu from '@/components/DropdownMenu.vue'
import { assistantName, canChat, createSession, deleteProject, loadProjects, projectById, sendClip, sendMessage, sessionTitle, store } from '@/store'
import { confirmDialog, toastError, ui, when, type MenuItem } from '@/ui'

const props = defineProps<{ id: string }>()
const router = useRouter()

const project = computed(() => projectById(props.id))
const loading = ref(!project.value)
if (loading.value) void loadProjects().catch(toastError).finally(() => (loading.value = false))

const ready = computed(() => canChat())
const sessions = computed(() => store.sessions.filter((s) => s.projectId === props.id && s.status !== 'arquivada'))
const draftKey = computed(() => `projeto-${props.id}`)

// O texto do projeto pode ser longo: aparece o começo, e o resto a um clique.
const NOTES_PREVIEW = 260
const expanded = ref(false)
const notes = computed(() => {
  const text = project.value?.notes ?? ''
  return expanded.value || text.length <= NOTES_PREVIEW ? text : `${text.slice(0, NOTES_PREVIEW).trimEnd()}…`
})
watch(
  () => props.id,
  () => (expanded.value = false),
)

function status(session: Session) {
  return session.status === 'concluida' ? 'Encerrada' : PHASE_LABELS[session.phase]
}

async function start(payload: { content: string; depth: DepthChoice; photo: Photo | null }) {
  try {
    const detail = await createSession('ideia', props.id)
    void router.push(`/s/${detail.session.id}`)
    void sendMessage(detail.session.id, payload)
  } catch (error) {
    store.drafts[draftKey.value] = payload.content
    if (payload.photo) store.photos[draftKey.value] = payload.photo
    toastError(error)
  }
}

async function startWithAudio(clip: Clip, depth: DepthChoice, photo: Photo | null) {
  try {
    const detail = await createSession('ideia', props.id)
    void router.push(`/s/${detail.session.id}`)
    void sendClip(detail.session.id, clip, depth, photo)
  } catch (error) {
    store.clips[draftKey.value] = clip
    if (photo) store.photos[draftKey.value] = photo
    toastError(error)
  }
}

function edit() {
  ui.projectForm = { id: props.id }
}

const menu = computed<MenuItem[]>(() => [
  { label: 'Editar projeto', icon: Pencil, run: edit },
  { label: 'Excluir projeto', icon: Trash2, danger: true, run: () => void remove() },
])

async function remove() {
  const current = project.value
  if (!current) return
  const ok = await confirmDialog({
    title: `Excluir o projeto ${current.name}?`,
    body: 'As conversas continuam salvas, fora de qualquer projeto. O texto sobre o projeto é apagado.',
    confirmLabel: 'Excluir projeto',
    danger: true,
  })
  if (!ok) return
  try {
    await deleteProject(current.id)
    void router.push('/')
  } catch (error) {
    toastError(error)
  }
}
</script>

<template>
  <div class="flex h-full flex-col">
    <header class="flex h-14 shrink-0 items-center justify-between px-4 lg:px-6">
      <button type="button" class="btn btn-quiet btn-icon md:invisible" aria-label="Abrir a lista de sessões" @click="ui.sidebarOpen = true">
        <Menu :size="16" :stroke-width="1.5" />
      </button>
      <DropdownMenu v-if="project" :items="menu" label="Mais ações do projeto" />
    </header>

    <div v-if="!project" class="flex flex-1 flex-col items-center justify-center gap-3 text-[14px] text-fg-2">
      <template v-if="!loading">
        Esse projeto não existe mais.
        <RouterLink to="/" class="btn btn-secondary btn-sm">Voltar ao início</RouterLink>
      </template>
    </div>

    <div v-else class="min-h-0 flex-1 overflow-y-auto">
      <div class="entra mx-auto w-full max-w-[46rem] px-6 pb-16 pt-6 md:pt-10">
        <h1 class="break-words text-[28px] font-normal leading-9">{{ project.name }}</h1>

        <div v-if="project.notes" class="mt-3 max-w-[36rem]">
          <p class="whitespace-pre-wrap break-words text-[15px] leading-6 text-fg-2">{{ notes }}</p>
          <button v-if="project.notes.length > NOTES_PREVIEW" type="button" class="btn btn-quiet btn-xs -ml-2.5 mt-1" @click="expanded = !expanded">
            {{ expanded ? 'Mostrar menos' : 'Mostrar tudo' }}
          </button>
        </div>
        <p v-else class="mt-3 max-w-[36rem] text-[15px] leading-6 text-fg-3">
          Conte o que {{ assistantName }} precisa saber em todas as conversas deste projeto.
          <button type="button" class="text-fg-2 underline decoration-fg/35 underline-offset-[3px] transition-colors hover:text-fg" @click="edit">Escrever</button>
        </p>

        <ChatComposer
          :key="id"
          class="mt-8"
          :draft-key="draftKey"
          :project-id="id"
          :disabled="!ready"
          :placeholder="ready ? 'Comece uma conversa neste projeto' : `${assistantName} ainda não pode conversar`"
          autofocus
          @submit="start"
          @audio="startWithAudio"
        />

        <section class="mt-10" aria-labelledby="projeto-conversas">
          <h2 id="projeto-conversas" class="text-[13px] font-medium text-fg-2">Conversas</h2>
          <p v-if="!sessions.length" class="mt-2 text-[14px] leading-6 text-fg-3">
            Nenhuma ainda. Comece uma acima, ou arraste uma conversa da lista até o projeto.
          </p>
          <ul v-else class="mt-2 divide-y divide-fg/6 border-y hairline">
            <li v-for="session in sessions" :key="session.id">
              <RouterLink :to="`/s/${session.id}`" class="-mx-3 flex h-12 items-center gap-4 rounded-lg px-3 transition-colors hover:bg-fg/4">
                <span class="min-w-0 flex-1 truncate text-[14px]">{{ sessionTitle(session) }}</span>
                <span class="hidden shrink-0 text-[13px] text-fg-3 sm:block">{{ status(session) }}</span>
                <span class="meta w-14 shrink-0 text-right">{{ when(session.updatedAt) }}</span>
              </RouterLink>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </div>
</template>
