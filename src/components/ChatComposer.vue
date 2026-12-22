<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ArrowUp, Crosshair, MapPin, Microscope, Signpost, Square } from 'lucide-vue-next'
import { LIMITS, QUICK_ACTIONS, QUICK_ACTION_LABELS, type DepthChoice, type QuickAction, type SessionKind } from '@shared/types'
import { assistantName, preferredDepth, readAhead, store } from '@/store'

const props = withDefaults(
  defineProps<{
    draftKey: string
    kind?: SessionKind | null
    busy?: boolean
    disabled?: boolean
    placeholder?: string
    autofocus?: boolean
  }>(),
  { kind: null, busy: false, disabled: false, placeholder: 'Escreva aqui', autofocus: false },
)
const emit = defineEmits<{
  submit: [payload: { content: string; depth: DepthChoice }]
  action: [action: QuickAction, depth: DepthChoice]
  stop: []
}>()

const ACTION_ICONS = { aprofundar: Microscope, caminhos: Signpost, atacar: Crosshair, onde: MapPin } as const
const ACTION_HINTS = computed<Record<QuickAction, string>>(() => ({
  aprofundar: `${assistantName.value} faz as perguntas que ainda faltam`,
  caminhos: 'Pelo menos três caminhos, um fora do óbvio, comparados',
  atacar: 'Pré-mortem: por que isso daria errado daqui a um ano',
  onde: 'O que está decidido, o que falta e a próxima pergunta',
}))
const DEPTHS = [
  { value: 'auto', label: 'Automático', hint: 'Conversa rápido e avisa quando a pergunta pede para pensar' },
  { value: 'rapido', label: 'Rápido', hint: 'Responde direto' },
  { value: 'profundo', label: 'Profundo', hint: 'Pensa antes de responder. Demora mais.' },
] as const

const area = ref<HTMLTextAreaElement | null>(null)
const text = computed({
  get: () => store.drafts[props.draftKey] ?? '',
  set: (value: string) => {
    store.drafts[props.draftKey] = value
  },
})
const depth = ref<DepthChoice>(preferredDepth())
watch(depth, (value) => {
  try {
    localStorage.setItem('jarvis-profundidade', value)
  } catch {
    // sem armazenamento: vale só nesta aba
  }
})
const thinking = computed(() => store.status?.thinking ?? false)
const effectiveDepth = computed<DepthChoice>(() => (thinking.value ? depth.value : 'auto'))
const canSend = computed(() => !props.busy && !props.disabled && text.value.trim().length > 0)

function autosize() {
  const el = area.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`
}
watch(text, (value) => {
  void nextTick(autosize)
  if (value) prepare()
})

/** Quem põe o cursor aqui vai escrever: o modelo já adianta a leitura. */
function prepare() {
  if (!props.disabled && !props.busy) readAhead(props.draftKey === 'nova' ? null : props.draftKey)
}

function submit() {
  if (!canSend.value) return
  const content = text.value.trim()
  text.value = ''
  emit('submit', { content, depth: effectiveDepth.value })
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    submit()
  }
}

function runAction(action: QuickAction) {
  if (props.busy || props.disabled) return
  emit('action', action, effectiveDepth.value)
}

onMounted(() => {
  autosize()
  if (props.autofocus && !props.disabled) area.value?.focus()
})

defineExpose({ focus: () => area.value?.focus() })
</script>

<template>
  <div>
    <div v-if="kind === 'ideia'" class="mb-2 flex flex-wrap gap-1.5">
      <button
        v-for="action in QUICK_ACTIONS"
        :key="action"
        type="button"
        class="inline-flex h-7 items-center gap-1.5 rounded-lg border hairline px-2.5 text-[13px] text-fg-2 transition-colors hover:border-fg/16 hover:text-fg disabled:opacity-45 disabled:hover:border-fg/8 disabled:hover:text-fg-2"
        :title="ACTION_HINTS[action]"
        :disabled="busy || disabled"
        @click="runAction(action)"
      >
        <component :is="ACTION_ICONS[action]" :size="16" :stroke-width="1.5" class="text-fg-3" />
        {{ QUICK_ACTION_LABELS[action] }}
      </button>
    </div>

    <div
      class="rounded-2xl border bg-card shadow-top transition-colors"
      :class="disabled ? 'border-fg/6' : 'border-fg/10 focus-within:border-fg/20'"
    >
      <label class="sr-only" :for="`caixa-${draftKey}`">Mensagem</label>
      <textarea
        :id="`caixa-${draftKey}`"
        ref="area"
        v-model="text"
        rows="1"
        class="block max-h-[40vh] w-full resize-none bg-transparent px-4 pb-2 pt-3.5 text-[15px] leading-6 outline-none disabled:opacity-60"
        :placeholder="placeholder"
        :disabled="disabled"
        :maxlength="LIMITS.message"
        @keydown="onKeydown"
        @focus="prepare"
      />
      <div class="flex items-center gap-2 px-2 pb-2">
        <p class="hidden pl-2 text-[12px] text-fg-3 sm:block">
          <kbd class="keycap">Enter</kbd> envia
          <span class="mx-1">·</span>
          <kbd class="keycap">Shift</kbd> <kbd class="keycap">Enter</kbd> quebra a linha
        </p>
        <div class="flex-1" />
        <div
          v-if="thinking"
          class="flex h-7 items-center rounded-lg border hairline bg-raised p-0.5"
          role="radiogroup"
          aria-label="Profundidade da resposta"
        >
          <button
            v-for="option in DEPTHS"
            :key="option.value"
            type="button"
            role="radio"
            :aria-checked="depth === option.value"
            class="h-6 rounded-md px-2.5 text-[12px] font-medium transition-colors"
            :class="depth === option.value ? 'bg-card text-fg shadow-top' : 'text-fg-3 hover:text-fg-2'"
            :title="option.hint"
            @click="depth = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <button
          v-if="busy"
          type="button"
          class="btn btn-secondary btn-icon"
          aria-label="Parar a resposta"
          title="Parar (Esc)"
          @click="emit('stop')"
        >
          <Square :size="12" :stroke-width="1.5" fill="currentColor" />
        </button>
        <button
          v-else
          type="button"
          class="btn btn-primary btn-icon"
          aria-label="Enviar"
          title="Enviar (Enter)"
          :disabled="!canSend"
          @click="submit"
        >
          <ArrowUp :size="16" :stroke-width="1.5" />
        </button>
      </div>
    </div>
  </div>
</template>
