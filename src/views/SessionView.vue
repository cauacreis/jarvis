<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  CircleAlert,
  Download,
  FileText,
  FolderInput,
  Menu,
  PanelRight,
  Phone,
  Trash2,
} from 'lucide-vue-next'
import { api } from '@/api'
import type { Clip } from '@/audio'
import type { Photo } from '@/camera'
import CallPanel from '@/components/CallPanel.vue'
import { call, endCall, startCall } from '@/call'
import type { DepthChoice, QuickAction } from '@shared/types'
import ActionConfirm from '@/components/ActionConfirm.vue'
import ActionList from '@/components/ActionList.vue'
import ChatComposer from '@/components/ChatComposer.vue'
import ChatMessage from '@/components/ChatMessage.vue'
import ConsensusView from '@/components/ConsensusView.vue'
import DossierPanel from '@/components/DossierPanel.vue'
import DropdownMenu from '@/components/DropdownMenu.vue'
import MarkdownText from '@/components/MarkdownText.vue'
import ReplyPending from '@/components/ReplyPending.vue'
import ThinkingBlock from '@/components/ThinkingBlock.vue'
import {
  assistantName,
  canChat,
  concludeSession,
  deleteSession,
  dismissStreamError,
  dropIfBlank,
  editLast,
  isBusy,
  loadSession,
  preferredDepth,
  projectById,
  regenerate,
  renameSession,
  reopenSession,
  sendClip,
  sendMessage,
  sessionTitle,
  setSessionStatus,
  stopReply,
  store,
} from '@/store'
import { confirmDialog, confirmState, fullDate, offerVoiceInstall, prefersReducedMotion, toast, toastError, ui, type MenuItem } from '@/ui'

const props = defineProps<{ id: string }>()
const route = useRoute()
const router = useRouter()

const detail = computed(() => store.details[props.id])
const session = computed(() => detail.value?.session)
const messages = computed(() => detail.value?.messages ?? [])
const stream = computed(() => store.streams[props.id] ?? null)
const reply = computed(() => (stream.value?.kind === 'reply' ? stream.value : null))
const concluding = computed(() => (stream.value?.kind === 'conclude' ? stream.value : null))
const busy = computed(() => isBusy(props.id))
const concluded = computed(() => session.value?.status === 'concluida')
/** Os pedidos rápidos não são uma ideia em discussão: nada de dossiê nem de encerramento. */
const quick = computed(() => session.value?.quick ?? false)
const isIdea = computed(() => session.value?.kind === 'ideia' && !quick.value)
const questions = computed(() => store.status?.confirmations.filter((c) => c.sessionId === props.id) ?? [])
const ready = computed(() => canChat())

const loading = ref(!detail.value)
const missing = ref(false)
const view = ref<'conversa' | 'documento'>('conversa')
const showDossier = ref(false)
const editingTitle = ref(false)
const titleDraft = ref('')
const titleInput = ref<HTMLInputElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const stuck = ref(true)

const title = computed(() => (session.value ? sessionTitle(session.value) : 'Nova sessão'))
const project = computed(() => (session.value?.projectId ? projectById(session.value.projectId) : null))
// Refazer só vale para a última fala, e só se ela for do assistente.
const lastAssistantId = computed(() => {
  const last = messages.value.at(-1)
  return last?.role === 'assistant' ? last.id : undefined
})
const lastUserId = computed(() => messages.value.findLast((m) => m.role === 'user')?.id)
const sending = computed(() => store.sending[props.id] ?? null)
const unanswered = computed(() => messages.value.at(-1)?.role === 'user' && !sending.value)
const nextSeq = computed(() => (messages.value.at(-1)?.seq ?? 0) + 1)
const hasDocument = computed(() => !!detail.value?.document || !!concluding.value)

const placeholder = computed(() => {
  if (!ready.value) return `${assistantName.value} ainda não pode conversar`
  if (quick.value) return 'Abre o Spotify, acha o contrato em PDF, aumenta o volume'
  if (session.value?.kind === 'apresentacao') return 'Responda do seu jeito'
  return messages.value.length ? 'Responda, discorde ou peça outra coisa' : 'Conte a ideia do jeito que ela está na sua cabeça'
})

// Rolagem: acompanha a resposta enquanto você está no fim da conversa.

function onScroll() {
  const el = scroller.value
  if (el) stuck.value = el.scrollHeight - el.scrollTop - el.clientHeight < 96
}
function toBottom(smooth = false) {
  const el = scroller.value
  if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' })
}
watch(
  () => [
    messages.value.length,
    reply.value?.content.length ?? 0,
    reply.value?.thinking.length ?? 0,
    reply.value?.actions.length ?? 0,
    questions.value.length,
    concluding.value?.content.length ?? 0,
  ],
  () => {
    if (stuck.value) void nextTick(() => toBottom())
  },
)

function goToEnd() {
  stuck.value = true
  toBottom(true)
}

// A conversa abre no fim; o documento, no começo.
function showView(next: 'conversa' | 'documento') {
  view.value = next
  void nextTick(() => {
    if (next === 'conversa') {
      stuck.value = true
      toBottom()
    } else if (scroller.value) {
      scroller.value.scrollTop = 0
    }
  })
}

function jump(seq: number) {
  view.value = 'conversa'
  showDossier.value = false
  void nextTick(() => {
    const el = scroller.value?.querySelector<HTMLElement>(`[data-seq="${seq}"]`)
    if (!el) {
      toast('Essa fala não existe mais na conversa.')
      return
    }
    el.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    el.classList.remove('fala-destacada')
    void el.offsetWidth
    el.classList.add('fala-destacada')
  })
}

// Conversa

function onSubmit(payload: { content: string; depth: DepthChoice; photo: Photo | null }) {
  stuck.value = true
  void sendMessage(props.id, payload)
}
function onAudio(clip: Clip, depth: DepthChoice, photo: Photo | null) {
  stuck.value = true
  void sendClip(props.id, clip, depth, photo)
}
function onAction(action: QuickAction, depth: DepthChoice) {
  stuck.value = true
  void sendMessage(props.id, { action, depth })
}
function onStop() {
  void stopReply(props.id)
}
function onRegenerate() {
  stuck.value = true
  void regenerate(props.id, preferredDepth())
}
function onEdit(content: string) {
  stuck.value = true
  void editLast(props.id, content, preferredDepth())
}

const inCall = computed(() => call.sessionId === props.id)

/** O cursor chegou no botão: a voz já começa a carregar. */
function prepareVoice() {
  if (store.status?.voiceInstalled && !call.sessionId) void api.post('/api/voz/preparar', {}).catch(() => {})
}

async function onCall() {
  if (!store.status?.voiceInstalled) {
    if (await offerVoiceInstall('conversar por voz')) void router.push('/ajustes')
    return
  }
  void startCall(props.id, store.status.settings.voice.mode)
}

async function onConclude() {
  const intro = session.value?.kind === 'apresentacao'
  const ok = await confirmDialog(
    intro
      ? {
          title: 'Concluir a apresentação?',
          body: `${assistantName.value} separa o que aprendeu sobre você em observações. Cada uma só vale depois que você aprovar, na página Você.`,
          confirmLabel: 'Concluir',
        }
      : {
          title: 'Encerrar a sessão?',
          body: `${assistantName.value} atualiza o dossiê e escreve o documento de consenso: a decisão, os caminhos descartados, os riscos e as próximas ações. Dá para reabrir depois.`,
          confirmLabel: 'Encerrar e escrever',
        },
  )
  if (!ok) return
  if (!intro) view.value = 'documento'
  const done = await concludeSession(props.id)
  if (done && intro) {
    toast(`Apresentação concluída. Revise o que ${assistantName.value} aprendeu.`, 'normal', {
      label: 'Abrir Você',
      run: () => void router.push('/voce'),
    })
  }
}

async function onReopen() {
  try {
    await reopenSession(props.id)
    showView('conversa')
  } catch (error) {
    toastError(error)
  }
}

function startRename() {
  titleDraft.value = title.value
  editingTitle.value = true
  void nextTick(() => titleInput.value?.select())
}
async function saveTitle() {
  if (!editingTitle.value) return
  const next = titleDraft.value.trim()
  editingTitle.value = false
  if (!next || next === session.value?.title) return
  try {
    await renameSession(props.id, next)
  } catch (error) {
    toastError(error)
  }
}

const menu = computed<MenuItem[]>(() => {
  const items: MenuItem[] = [
    {
      // Arquivo que outro JARVIS importa, em Ajustes.
      label: 'Exportar conversa',
      icon: Download,
      run: () => {
        window.location.href = `/api/export?session=${props.id}`
      },
    },
    {
      label: 'Exportar em Markdown',
      icon: FileText,
      run: () => {
        window.location.href = `/api/sessions/${props.id}/export`
      },
    },
  ]
  if (isIdea.value) {
    items.unshift({
      label: project.value ? 'Mudar de projeto' : 'Mover para um projeto',
      icon: FolderInput,
      run: () => {
        ui.movingSession = props.id
      },
    })
  }
  if (quick.value) {
    // Existe uma só, sempre no mesmo lugar: o que dá para fazer é limpar.
  } else if (session.value?.status === 'arquivada') {
    items.push({ label: 'Desarquivar', icon: ArchiveRestore, run: () => void archive('ativa') })
  } else if (session.value?.status === 'ativa') {
    items.push({ label: 'Arquivar', icon: Archive, run: () => void archive('arquivada') })
  }
  items.push({ label: quick.value ? 'Limpar tudo' : 'Excluir', icon: Trash2, danger: true, run: () => void remove() })
  return items
})

async function archive(status: 'ativa' | 'arquivada') {
  try {
    await setSessionStatus(props.id, status)
    toast(status === 'arquivada' ? 'Sessão arquivada' : 'Sessão de volta em andamento')
  } catch (error) {
    toastError(error)
  }
}

async function remove() {
  const ok = await confirmDialog(
    quick.value
      ? {
          title: 'Limpar os pedidos rápidos?',
          body: 'A lista do que você pediu some. O que foi feito no computador continua feito.',
          confirmLabel: 'Limpar',
          danger: true,
        }
      : {
          title: 'Excluir esta sessão?',
          body: `"${title.value}" some com a conversa, o dossiê e o documento. Não dá para desfazer, a não ser por uma cópia de segurança.`,
          confirmLabel: 'Excluir',
          danger: true,
        },
  )
  if (!ok) return
  try {
    const back = project.value ? `/p/${project.value.id}` : '/'
    await deleteSession(props.id)
    void router.push(back)
  } catch (error) {
    toastError(error)
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && busy.value && !inCall.value && !ui.paletteOpen && !confirmState.current) {
    event.preventDefault()
    onStop()
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  if (!detail.value) {
    try {
      await loadSession(props.id)
    } catch (error) {
      missing.value = true
      toastError(error)
    } finally {
      loading.value = false
    }
  } else if (!store.streams[props.id]) {
    void loadSession(props.id).catch(() => {})
  }
  if (concluded.value && detail.value?.document) view.value = 'documento'
  await nextTick()
  if (view.value === 'conversa') toBottom()
  else stuck.value = false
  const fala = Number(route.query.fala)
  if (Number.isInteger(fala) && fala > 0) jump(fala)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  ui.hoverSeq = null
  // A ligação é desta conversa: sair dela encerra a ligação.
  if (inCall.value) endCall()
  else void dropIfBlank(props.id).catch(() => {})
})
watch(
  () => props.id,
  (_next, previous) => {
    if (previous && call.sessionId === previous) endCall()
  },
)
</script>

<template>
  <div class="flex h-full min-h-0">
    <section class="relative flex min-w-0 flex-1 flex-col">
      <!-- Em tela estreita o título fica numa linha e as ações descem para a de baixo. -->
      <header class="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b hairline px-4 py-2 sm:h-14 sm:flex-nowrap sm:py-0 lg:px-6">
        <div class="flex min-w-0 basis-full items-center gap-2 sm:flex-1 sm:basis-auto">
          <button type="button" class="btn btn-quiet btn-icon md:hidden" aria-label="Abrir a lista de sessões" @click="ui.sidebarOpen = true">
            <Menu :size="16" :stroke-width="1.5" />
          </button>
          <template v-if="project">
            <RouterLink
              :to="`/p/${project.id}`"
              class="max-w-[40%] shrink-0 truncate rounded-md px-1 text-[13px] text-fg-3 transition-colors hover:text-fg-2"
              :title="`Projeto ${project.name}`"
            >
              {{ project.name }}
            </RouterLink>
            <span class="shrink-0 text-fg/25" aria-hidden="true">/</span>
          </template>
          <input
            v-if="editingTitle"
            ref="titleInput"
            v-model="titleDraft"
            class="field h-8 max-w-[420px] text-[15px] font-medium"
            maxlength="120"
            aria-label="Nome da sessão"
            @keydown.enter.prevent="saveTitle"
            @keydown.esc.stop.prevent="editingTitle = false"
            @blur="saveTitle"
          />
          <h1 v-else-if="quick" class="min-w-0 truncate px-1 text-[15px] font-medium">{{ title }}</h1>
          <button
            v-else
            type="button"
            class="min-w-0 truncate rounded-md px-1 text-left text-[15px] font-medium transition-colors hover:text-fg-2"
            title="Renomear"
            @click="startRename"
          >
            {{ title }}
          </button>
          <span v-if="concluded" class="shrink-0 text-[12px] text-fg-3">Encerrada</span>
          <span v-else-if="session?.status === 'arquivada'" class="shrink-0 text-[12px] text-fg-3">Arquivada</span>
        </div>

        <div class="ml-auto flex shrink-0 items-center gap-2">
          <div v-if="hasDocument" class="flex h-8 items-center rounded-lg border hairline bg-raised p-0.5 text-[13px]" role="tablist">
            <button
              type="button"
              role="tab"
              :aria-selected="view === 'conversa'"
              class="h-[26px] rounded-md px-3 transition-colors"
              :class="view === 'conversa' ? 'bg-card text-fg shadow-top' : 'text-fg-3 hover:text-fg-2'"
              @click="showView('conversa')"
            >
              Conversa
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="view === 'documento'"
              class="h-[26px] rounded-md px-3 transition-colors"
              :class="view === 'documento' ? 'bg-card text-fg shadow-top' : 'text-fg-3 hover:text-fg-2'"
              @click="showView('documento')"
            >
              Documento
            </button>
          </div>
          <button
            v-if="session && !concluded && !inCall"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="busy || !ready"
            title="Conversar por voz"
            @pointerenter="prepareVoice"
            @focus="prepareVoice"
            @click="onCall"
          >
            <Phone :size="16" :stroke-width="1.5" />
            Ligar
          </button>
          <button
            v-if="session && !quick && !concluded && messages.length"
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="busy || inCall"
            @click="onConclude"
          >
            {{ session.kind === 'apresentacao' ? 'Concluir' : 'Encerrar' }}
          </button>
          <button
            v-if="isIdea"
            type="button"
            class="btn btn-quiet btn-icon xl:hidden"
            aria-label="Mostrar o dossiê"
            title="Dossiê"
            @click="showDossier = !showDossier"
          >
            <PanelRight :size="16" :stroke-width="1.5" />
          </button>
          <DropdownMenu v-if="session" :items="menu" label="Mais ações" />
        </div>
      </header>

      <div v-if="loading" class="flex flex-1 items-center justify-center text-[13px] text-fg-3">Abrindo a sessão</div>
      <div v-else-if="missing || !detail" class="flex flex-1 flex-col items-center justify-center gap-3 text-[14px] text-fg-2">
        Essa sessão não existe mais.
        <RouterLink to="/" class="btn btn-secondary btn-sm">Voltar ao início</RouterLink>
      </div>
      <template v-else>
        <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto" @scroll.passive="onScroll">
          <ConsensusView v-if="view === 'documento'" :session-id="id" :document="detail.document" :stream="concluding" />
          <div v-else class="mx-auto flex max-w-[46rem] flex-col gap-6 px-6 py-8">
            <p v-if="!messages.length && !reply" class="max-w-[36rem] text-[14px] leading-[22px] text-fg-3">
              <template v-if="quick">
                Peça o que você quer que {{ assistantName }} faça no computador: abrir programas e sites, achar e ler arquivos, mexer no volume, digitar
                numa janela, olhar algo que você mostra na câmera. Antes do que não tem volta, ele pergunta.
              </template>
              <template v-else>Comece contando a ideia do jeito que ela está na sua cabeça.</template>
            </p>
            <ChatMessage
              v-for="message in messages"
              :key="message.id"
              :message="message"
              :can-regenerate="message.id === lastAssistantId && !busy && !concluded && ready"
              :can-edit="message.id === lastUserId && !busy && !concluded && ready"
              :listening="sending?.messageId === message.id ? sending.percent : undefined"
              @regenerate="onRegenerate"
              @edit="onEdit"
            />

            <article v-if="reply" class="entra -mx-3 rounded-xl px-3 py-2" :aria-busy="!reply.error">
              <header class="mb-1.5 flex h-6 items-center gap-2">
                <span class="rastro">{{ reply.assistantSeq ?? nextSeq }}</span>
                <span class="text-[13px] font-medium">{{ assistantName }}</span>
                <span v-if="!reply.error" class="ponto-vivo size-1.5 rounded-full bg-accent" role="img" aria-label="Respondendo" />
              </header>
              <p v-if="reply.thinking && reply.notice && !reply.content && !reply.error" class="mb-1 text-[14px] text-fg-3">
                {{ reply.notice }}
              </p>
              <ThinkingBlock
                v-if="reply.thinking"
                :text="reply.thinking"
                :live="!reply.content && !reply.error"
                :started-at="reply.startedAt"
              />
              <ActionList v-if="reply.actions.length" :actions="reply.actions" :said="reply.content" />
              <MarkdownText v-if="reply.content" :text="reply.content" />
              <ReplyPending
                v-else-if="!reply.thinking && !reply.error && !questions.length && !reply.actions.some((a) => a.state === 'fazendo')"
                :notice="reply.notice"
                :started-at="reply.startedAt"
                :photo="!!messages.findLast((m) => m.role === 'user')?.image"
              />
              <div v-if="reply.error" class="mt-3 flex flex-wrap items-start gap-3 rounded-xl border hairline bg-card px-4 py-3" role="alert">
                <CircleAlert :size="16" :stroke-width="1.5" class="mt-0.5 shrink-0 text-bad" />
                <p class="min-w-[200px] flex-1 text-[14px] leading-5">{{ reply.error }}</p>
                <div class="flex gap-1">
                  <button type="button" class="btn btn-secondary btn-xs" @click="onRegenerate">Tentar de novo</button>
                  <button type="button" class="btn btn-quiet btn-xs" @click="dismissStreamError(id)">Fechar</button>
                </div>
              </div>
            </article>
            <p v-else-if="store.elsewhere[id]" class="flex items-center gap-2 text-[13px] text-fg-3">
              <span class="ponto-vivo size-1.5 rounded-full bg-accent" />
              {{ quick ? `${assistantName} está atendendo` : `${assistantName} está respondendo em outra janela` }}
            </p>
            <div v-else-if="unanswered && !concluded && ready" class="flex items-center gap-3 text-[13px] text-fg-3">
              Esta mensagem ficou sem resposta.
              <button type="button" class="btn btn-secondary btn-xs" @click="onRegenerate">Responder</button>
            </div>
            <ActionConfirm v-for="question in questions" :key="question.id" :request="question" />
          </div>
        </div>

        <footer class="relative shrink-0 px-4 pb-4 pt-2 lg:px-6">
          <Transition name="surge">
            <button
              v-if="!stuck && view === 'conversa'"
              type="button"
              class="btn btn-secondary btn-xs absolute -top-10 left-1/2 -translate-x-1/2 shadow-float"
              @click="goToEnd"
            >
              <ArrowDown :size="16" :stroke-width="1.5" />
              Ir para o fim
            </button>
          </Transition>
          <div class="mx-auto max-w-[46rem]">
            <div v-if="concluded && session" class="flex flex-wrap items-center gap-3 rounded-xl border hairline bg-card px-4 py-3 text-[13px] text-fg-2">
              <span class="min-w-[200px] flex-1">Encerrada em {{ fullDate(session.updatedAt) }}. Reabra para continuar a conversa.</span>
              <button type="button" class="btn btn-secondary btn-xs" @click="onReopen">Reabrir</button>
            </div>
            <CallPanel v-else-if="session && inCall" />
            <ChatComposer
              v-else-if="session"
              :draft-key="id"
              :session-id="id"
              :kind="quick ? null : session.kind"
              :busy="busy"
              :disabled="!ready"
              :placeholder="placeholder"
              autofocus
              @submit="onSubmit"
              @audio="onAudio"
              @action="onAction"
              @stop="onStop"
            />
          </div>
        </footer>
      </template>
    </section>

    <DossierPanel
      v-if="detail && isIdea"
      class="hidden w-[380px] shrink-0 xl:flex"
      :session-id="id"
      :dossier="detail.dossier"
      :readonly="concluded"
      @jump="jump"
    />
    <Transition name="fundo">
      <div v-if="showDossier" class="fixed inset-0 z-30 bg-black/40 xl:hidden" @click="showDossier = false" />
    </Transition>
    <Transition name="gaveta">
      <DossierPanel
        v-if="showDossier && detail && isIdea"
        class="fixed inset-y-0 right-0 z-40 flex w-[min(380px,100vw)] shadow-float xl:hidden"
        :session-id="id"
        :dossier="detail.dossier"
        :readonly="concluded"
        closable
        @close="showDossier = false"
        @jump="jump"
      />
    </Transition>
  </div>
</template>
