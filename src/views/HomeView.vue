<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { Menu } from 'lucide-vue-next'
import { PHASE_LABELS, type DepthChoice } from '@shared/types'
import type { Clip } from '@/audio'
import ChatComposer from '@/components/ChatComposer.vue'
import { assistantName, canChat, createSession, sendClip, sendMessage, store } from '@/store'
import { toastError, ui, when } from '@/ui'

const router = useRouter()
const hasIntro = computed(() => store.sessions.some((s) => s.kind === 'apresentacao'))
const recent = computed(() => store.sessions.find((s) => s.kind === 'ideia' && s.status === 'ativa'))
const ready = computed(() => canChat())

async function start(payload: { content: string; depth: DepthChoice }) {
  try {
    const detail = await createSession('ideia')
    void router.push(`/s/${detail.session.id}`)
    void sendMessage(detail.session.id, payload)
  } catch (error) {
    store.drafts.nova = payload.content
    toastError(error)
  }
}

async function startWithAudio(clip: Clip, depth: DepthChoice) {
  try {
    const detail = await createSession('ideia')
    void router.push(`/s/${detail.session.id}`)
    void sendClip(detail.session.id, clip, depth)
  } catch (error) {
    store.clips.nova = clip
    toastError(error)
  }
}

async function startIntro() {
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
    <header class="flex h-14 shrink-0 items-center px-4 md:hidden">
      <button type="button" class="btn btn-quiet btn-icon" aria-label="Abrir a lista de sessões" @click="ui.sidebarOpen = true">
        <Menu :size="16" :stroke-width="1.5" />
      </button>
    </header>
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div class="entra mx-auto my-auto w-full max-w-[46rem] px-6 py-12">
        <h1 class="text-[28px] font-normal leading-9">Sobre o que vamos pensar?</h1>
        <p class="mt-3 max-w-[36rem] text-[15px] leading-6 text-fg-2">
          Conte a ideia do jeito que ela está na sua cabeça. {{ assistantName }} pergunta até entender, pede o cenário final que
          você quer alcançar e abre os caminhos, até vocês chegarem a uma decisão.
        </p>
        <ChatComposer
          class="mt-8"
          draft-key="nova"
          :disabled="!ready"
          :placeholder="ready ? 'Uma ideia, um problema, um nicho que você quer entender' : `${assistantName} ainda não pode conversar`"
          autofocus
          @submit="start"
          @audio="startWithAudio"
        />

        <div class="mt-10 flex flex-col gap-3">
          <div v-if="!hasIntro" class="flex flex-wrap items-center gap-4 rounded-2xl border hairline bg-card p-5">
            <div class="min-w-[240px] flex-1">
              <p class="text-[14px] font-medium">{{ assistantName }} ainda não conhece seu jeito de pensar</p>
              <p class="mt-1 text-[13px] leading-5 text-fg-2">
                Uma conversa curta de apresentação ajuda a perguntar melhor desde a primeira ideia. Uns dez minutos.
              </p>
            </div>
            <button type="button" class="btn btn-secondary btn-sm shrink-0" :disabled="!ready" @click="startIntro">
              Fazer a apresentação
            </button>
          </div>
          <RouterLink
            v-if="recent"
            :to="`/s/${recent.id}`"
            class="flex items-center gap-4 rounded-2xl border hairline px-5 py-4 transition-colors hover:bg-fg/4"
          >
            <div class="min-w-0 flex-1">
              <p class="text-[12px] text-fg-3">Continuar de onde parou</p>
              <p class="mt-0.5 truncate text-[14px] font-medium">{{ recent.title || 'Nova sessão' }}</p>
            </div>
            <span class="meta shrink-0">{{ PHASE_LABELS[recent.phase] }} · {{ when(recent.updatedAt) }}</span>
          </RouterLink>
        </div>
      </div>
    </div>
  </div>
</template>
