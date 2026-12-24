<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ActionConfirm from './components/ActionConfirm.vue'
import AppSidebar from './components/AppSidebar.vue'
import CommandPalette from './components/CommandPalette.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import ProjectForm from './components/ProjectForm.vue'
import ProjectPicker from './components/ProjectPicker.vue'
import ReminderAlert from './components/ReminderAlert.vue'
import StatusBanner from './components/StatusBanner.vue'
import ToastStack from './components/ToastStack.vue'
import { assistantName, store, waitingReminders } from './store'
import { ui } from './ui'

const route = useRoute()
const router = useRouter()
watchEffect(() => {
  document.title = assistantName.value
})
const bare = computed(() => route.path === '/comecar')
/** Perguntas de uma conversa que não está na tela. As dela aparecem lá mesmo. */
const questions = computed(() => store.status?.confirmations.filter((c) => route.path !== `/s/${c.sessionId}`) ?? [])
/** Quem avisa é o programa perto do relógio. Sem ele, o lembrete aparece nesta janela, calado. */
const alerts = computed(() => (store.status?.companion || route.path === '/lembretes' ? [] : waitingReminders.value.slice(0, 3)))

watch(
  () => ui.goTo,
  (path) => {
    if (!path) return
    ui.goTo = null
    void router.push(path)
  },
)
watch(
  () => route.fullPath,
  () => {
    ui.sidebarOpen = false
  },
)

function onKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    ui.paletteOpen = !ui.paletteOpen
  }
}
// Arquivo solto fora da caixa de mensagem: sem isto, a janela sairia do app para abri-lo.
function ignoreFile(event: DragEvent) {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
}
onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('dragover', ignoreFile)
  window.addEventListener('drop', ignoreFile)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('dragover', ignoreFile)
  window.removeEventListener('drop', ignoreFile)
})
</script>

<template>
  <div class="flex h-full bg-base text-fg">
    <template v-if="!bare">
      <AppSidebar class="hidden md:flex" />
      <Transition name="fundo">
        <div v-if="ui.sidebarOpen" class="fixed inset-0 z-30 bg-black/40 md:hidden" @click="ui.sidebarOpen = false" />
      </Transition>
      <Transition name="gaveta-esq">
        <AppSidebar v-if="ui.sidebarOpen" class="fixed inset-y-0 left-0 z-40 flex shadow-float md:hidden" />
      </Transition>
    </template>
    <main class="flex min-w-0 flex-1 flex-col">
      <StatusBanner v-if="!bare" />
      <RouterView v-slot="{ Component, route: current }">
        <component :is="Component" :key="current.path" class="min-h-0 flex-1" />
      </RouterView>
    </main>
    <CommandPalette />
    <ProjectPicker />
    <ProjectForm />
    <ConfirmDialog />
    <!-- No alto, abaixo do cabeçalho: embaixo, o aviso cobria a mensagem e o botão Enviar. -->
    <div class="pointer-events-none fixed right-5 top-[112px] z-[60] flex w-[min(380px,calc(100vw-40px))] flex-col gap-2 sm:top-[72px]">
      <ToastStack />
      <TransitionGroup name="surge">
        <ActionConfirm v-for="question in questions" :key="question.id" :request="question" class="pointer-events-auto shrink-0 shadow-float" />
        <ReminderAlert v-for="reminder in alerts" :key="`${reminder.id} ${reminder.rangAt}`" :reminder="reminder" :now="new Date()" class="pointer-events-auto shrink-0 shadow-float" />
      </TransitionGroup>
    </div>
  </div>
</template>
