<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import AppSidebar from './components/AppSidebar.vue'
import CommandPalette from './components/CommandPalette.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import StatusBanner from './components/StatusBanner.vue'
import ToastStack from './components/ToastStack.vue'
import { assistantName } from './store'
import { ui } from './ui'

const route = useRoute()
watchEffect(() => {
  document.title = assistantName.value
})
const bare = computed(() => route.path === '/comecar')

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
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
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
    <ConfirmDialog />
    <ToastStack />
  </div>
</template>
