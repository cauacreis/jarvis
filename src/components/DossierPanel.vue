<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus, RefreshCw, X } from 'lucide-vue-next'
import { LIST_SECTIONS, SECTION_LABELS, type Dossier, type DossierSection, type ListSection } from '@shared/types'
import { assistantName, editDossier, isBusy, refreshDossier, store } from '@/store'
import { toastError } from '@/ui'
import DossierEntry from './DossierEntry.vue'
import InlineEditor from './InlineEditor.vue'
import PhaseTrack from './PhaseTrack.vue'

const props = defineProps<{ sessionId: string; dossier: Dossier; readonly?: boolean; closable?: boolean }>()
const emit = defineEmits<{ jump: [seq: number]; close: [] }>()

const PLACEHOLDERS: Record<DossierSection, string> = {
  idea: 'A ideia em uma frase',
  destination: 'Aonde você quer chegar com essa ideia',
  facts: 'Algo que é verdade e muda a decisão',
  assumptions: 'Algo que está sendo suposto sem prova',
  openQuestions: 'O que ainda falta saber',
  paths: 'Um caminho para chegar ao destino',
  decisions: 'O que você decidiu',
  nextSteps: 'Uma ação concreta',
}

const adding = ref<DossierSection | null>(null)
const state = computed(() => store.dossierState[props.sessionId] ?? 'pronto')
const filled = computed<ListSection[]>(() => LIST_SECTIONS.filter((s) => props.dossier[s].length > 0))
const vacant = computed<ListSection[]>(() => LIST_SECTIONS.filter((s) => props.dossier[s].length === 0))
const empty = computed(() => !props.dossier.idea && !props.dossier.destination && filled.value.length === 0)
const addingVacant = computed(() => adding.value !== null && (vacant.value as DossierSection[]).includes(adding.value))

async function add(section: DossierSection, text: string) {
  adding.value = null
  try {
    await editDossier(props.sessionId, { op: 'add', section, text })
  } catch (error) {
    toastError(error)
  }
}

async function refresh() {
  try {
    await refreshDossier(props.sessionId)
  } catch (error) {
    toastError(error)
  }
}
</script>

<template>
  <aside class="flex-col border-l hairline bg-side" aria-label="Dossiê">
    <header class="flex h-14 shrink-0 items-center gap-3 px-5">
      <h2 class="text-[14px] font-medium">Dossiê</h2>
      <span v-if="state === 'atualizando'" class="flex items-center gap-1.5 text-[12px] text-fg-3">
        <span class="ponto-vivo size-1.5 rounded-full bg-accent" />
        Atualizando
      </span>
      <span v-else-if="state === 'erro'" class="text-[12px] text-bad">Não consegui atualizar</span>
      <div class="flex-1" />
      <button
        v-if="!readonly"
        type="button"
        class="btn btn-quiet btn-icon"
        title="Reler a conversa e atualizar"
        aria-label="Reler a conversa e atualizar o dossiê"
        :disabled="state === 'atualizando' || isBusy(sessionId)"
        @click="refresh"
      >
        <RefreshCw :size="16" :stroke-width="1.5" />
      </button>
      <button v-if="closable" type="button" class="btn btn-quiet btn-icon" aria-label="Fechar o dossiê" @click="emit('close')">
        <X :size="16" :stroke-width="1.5" />
      </button>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-1">
      <PhaseTrack :phase="dossier.phase" />

      <p v-if="empty" class="mt-6 text-[13px] leading-5 text-fg-2">
        O dossiê se preenche sozinho a cada resposta: ideia, destino, fatos, caminhos e decisões. Cada item leva o
        número da fala de onde saiu, como <span class="rastro align-middle">3</span>, e um clique nele leva até lá.
      </p>

      <section class="mt-7">
        <h3 class="text-[13px] font-medium leading-5 text-accent-ink">Destino</h3>
        <ul v-if="dossier.destination" class="mt-1">
          <DossierEntry
            :session-id="sessionId"
            section="destination"
            :item="dossier.destination"
            large
            :readonly="readonly"
            @jump="emit('jump', $event)"
          />
        </ul>
        <InlineEditor
          v-else-if="adding === 'destination'"
          class="mt-2"
          :placeholder="PLACEHOLDERS.destination"
          @save="add('destination', $event)"
          @cancel="adding = null"
        />
        <p v-else class="mt-1 text-[13px] leading-5 text-fg-3">
          Ainda não definido. {{ assistantName }} vai perguntar o cenário final que você quer alcançar.
          <button
            v-if="!readonly"
            type="button"
            class="text-fg-2 underline decoration-fg/30 underline-offset-2 transition-colors hover:text-fg"
            @click="adding = 'destination'"
          >
            Escrever agora
          </button>
        </p>
      </section>

      <section class="mt-6">
        <h3 class="label">Ideia</h3>
        <ul v-if="dossier.idea" class="mt-1">
          <DossierEntry
            :session-id="sessionId"
            section="idea"
            :item="dossier.idea"
            :readonly="readonly"
            @jump="emit('jump', $event)"
          />
        </ul>
        <InlineEditor
          v-else-if="adding === 'idea'"
          class="mt-2"
          :placeholder="PLACEHOLDERS.idea"
          @save="add('idea', $event)"
          @cancel="adding = null"
        />
        <p v-else class="mt-1 text-[13px] leading-5 text-fg-3">Aparece depois da primeira resposta.</p>
      </section>

      <section v-for="section in filled" :key="section" class="mt-6">
        <div class="flex h-7 items-center gap-2">
          <h3 class="label">{{ SECTION_LABELS[section] }}</h3>
          <span class="meta">{{ dossier[section].length }}</span>
          <div class="flex-1" />
          <button
            v-if="!readonly"
            type="button"
            class="btn btn-quiet btn-icon-sm"
            :aria-label="`Adicionar em ${SECTION_LABELS[section]}`"
            :title="`Adicionar em ${SECTION_LABELS[section]}`"
            @click="adding = section"
          >
            <Plus :size="16" :stroke-width="1.5" />
          </button>
        </div>
        <ul class="mt-0.5 flex flex-col">
          <DossierEntry
            v-for="item in dossier[section]"
            :key="item.id"
            :session-id="sessionId"
            :section="section"
            :item="item"
            :readonly="readonly"
            @jump="emit('jump', $event)"
          />
        </ul>
        <InlineEditor
          v-if="adding === section"
          class="mt-2"
          :placeholder="PLACEHOLDERS[section]"
          @save="add(section, $event)"
          @cancel="adding = null"
        />
      </section>

      <section v-if="vacant.length && !empty" class="mt-8 border-t hairline pt-4">
        <p class="text-[12px] leading-5 text-fg-3">
          Ainda vazio:
          <template v-for="(section, index) in vacant" :key="section">
            <button
              v-if="!readonly"
              type="button"
              class="text-fg-2 underline decoration-fg/20 underline-offset-2 transition-colors hover:text-fg"
              @click="adding = section"
            >
              {{ SECTION_LABELS[section] }}</button
            ><span v-else>{{ SECTION_LABELS[section] }}</span
            ><span v-if="index < vacant.length - 1">, </span>
          </template>
        </p>
        <template v-if="adding && addingVacant">
          <p class="label mt-3">{{ SECTION_LABELS[adding] }}</p>
          <InlineEditor
            class="mt-1"
            :placeholder="PLACEHOLDERS[adding]"
            @save="add(adding, $event)"
            @cancel="adding = null"
          />
        </template>
      </section>
    </div>
  </aside>
</template>
