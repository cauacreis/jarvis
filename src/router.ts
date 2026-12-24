import { createRouter, createWebHistory } from 'vue-router'
import { store } from './store'
import HomeView from './views/HomeView.vue'
import ProfileView from './views/ProfileView.vue'
import ProjectView from './views/ProjectView.vue'
import RemindersView from './views/RemindersView.vue'
import SessionView from './views/SessionView.vue'
import SettingsView from './views/SettingsView.vue'
import SetupView from './views/SetupView.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: HomeView },
    { path: '/s/:id', component: SessionView, props: true },
    { path: '/p/:id', component: ProjectView, props: true },
    { path: '/lembretes', component: RemindersView },
    { path: '/voce', component: ProfileView },
    { path: '/ajustes', component: SettingsView },
    { path: '/comecar', component: SetupView },
    { path: '/:rest(.*)*', redirect: '/' },
  ],
})

router.beforeEach((to) => {
  if (store.status && !store.status.settings.setupDone && to.path !== '/comecar') return '/comecar'
  return true
})
