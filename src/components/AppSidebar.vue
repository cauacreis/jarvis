<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronRight, Search, SlidersHorizontal, SquarePen, UserRound } from 'lucide-vue-next'
import type { Session } from '@shared/types'
import { assistantName, isBusy, store } from '@/store'
import { ui, when } from '@/ui'

const route = useRoute()
const router = useRouter()
const showArchived = ref(false)

const groups = computed(() => [
  { key: 'ativa', label: 'Em andamento', items: store.sessions.filter((s) => s.status === 'ativa') },
  { key: 'concluida', label: 'Encerradas', items: store.sessions.filter((s) => s.status === 'concluida') },
])
const archived = computed(() => store.sessions.filter((s) => s.status === 'arquivada'))
const pending = computed(() => store.status?.pendingProfile ?? 0)

function title(session: Session) {
  return session.title || (session.kind === 'apresentacao' ? 'Apresentação' : 'Nova sessão')
}
function isCurrent(session: Session) {
  return route.path === `/s/${session.id}`
}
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

    <nav class="mt-1 min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label="Sessões">
      <p v-if="store.sessionsLoaded && !store.sessions.length" class="px-2 pt-6 text-[13px] leading-5 text-fg-3">
        Suas sessões aparecem aqui.
      </p>
      <template v-for="group in groups" :key="group.key">
        <section v-if="group.items.length" class="pt-5">
          <h2 class="px-2 pb-2 text-[12px] font-medium text-fg-3">{{ group.label }}</h2>
          <ul class="flex flex-col gap-0.5">
            <li v-for="session in group.items" :key="session.id">
              <RouterLink
                :to="`/s/${session.id}`"
                class="flex h-9 items-center gap-2 rounded-lg px-2 text-[14px] transition-colors"
                :class="rowClass(isCurrent(session))"
                :aria-current="isCurrent(session) ? 'page' : undefined"
              >
                <span class="min-w-0 flex-1 truncate">{{ title(session) }}</span>
                <span
                  v-if="isBusy(session.id)"
                  class="ponto-vivo size-1.5 shrink-0 rounded-full bg-accent"
                  role="img"
                  aria-label="Respondendo"
                />
                <span v-else class="meta shrink-0">{{ when(session.updatedAt) }}</span>
              </RouterLink>
            </li>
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
          <li v-for="session in archived" :key="session.id">
            <RouterLink
              :to="`/s/${session.id}`"
              class="flex h-9 items-center gap-2 rounded-lg px-2 text-[14px] transition-colors"
              :class="rowClass(isCurrent(session))"
            >
              <span class="min-w-0 flex-1 truncate">{{ title(session) }}</span>
              <span class="meta shrink-0">{{ when(session.updatedAt) }}</span>
            </RouterLink>
          </li>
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
