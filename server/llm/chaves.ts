// Onde moram as chaves das IAs de fora: no cofre de credenciais do Windows, que só abre
// para o usuário dele. Nunca em data/, na cópia de segurança, na exportação ou nos registros.

export interface KeyStore {
  get(id: string): Promise<string | null>
  set(id: string, key: string): Promise<void>
  remove(id: string): Promise<void>
}

export function systemKeys(service: string): KeyStore {
  return {
    get: (name) => Bun.secrets.get({ service, name }),
    set: (name, value) => Bun.secrets.set({ service, name, value }),
    remove: async (name) => {
      await Bun.secrets.delete({ service, name })
    },
  }
}

/** Só enquanto o processo vive. Para os testes. */
export function memoryKeys(): KeyStore {
  const keys = new Map<string, string>()
  return {
    get: async (id) => keys.get(id) ?? null,
    set: async (id, key) => {
      keys.set(id, key)
    },
    remove: async (id) => {
      keys.delete(id)
    },
  }
}
