<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'

const props = withDefaults(
  defineProps<{ initial?: string; placeholder?: string; maxlength?: number; saveLabel?: string }>(),
  { initial: '', placeholder: '', maxlength: 400, saveLabel: 'Salvar' },
)
const emit = defineEmits<{ save: [text: string]; cancel: [] }>()

const value = ref(props.initial)
const area = ref<HTMLTextAreaElement | null>(null)

function autosize() {
  const el = area.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + 2}px`
}

function save() {
  const text = value.value.trim()
  if (text) emit('save', text)
  else emit('cancel')
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('cancel')
  } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    save()
  }
}

onMounted(() => {
  void nextTick(() => {
    autosize()
    const el = area.value
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  })
})
</script>

<template>
  <div class="flex flex-col gap-2">
    <textarea
      ref="area"
      v-model="value"
      rows="1"
      class="field"
      :placeholder="placeholder"
      :maxlength="maxlength"
      @input="autosize"
      @keydown="onKeydown"
    />
    <div class="flex items-center justify-end gap-1.5">
      <span class="meta mr-auto hidden sm:inline">Enter salva · Esc cancela</span>
      <button type="button" class="btn btn-quiet btn-xs" @click="emit('cancel')">Cancelar</button>
      <button type="button" class="btn btn-primary btn-xs" :disabled="!value.trim()" @click="save">{{ saveLabel }}</button>
    </div>
  </div>
</template>
