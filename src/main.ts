import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './styles.css'
import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { connectEvents, loadProjects, loadReminders, loadSessions, loadStatus } from './store'

async function start() {
  // O estado vem antes das rotas: sem modelo escolhido, a primeira tela é a preparação.
  await Promise.allSettled([loadStatus(), loadProjects(), loadSessions(), loadReminders()])
  connectEvents()
  // O programa do relógio abre a janela já numa tela. Só um caminho daqui vale.
  const screen = new URLSearchParams(window.location.search).get('tela')
  const app = createApp(App)
  if (screen && /^\/(?!\/)/.test(screen)) await router.replace(screen)
  app.use(router)
  // Sem esperar a rota, o que é de outra tela piscava antes desta.
  await router.isReady()
  app.mount('#app')
}

void start()
