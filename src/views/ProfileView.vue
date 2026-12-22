<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Check, Menu, Pencil, Plus, Trash2, X } from 'lucide-vue-next'
import { PROFILE_KINDS, PROFILE_KIND_LABELS, type ProfileItem, type ProfileKind } from '@shared/types'
import InlineEditor from '@/components/InlineEditor.vue'
import {
  assistantName,
  addProfileItem,
  canChat,
  createSession,
  deleteProfileItem,
  loadProfile,
  saveSettings,
  store,
  updateProfileItem,
} from '@/store'
import { confirmDialog, toast, toastError, ui } from '@/ui'

const router = useRouter()
const loading = ref(!store.profile)
const editingId = ref<string | null>(null)
const addingKind = ref<ProfileKind | null>(null)
const nameDraft = ref(store.status?.settings.userName ?? '')

onMounted(async () => {
  try {
    await loadProfile()
    nameDraft.value = store.profile?.userName ?? ''
  } catch (error) {
    toastError(error)
  } finally {
    loading.value = false
  }
})

const items = computed(() => store.profile?.items ?? [])
const pending = computed(() => items.value.filter((i) => i.status === 'proposto'))
const approvedCount = computed(() => items.value.filter((i) => i.status === 'aprovado').length)
const groups = computed(() =>
  PROFILE_KINDS.map((kind) => ({ kind, items: items.value.filter((i) => i.status === 'aprovado' && i.kind === kind) })),
)
const intro = computed(() => store.sessions.find((s) => s.kind === 'apresentacao' && s.status !== 'arquivada'))

function source(item: ProfileItem) {
  const session = store.sessions.find((s) => s.id === item.sourceSessionId)
  if (!session) return null
  return { id: session.id, title: session.title || 'Sessão sem título', seq: item.sourceSeq }
}

function openSource(item: ProfileItem) {
  const found = source(item)
  if (!found) return
  void router.push({ path: `/s/${found.id}`, query: found.seq ? { fala: String(found.seq) } : {} })
}

async function approve(item: ProfileItem, text?: string) {
  editingId.value = null
  try {
    await updateProfileItem(item.id, text ? { status: 'aprovado', text } : { status: 'aprovado' })
  } catch (error) {
    toastError(error)
  }
}

async function discard(item: ProfileItem) {
  try {
    await updateProfileItem(item.id, { status: 'descartado' })
  } catch (error) {
    toastError(error)
  }
}

async function approveAll() {
  for (const item of pending.value) await approve(item)
}

async function saveEdit(item: ProfileItem, text: string) {
  editingId.value = null
  if (text === item.text) return
  try {
    await updateProfileItem(item.id, { text })
  } catch (error) {
    toastError(error)
  }
}

async function remove(item: ProfileItem) {
  const ok = await confirmDialog({
    title: 'Apagar esta observação?',
    body: `"${item.text}" sai do seu perfil e ${assistantName.value} deixa de usá-la nas conversas.`,
    confirmLabel: 'Apagar',
    danger: true,
  })
  if (!ok) return
  try {
    await deleteProfileItem(item.id)
  } catch (error) {
    toastError(error)
  }
}

async function add(kind: ProfileKind, text: string) {
  addingKind.value = null
  try {
    await addProfileItem(kind, text)
  } catch (error) {
    toastError(error)
  }
}

async function saveName() {
  const name = nameDraft.value.trim()
  if (name === (store.status?.settings.userName ?? '')) return
  try {
    await saveSettings({ userName: name })
    toast('Nome guardado')
  } catch (error) {
    toastError(error)
  }
}

function blur(event: Event) {
  ;(event.target as HTMLInputElement).blur()
}

async function startIntro() {
  if (intro.value) {
    void router.push(`/s/${intro.value.id}`)
    return
  }
  try {
    const detail = await createSession('apresentacao')
    void router.push(`/s/${detail.session.id}`)
  } catch (error) {
    toastError(error)
  }
}
</script>

<template>
  <div class="flex h-full flex-col">
    <header class="flex h-14 shrink-0 items-center gap-2 border-b hairline px-4 lg:px-6">
      <button type="button" class="btn btn-quiet btn-icon md:hidden" aria-label="Abrir a lista de sessões" @click="ui.sidebarOpen = true">
        <Menu :size="16" :stroke-width="1.5" />
      </button>
      <h1 class="text-[15px] font-medium">Você</h1>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="entra mx-auto max-w-[46rem] px-6 py-10">
        <p class="max-w-[36rem] text-[15px] leading-6 text-fg-2">
          O que {{ assistantName }} sabe sobre o seu jeito de pensar. Isto entra em todas as conversas, e só vale o que você
          aprovar.
        </p>

        <section class="mt-10">
          <label for="nome" class="label">Como {{ assistantName }} te chama</label>
          <input
            id="nome"
            v-model="nameDraft"
            class="field mt-2 max-w-[320px]"
            maxlength="60"
            placeholder="Seu nome"
            autocomplete="off"
            @blur="saveName"
            @keydown.enter.prevent="blur"
          />
        </section>

        <section v-if="!intro || intro.status === 'ativa'" class="mt-10 flex flex-wrap items-center gap-4 rounded-2xl border hairline bg-card p-5">
          <div class="min-w-[240px] flex-1">
            <p class="text-[14px] font-medium">{{ intro ? 'Apresentação em andamento' : 'Apresentação' }}</p>
            <p class="mt-1 text-[13px] leading-5 text-fg-2">
              {{
                intro
                  ? `Continue de onde parou, ou conclua para ${assistantName} propor o que aprendeu.`
                  : `Uma conversa curta em que ${assistantName} pergunta como você decide, lida com risco e prefere ser contrariado.`
              }}
            </p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm shrink-0" :disabled="!intro && !canChat()" @click="startIntro">
            {{ intro ? 'Continuar' : 'Começar' }}
          </button>
        </section>

        <p v-if="loading" class="mt-12 text-[13px] text-fg-3">Carregando o perfil</p>
        <template v-else>
          <section v-if="pending.length" class="mt-12">
            <div class="flex items-center gap-2">
              <h2 class="text-[15px] font-medium">Para revisar</h2>
              <span class="meta">{{ pending.length }}</span>
              <div class="flex-1" />
              <button v-if="pending.length > 1" type="button" class="btn btn-quiet btn-xs" @click="approveAll">Aprovar todas</button>
            </div>
            <p class="mt-1 text-[13px] leading-5 text-fg-2">
              {{ assistantName }} percebeu isto nas conversas. Aprove o que for verdade, corrija o que estiver quase certo e
              descarte o resto.
            </p>
            <ul class="mt-4 flex flex-col gap-2">
              <li v-for="item in pending" :key="item.id" class="rounded-xl border hairline bg-card p-4">
                <p class="text-[12px] text-fg-3">{{ PROFILE_KIND_LABELS[item.kind] }}</p>
                <InlineEditor
                  v-if="editingId === item.id"
                  class="mt-2"
                  :initial="item.text"
                  save-label="Aprovar"
                  @save="approve(item, $event)"
                  @cancel="editingId = null"
                />
                <template v-else>
                  <p class="mt-1 text-[14px] leading-[22px]">{{ item.text }}</p>
                  <div class="mt-3 flex flex-wrap items-center gap-1.5">
                    <button type="button" class="btn btn-primary btn-xs" @click="approve(item)">
                      <Check :size="16" :stroke-width="1.5" />
                      Aprovar
                    </button>
                    <button type="button" class="btn btn-quiet btn-xs" @click="editingId = item.id">
                      <Pencil :size="16" :stroke-width="1.5" />
                      Corrigir
                    </button>
                    <button type="button" class="btn btn-quiet btn-xs" @click="discard(item)">
                      <X :size="16" :stroke-width="1.5" />
                      Descartar
                    </button>
                    <button
                      v-if="source(item)"
                      type="button"
                      class="ml-auto flex min-w-0 items-center gap-2 rounded-md text-[12px] text-fg-3 transition-colors hover:text-fg-2"
                      :title="`Ver de onde veio em ${source(item)?.title}`"
                      @click="openSource(item)"
                    >
                      <span class="truncate">{{ source(item)?.title }}</span>
                      <span v-if="item.sourceSeq" class="rastro">{{ item.sourceSeq }}</span>
                    </button>
                  </div>
                </template>
              </li>
            </ul>
          </section>

          <section class="mt-12">
            <h2 class="text-[15px] font-medium">Seu perfil</h2>
            <p v-if="!approvedCount" class="mt-1 text-[13px] leading-5 text-fg-2">
              Vazio por enquanto. Ele cresce com a apresentação e com as observações que você aprovar, e você pode
              escrever direto aqui.
            </p>
            <div class="mt-4">
              <div v-for="group in groups" :key="group.kind" class="border-t hairline py-4">
                <div class="flex h-7 items-center gap-2">
                  <h3 class="label">{{ PROFILE_KIND_LABELS[group.kind] }}</h3>
                  <span v-if="group.items.length" class="meta">{{ group.items.length }}</span>
                  <div class="flex-1" />
                  <button
                    type="button"
                    class="btn btn-quiet btn-icon-sm"
                    :aria-label="`Adicionar em ${PROFILE_KIND_LABELS[group.kind]}`"
                    :title="`Adicionar em ${PROFILE_KIND_LABELS[group.kind]}`"
                    @click="addingKind = group.kind"
                  >
                    <Plus :size="16" :stroke-width="1.5" />
                  </button>
                </div>
                <ul v-if="group.items.length" class="mt-1 flex flex-col">
                  <li v-for="item in group.items" :key="item.id" class="group relative -mx-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-fg/4">
                    <InlineEditor v-if="editingId === item.id" :initial="item.text" @save="saveEdit(item, $event)" @cancel="editingId = null" />
                    <template v-else>
                      <p class="pr-16 text-[14px] leading-5">{{ item.text }}</p>
                      <div
                        class="absolute right-1 top-0.5 flex gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                      >
                        <button type="button" class="btn btn-quiet btn-icon-sm" aria-label="Editar" title="Editar" @click="editingId = item.id">
                          <Pencil :size="16" :stroke-width="1.5" />
                        </button>
                        <button type="button" class="btn btn-quiet btn-icon-sm" aria-label="Apagar" title="Apagar" @click="remove(item)">
                          <Trash2 :size="16" :stroke-width="1.5" />
                        </button>
                      </div>
                    </template>
                  </li>
                </ul>
                <InlineEditor
                  v-if="addingKind === group.kind"
                  class="mt-2"
                  placeholder="Uma frase, começando por Você"
                  @save="add(group.kind, $event)"
                  @cancel="addingKind = null"
                />
              </div>
            </div>
          </section>
        </template>
      </div>
    </div>
  </div>
</template>
