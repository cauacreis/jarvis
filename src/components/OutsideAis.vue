<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import type { OutsideModel, OutsideProvider, ProviderId } from '@shared/types'
import { api } from '@/api'
import { assistantName, loadStatus, saveSettings, store } from '@/store'
import { confirmDialog, contextWords, errorText, normalize, toast, toastError } from '@/ui'

// As IAs de fora. A chave vai para o cofre do Windows e nunca volta para a tela.

const providers = ref<OutsideProvider[]>([])
const failed = ref<string | null>(null)
/** O que está aberto embaixo de uma IA: a chave a colar ou os modelos a escolher. */
const open = ref<{ id: ProviderId; show: 'chave' | 'modelos' } | null>(null)
const key = ref('')
const address = ref('')
const problem = ref<string | null>(null)
const busy = ref<ProviderId | null>(null)
const models = ref<OutsideModel[]>([])
const filter = ref('')

const current = computed(() => store.status?.settings.model ?? null)
const usedBy = (p: OutsideProvider) => !!current.value?.startsWith(`@${p.id}/`)
const short = (p: OutsideProvider) => (p.id === 'outra' ? 'essa IA' : `a ${p.name.replace(/ \(.*/, '')}`)
const of = (p: OutsideProvider) => (p.id === 'outra' ? 'dessa IA' : `d${short(p)}`)
const host = (url: string) => new URL(url).host

const shown = computed(() => {
  const words = normalize(filter.value).split(/\s+/).filter(Boolean)
  return models.value.filter((m) => words.every((w) => normalize(`${m.name} ${m.id}`).includes(w)))
})

/** O menor tamanho conhecido que cabe no que a IA oferece, em palavras. */
function remembers(context: number): string {
  if (context >= 900_000) return 'uns 600 mil'
  if (context >= 180_000) return `uns ${Math.round((context * 0.65) / 10_000) * 10} mil`
  return contextWords([131072, 65536, 32768, 16384, 8192].find((size) => context >= size * 0.95) ?? 4096)
}

onMounted(async () => {
  try {
    providers.value = await api.get<OutsideProvider[]>('/api/ias')
  } catch (error) {
    failed.value = errorText(error)
  }
})

function close() {
  open.value = null
  key.value = ''
  problem.value = null
}

function askKey(p: OutsideProvider) {
  close()
  address.value = p.address
  open.value = { id: p.id, show: 'chave' }
  void nextTick(() => document.getElementById(p.id === 'outra' ? 'ia-endereco' : 'ia-chave')?.focus())
}

function show(p: OutsideProvider, list: OutsideModel[]) {
  models.value = list
  filter.value = ''
  open.value = { id: p.id, show: 'modelos' }
}

async function connect(p: OutsideProvider) {
  busy.value = p.id
  problem.value = null
  try {
    const result = await api.post<{ providers: OutsideProvider[]; models: OutsideModel[] }>(`/api/ias/${p.id}`, { key: key.value.trim(), address: address.value.trim() })
    providers.value = result.providers
    key.value = ''
    show(p, result.models)
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    busy.value = null
  }
}

async function choose(p: OutsideProvider) {
  if (open.value?.id === p.id && open.value.show === 'modelos') {
    close()
    return
  }
  busy.value = p.id
  try {
    show(p, await api.get<OutsideModel[]>(`/api/ias/${p.id}/modelos`))
  } catch (error) {
    toastError(error)
  } finally {
    busy.value = null
  }
}

async function use(p: OutsideProvider, model: OutsideModel) {
  if (model.id === current.value) return
  if (!usedBy(p)) {
    const ok = await confirmDialog({
      title: `Usar ${short(p)} nas conversas?`,
      body: `Daqui em diante, o que você escreve ou diz, o dossiê, o que ${assistantName.value} sabe sobre você e o que ele ler neste computador vão para ${short(p)}, que cobra pelo uso. Dá para voltar para o modelo deste computador quando quiser.`,
      confirmLabel: `Usar ${short(p)}`,
    })
    if (!ok) return
  }
  busy.value = p.id
  try {
    await saveSettings({ model: model.id })
    toast(`${assistantName.value} agora responde com ${model.name}`)
    close()
  } catch (error) {
    toastError(error)
  } finally {
    busy.value = null
  }
}

async function disconnect(p: OutsideProvider) {
  const ok = await confirmDialog({
    title: `Desconectar ${short(p)}?`,
    body: `A chave guardada neste computador é apagada.${usedBy(p) ? ' As conversas voltam para o modelo daqui.' : ''} Se ela não vai mais ser usada, apague também na sua conta ${of(p)}.`,
    confirmLabel: 'Desconectar',
    danger: true,
  })
  if (!ok) return
  try {
    providers.value = await api.delete<OutsideProvider[]>(`/api/ias/${p.id}`)
    close()
    await loadStatus()
  } catch (error) {
    toastError(error)
  }
}
</script>

<template>
  <div>
    <p v-if="failed" class="text-[13px] leading-5 text-bad" role="alert">{{ failed }}</p>
    <ul v-else class="divide-y divide-fg/8 rounded-xl border hairline">
      <li v-for="p in providers" :key="p.id" class="px-4 py-2">
        <div class="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
          <p class="min-w-[140px] flex-1 text-[14px]">
            {{ p.name }}
            <span v-if="usedBy(p)" class="ml-1 text-[13px] text-accent-ink">em uso</span>
            <span v-else-if="p.connected" class="ml-1 text-[13px] text-fg-3">
              conectada<template v-if="p.keyEnd">, chave que termina em <span class="font-mono text-[12px]">{{ p.keyEnd }}</span></template>
            </span>
          </p>
          <LoaderCircle v-if="busy === p.id" :size="16" :stroke-width="1.5" class="animate-spin text-fg-3" aria-label="Aguarde" />
          <template v-if="p.connected">
            <button type="button" class="btn btn-secondary btn-xs" :aria-expanded="open?.id === p.id && open.show === 'modelos'" :disabled="!!busy" @click="choose(p)">
              {{ usedBy(p) ? 'Trocar de modelo' : 'Escolher modelo' }}
            </button>
            <button type="button" class="btn btn-quiet btn-xs" :disabled="!!busy" @click="disconnect(p)">Desconectar</button>
          </template>
          <button v-else-if="open?.id !== p.id" type="button" class="btn btn-secondary btn-xs" :disabled="!!busy" @click="askKey(p)">Conectar</button>
        </div>

        <form v-if="open?.id === p.id && open.show === 'chave'" class="flex flex-col gap-3 pb-3 pt-2" @submit.prevent="connect(p)">
          <div v-if="p.id === 'outra'">
            <label for="ia-endereco" class="block text-[13px] text-fg-2">Endereço</label>
            <input id="ia-endereco" v-model="address" class="field mt-1.5 max-w-[420px]" maxlength="300" placeholder="https://exemplo.com/v1" autocomplete="off" />
            <p class="mt-1.5 text-[12px] leading-4 text-fg-3">Serve qualquer IA que siga o formato da OpenAI. Sem https, só vale um programa deste computador.</p>
          </div>
          <div>
            <label for="ia-chave" class="block text-[13px] text-fg-2">Chave {{ of(p) }}<template v-if="p.id === 'outra'">, se ela pedir</template></label>
            <!-- Não é um campo de senha: o Edge ofereceria guardar a chave na conta da Microsoft. -->
            <input id="ia-chave" v-model="key" class="field oculto mt-1.5 max-w-[420px]" maxlength="500" autocomplete="off" />
            <p v-if="p.keyUrl" class="mt-1.5 text-[12px] leading-4 text-fg-3">
              Crie uma em
              <a :href="p.keyUrl" target="_blank" rel="noopener noreferrer" class="text-fg-2 underline underline-offset-2 hover:text-fg">{{ host(p.keyUrl) }}</a>
              e cole aqui. Ela fica no cofre de senhas do Windows.
            </p>
          </div>
          <p v-if="problem" class="text-[13px] leading-5 text-bad" role="alert">{{ problem }}</p>
          <div class="flex gap-2">
            <button type="submit" class="btn btn-primary btn-sm" :disabled="!!busy || (p.id === 'outra' ? !address.trim() : !key.trim())">Conectar</button>
            <button type="button" class="btn btn-quiet btn-sm" @click="close">Cancelar</button>
          </div>
        </form>

        <div v-if="open?.id === p.id && open.show === 'modelos'" class="pb-3 pt-2">
          <label for="ia-filtro" class="sr-only">Filtrar os modelos</label>
          <input v-if="models.length > 8" id="ia-filtro" v-model="filter" class="field mb-2 max-w-[420px]" placeholder="Filtrar" autocomplete="off" />
          <div role="radiogroup" :aria-label="`Modelos ${of(p)}`" class="max-h-72 overflow-y-auto rounded-lg border hairline">
            <button
              v-for="m in shown"
              :key="m.id"
              type="button"
              role="radio"
              :aria-checked="m.id === current"
              class="flex min-h-9 w-full flex-wrap items-center gap-x-3 px-3 py-1.5 text-left text-[13px] transition-colors hover:bg-fg/5"
              :class="m.id === current ? 'bg-raised text-fg' : 'text-fg-2'"
              @click="use(p, m)"
            >
              <span class="min-w-0 flex-1 break-words">{{ m.name }}</span>
              <span v-if="!m.tools" class="text-[12px] text-fg-3">não age no computador</span>
              <span v-if="m.context" class="text-[12px] text-fg-3">lembra {{ remembers(m.context) }} palavras</span>
            </button>
            <p v-if="!shown.length" class="px-3 py-2 text-[13px] text-fg-3">Nenhum modelo com esse nome</p>
          </div>
          <p class="mt-2 text-[12px] leading-4 text-fg-3">Os mais novos vêm primeiro. O preço de cada um está no site {{ of(p) }}.</p>
        </div>
      </li>
    </ul>
  </div>
</template>
