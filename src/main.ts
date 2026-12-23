import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './styles.css'
import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { connectEvents, loadProjects, loadSessions, loadStatus } from './store'

async function start() {
  // O estado vem antes das rotas: sem modelo escolhido, a primeira tela é a preparação.
  await Promise.allSettled([loadStatus(), loadProjects(), loadSessions()])
  connectEvents()
  createApp(App).use(router).mount('#app')
}

void start()
