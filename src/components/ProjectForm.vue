<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LIMITS } from '@shared/types'
import { assistantName, createProject, deleteProject, moveSession, projectById, updateProject } from '@/store'
import { confirmDialog, toast, toastError, ui } from '@/ui'

const route = useRoute()
const router = useRouter()

const form = computed(() => ui.projectForm)
const editing = computed(() => (form.value?.id ? projectById(form.value.id) : null))
const name = ref('')
const notes = ref('')
const share = ref(true)
const saving = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

watch(form, (value) => {
  if (!value) return
  const project = editing.value
  name.value = project?.name ?? ''
  notes.value = project?.notes ?? ''
  share.value = project?.share ?? true
  void nextTick(() => nameInput.value?.focus())
})

function close() {
  ui.projectForm = null
}

async function save() {
  const request = form.value
  if (!request || saving.value || !name.value.trim()) return
  saving.value = true
  const data = { name: name.value.trim(), notes: notes.value.trim(), share: share.value }
  try {
    if (request.id) {
      await updateProject(request.id, data)
    } else {
      const project = await createProject(data)
      if (request.moveSession) {
        await moveSession(request.moveSession, project.id)
        toast(`Conversa movida para ${project.name}`)
      } else {
        void router.push(`/p/${project.id}`)
      }
    }
    close()
  } catch (error) {
    toastError(error)
  } finally {
    saving.value = false
  }
}

async function remove() {
  const project = editing.value
  if (!project) return
  const ok = await confirmDialog({
    title: `Excluir o projeto ${project.name}?`,
    body: 'As conversas continuam salvas, fora de qualquer projeto. O texto sobre o projeto é apagado.',
    confirmLabel: 'Excluir projeto',
    danger: true,
  })
  if (!ok) return
  try {
    await deleteProject(project.id)
    close()
    if (route.path === `/p/${project.id}`) void router.push('/')
  } catch (error) {
    toastError(error)
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  close()
}
</script>

<template>
  <Transition name="fundo">
    <div v-if="form" class="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-6" @mousedown.self="close" @keydown="onKeydown">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="projeto-titulo"
        class="entra max-h-full w-full max-w-[480px] overflow-y-auto rounded-2xl border hairline bg-card p-6 shadow-float"
        @submit.prevent="save"
      >
        <h2 id="projeto-titulo" class="text-[16px] font-medium leading-6">{{ form.id ? 'Editar projeto' : 'Novo projeto' }}</h2>

        <label for="projeto-nome" class="mt-5 block text-[13px] text-fg-2">Nome</label>
        <input
          id="projeto-nome"
          ref="nameInput"
          v-model="name"
          class="field mt-1.5"
          :maxlength="LIMITS.projectName"
          placeholder="Padaria da família"
          autocomplete="off"
        />

        <label for="projeto-notas" class="mt-5 block text-[13px] text-fg-2">O que {{ assistantName }} precisa saber (opcional)</label>
        <textarea
          id="projeto-notas"
          v-model="notes"
          class="field mt-1.5"
          rows="4"
          :maxlength="LIMITS.projectNotes"
          placeholder="Quem participa, o que já existe, o que não pode mudar"
        />
        <p class="mt-1.5 text-[12px] leading-4 text-fg-3">Vale para todas as conversas do projeto.</p>

        <label class="mt-5 flex cursor-pointer items-start gap-3">
          <input v-model="share" type="checkbox" class="mt-0.5 size-4 shrink-0 accent-[var(--c-accent)]" />
          <span>
            <span class="block text-[14px] leading-5">Lembrar das decisões entre as conversas</span>
            <span class="mt-0.5 block text-[13px] leading-5 text-fg-3">Cada conversa conhece o destino e as decisões das outras. Desmarque se elas não tiverem relação.</span>
          </span>
        </label>

        <div class="mt-6 flex items-center justify-end gap-2">
          <button v-if="form.id" type="button" class="btn btn-quiet btn-sm mr-auto text-bad hover:text-bad" @click="remove">Excluir projeto</button>
          <button type="button" class="btn btn-quiet btn-sm" @click="close">Cancelar</button>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="saving || !name.trim()">{{ form.id ? 'Salvar' : 'Criar projeto' }}</button>
        </div>
      </form>
    </div>
  </Transition>
</template>
