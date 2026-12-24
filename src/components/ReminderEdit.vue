<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { whenPhrase } from '@shared/calendario'
import { LIMITS, type Reminder } from '@shared/types'
import { changeReminder, explain, useReading } from '@/lembretes'
import { errorText } from '@/ui'

const props = defineProps<{ reminder: Reminder; now: Date }>()
const emit = defineEmits<{ close: [] }>()

const text = ref(props.reminder.text)
// A hora se muda escrevendo como se fala.
const written = whenPhrase(props.reminder, props.now)
const when = ref(written)
const drafts = useReading(when)
const field = ref<HTMLInputElement | null>(null)
const problem = ref('')
const saving = ref(false)

const reading = computed(() => {
  const draft = drafts.value[0]
  if (when.value.trim() === written || !draft) return ''
  return draft.text ? `Não entendi "${draft.text}"` : explain(draft, props.now)
})

async function save() {
  if (saving.value) return
  saving.value = true
  problem.value = ''
  try {
    const patch: { text?: string; when?: string } = {}
    if (text.value.trim() !== props.reminder.text) patch.text = text.value.trim()
    if (when.value.trim() !== written) patch.when = when.value.trim()
    if (patch.text !== undefined || patch.when !== undefined) await changeReminder(props.reminder.id, patch)
    emit('close')
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    saving.value = false
  }
}

onMounted(() => void nextTick(() => field.value?.focus()))
</script>

<template>
  <form class="my-2 rounded-xl border hairline bg-card p-4" @submit.prevent="save" @keydown.esc.stop.prevent="emit('close')">
    <div class="grid gap-3 sm:grid-cols-2">
      <div>
        <label :for="`assunto-${reminder.id}`" class="label">O quê</label>
        <input :id="`assunto-${reminder.id}`" ref="field" v-model="text" class="field mt-1" :maxlength="LIMITS.reminder" autocomplete="off" />
      </div>
      <div>
        <label :for="`quando-${reminder.id}`" class="label">Quando</label>
        <input :id="`quando-${reminder.id}`" v-model="when" class="field mt-1" :maxlength="LIMITS.reminder" autocomplete="off" :aria-describedby="`leitura-${reminder.id}`" @input="problem = ''" />
      </div>
    </div>
    <div class="mt-3 flex flex-wrap items-center justify-end gap-2">
      <p :id="`leitura-${reminder.id}`" class="mr-auto min-h-5 text-[13px] leading-5" :class="problem ? 'text-bad' : 'text-fg-2'" aria-live="polite">{{ problem || reading }}</p>
      <button type="button" class="btn btn-quiet btn-xs" @click="emit('close')">Cancelar</button>
      <button type="submit" class="btn btn-primary btn-xs" :disabled="saving || !when.trim()">Salvar</button>
    </div>
  </form>
</template>
