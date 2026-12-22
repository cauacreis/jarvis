<script setup lang="ts">
import { computed, ref } from 'vue'
import { Pencil, Pin, PinOff, Trash2 } from 'lucide-vue-next'
import {
  PATH_STATUSES,
  PATH_STATUS_LABELS,
  type DossierEdit,
  type DossierItem,
  type DossierSection,
  type PathItem,
  type PathStatus,
} from '@shared/types'
import { assistantName, editDossier } from '@/store'
import { toast, toastError, ui } from '@/ui'
import InlineEditor from './InlineEditor.vue'

const props = defineProps<{
  sessionId: string
  section: DossierSection
  item: DossierItem | PathItem
  large?: boolean
  readonly?: boolean
}>()
const emit = defineEmits<{ jump: [seq: number] }>()

const editing = ref<'text' | 'reason' | null>(null)
const path = computed(() => (props.section === 'paths' ? (props.item as PathItem) : null))

const STATUS_CLASS: Record<PathStatus, string> = {
  'em-analise': 'text-fg-2',
  descartado: 'text-fg-3',
  escolhido: 'text-accent-ink',
}

async function run(edit: DossierEdit): Promise<boolean> {
  try {
    await editDossier(props.sessionId, edit)
    return true
  } catch (error) {
    toastError(error)
    return false
  }
}

function saveText(text: string) {
  editing.value = null
  if (text !== props.item.text) void run({ op: 'edit', section: props.section, id: props.item.id, text })
}

function saveReason(reason: string) {
  editing.value = null
  if (path.value) void run({ op: 'status', id: props.item.id, status: path.value.status, reason })
}

function togglePin() {
  void run({ op: 'pin', section: props.section, id: props.item.id, pinned: !props.item.pinned })
}

async function remove() {
  if (await run({ op: 'remove', section: props.section, id: props.item.id })) {
    toast(`Item removido. ${assistantName.value} não vai trazê-lo de volta.`)
  }
}

function setStatus(event: Event) {
  const status = (event.target as HTMLSelectElement).value as PathStatus
  void run({ op: 'status', id: props.item.id, status, reason: path.value?.reason ?? '' })
}

function hover(on: boolean) {
  ui.hoverSeq = on ? props.item.source : null
}
</script>

<template>
  <li
    class="group relative -mx-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-fg/4"
    @mouseenter="hover(true)"
    @mouseleave="hover(false)"
  >
    <InlineEditor v-if="editing === 'text'" :initial="item.text" @save="saveText" @cancel="editing = null" />
    <template v-else>
      <div class="flex items-start gap-2">
        <Pin v-if="item.pinned" :size="16" :stroke-width="1.5" class="mt-0.5 shrink-0 text-accent-ink" aria-label="Fixado" />
        <p
          class="min-w-0 flex-1"
          :class="[
            large ? 'text-[15px] leading-6' : 'text-[14px] leading-5',
            path?.status === 'descartado' ? 'text-fg-3 line-through decoration-fg/30' : 'text-fg',
          ]"
        >
          {{ item.text }}
        </p>
        <button
          v-if="item.source"
          type="button"
          class="rastro mt-px shrink-0"
          :aria-label="`Ir para a fala ${item.source}`"
          :title="`Veio da fala ${item.source}`"
          @click="emit('jump', item.source)"
        >
          {{ item.source }}
        </button>
      </div>

      <div v-if="path" class="mt-1.5 flex items-start gap-2 text-[12px] leading-5">
        <select
          v-if="!readonly"
          class="h-6 shrink-0 cursor-pointer rounded-md border hairline bg-raised px-1.5 text-[12px] outline-none"
          :class="STATUS_CLASS[path.status]"
          :value="path.status"
          aria-label="Situação do caminho"
          @change="setStatus"
        >
          <option v-for="status in PATH_STATUSES" :key="status" :value="status">{{ PATH_STATUS_LABELS[status] }}</option>
        </select>
        <span v-else class="shrink-0" :class="STATUS_CLASS[path.status]">{{ PATH_STATUS_LABELS[path.status] }}</span>
        <InlineEditor
          v-if="editing === 'reason'"
          class="min-w-0 flex-1"
          :initial="path.reason"
          placeholder="Por que descartado ou escolhido"
          @save="saveReason"
          @cancel="editing = null"
        />
        <button
          v-else-if="!readonly"
          type="button"
          class="min-w-0 flex-1 pt-0.5 text-left text-fg-3 transition-colors hover:text-fg-2"
          @click="editing = 'reason'"
        >
          {{ path.reason || (path.status === 'em-analise' ? '' : 'Escrever o motivo') }}
        </button>
        <span v-else-if="path.reason" class="min-w-0 flex-1 pt-0.5 text-fg-3">{{ path.reason }}</span>
      </div>

      <div
        v-if="!readonly"
        class="pointer-events-none absolute top-1 flex items-center gap-0.5 rounded-lg border hairline bg-card p-0.5 opacity-0 shadow-top transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
        :class="item.source ? 'right-9' : 'right-1'"
      >
        <button
          type="button"
          class="btn btn-quiet btn-icon-sm"
          :aria-label="item.pinned ? 'Soltar' : `Fixar: ${assistantName} não muda este item`"
          :title="item.pinned ? 'Soltar' : `Fixar: ${assistantName} não muda este item`"
          @click="togglePin"
        >
          <PinOff v-if="item.pinned" :size="16" :stroke-width="1.5" />
          <Pin v-else :size="16" :stroke-width="1.5" />
        </button>
        <button type="button" class="btn btn-quiet btn-icon-sm" aria-label="Editar" title="Editar" @click="editing = 'text'">
          <Pencil :size="16" :stroke-width="1.5" />
        </button>
        <button type="button" class="btn btn-quiet btn-icon-sm" aria-label="Remover" title="Remover" @click="remove">
          <Trash2 :size="16" :stroke-width="1.5" />
        </button>
      </div>
    </template>
  </li>
</template>
