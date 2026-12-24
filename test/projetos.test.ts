import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ConversationsFile, Dossier, ImportResult, Project, Session, SessionDetail } from '../shared/types'
import { openDatabase, schemaVersion, validateBackupFile } from '../server/db/database'
import { Repo } from '../server/db/repo'
import { MIGRATIONS } from '../server/db/schema'
import { startTestApp } from './app-de-teste'

describe('projetos', () => {
  let t: ReturnType<typeof startTestApp>
  let padaria: Project

  beforeAll(async () => {
    t = startTestApp(7795)
    await t.useModel()
  })
  afterAll(() => t.close())

  const create = (projectId: string | null = null) => t.json<SessionDetail>('POST', '/api/sessions', { kind: 'ideia', projectId })
  const say = async (id: string, content: string) => t.events(await t.request('POST', `/api/sessions/${id}/messages`, { content }))

  test('cria, muda e valida', async () => {
    padaria = await t.json<Project>('POST', '/api/projects', { name: '  Padaria  ', notes: 'Eu e a minha irmã.' })
    expect(padaria).toMatchObject({ name: 'Padaria', notes: 'Eu e a minha irmã.', share: true })
    await t.json('POST', '/api/projects', { name: 'Ágora' })
    await t.json('POST', '/api/projects', { name: 'curso online' })
    // Ordem alfabética, sem ligar para acento e maiúscula.
    expect((await t.json<Project[]>('GET', '/api/projects')).map((p) => p.name)).toEqual(['Ágora', 'curso online', 'Padaria'])
    expect((await t.request('POST', '/api/projects', { name: ' ' })).status).toBe(400)
    expect((await t.request('POST', '/api/projects', { name: 'x'.repeat(81) })).status).toBe(413)
    expect((await t.request('PATCH', `/api/projects/${padaria.id}`, { share: 'sim' })).status).toBe(400)
    expect((await t.request('PATCH', `/api/projects/${Bun.randomUUIDv7()}`, { name: 'x' })).status).toBe(404)
  })

  test('a conversa nasce no projeto, muda de lugar sem sair da ordem e sobrevive ao projeto', async () => {
    const { session } = await create(padaria.id)
    expect(session.projectId).toBe(padaria.id)
    const outro = await t.json<Project>('POST', '/api/projects', { name: 'Passageiro' })
    const moved = await t.json<Session>('PATCH', `/api/sessions/${session.id}`, { projectId: outro.id })
    expect(moved).toMatchObject({ projectId: outro.id, updatedAt: session.updatedAt })
    expect((await t.request('PATCH', `/api/sessions/${session.id}`, { projectId: Bun.randomUUIDv7() })).status).toBe(404)
    await t.json('DELETE', `/api/projects/${outro.id}`)
    expect((await t.json<SessionDetail>('GET', `/api/sessions/${session.id}`)).session.projectId).toBeNull()
    expect((await t.json<Session>('PATCH', `/api/sessions/${session.id}`, { projectId: null })).projectId).toBeNull()
    expect((await t.request('POST', '/api/sessions', { kind: 'ideia', projectId: outro.id })).status).toBe(404)
  })

  test('a apresentação fica fora dos projetos', async () => {
    const { session } = await t.json<SessionDetail>('POST', '/api/sessions', { kind: 'apresentacao' })
    expect((await t.request('PATCH', `/api/sessions/${session.id}`, { projectId: padaria.id })).status).toBe(400)
  })

  test('o modelo recebe o contexto do projeto e o que as outras conversas decidiram', async () => {
    const ponto = (await create(padaria.id)).session
    await t.json<Session>('PATCH', `/api/sessions/${ponto.id}`, { title: 'Ponto comercial' })
    await t.json<Dossier>('PATCH', `/api/sessions/${ponto.id}/dossier`, { op: 'add', section: 'decisions', text: 'Começar na garagem da tia' })
    const { session } = await create(padaria.id)
    await say(session.id, 'Vamos falar do cardápio.')
    expect(t.lastSystemPrompt()).toContain('projeto "Padaria"')
    expect(t.lastSystemPrompt()).toContain('Eu e a minha irmã.')
    expect(t.lastSystemPrompt()).toContain('- Ponto comercial: decidido: Começar na garagem da tia')

    // Sem compartilhar, só o que a pessoa escreveu sobre o projeto.
    await t.json('PATCH', `/api/projects/${padaria.id}`, { share: false })
    await say(session.id, 'E os preços?')
    expect(t.lastSystemPrompt()).toContain('Eu e a minha irmã.')
    expect(t.lastSystemPrompt()).not.toContain('garagem da tia')

    // Arquivada deixa de contar; fora do projeto, nada disso aparece.
    await t.json('PATCH', `/api/projects/${padaria.id}`, { share: true })
    await t.json('PATCH', `/api/sessions/${ponto.id}`, { status: 'arquivada' })
    await say(session.id, 'E a embalagem?')
    expect(t.lastSystemPrompt()).not.toContain('garagem da tia')
    await t.json('PATCH', `/api/sessions/${session.id}`, { projectId: null })
    await say(session.id, 'E a entrega?')
    expect(t.lastSystemPrompt()).not.toContain('Padaria')
  })

  test('sugestão do assistente não vira decisão nas outras conversas', async () => {
    const { session: origin } = await create(padaria.id)
    await say(origin.id, 'Quero vender por encomenda.')
    const file = await t.json<ConversationsFile>('GET', `/api/export?session=${origin.id}`)
    await t.json('DELETE', `/api/sessions/${origin.id}`)
    // A fala 1 é da pessoa; a 2, do assistente.
    const item = (text: string, source: number | null, extra = {}) => ({ id: text, text, source, pinned: false, edited: false, ...extra })
    const { dossier } = file.sessions[0]!
    dossier.destination = item('Chegar a vinte restaurantes', 2)
    dossier.decisions = [
      item('Só por encomenda', 1),
      item('Testar em dez restaurantes', 2),
      item('Contratar um motoboy', null),
      item('Forno usado', 2, { pinned: true }),
      item('Abrir às seis', 2, { edited: true }),
    ]
    await t.json('POST', '/api/import', file)
    const { session } = await create(padaria.id)
    await say(session.id, 'O que já combinamos?')
    const prompt = t.lastSystemPrompt()
    expect(prompt).toContain('decidido: Só por encomenda; Forno usado; Abrir às seis')
    for (const own of ['restaurantes', 'motoboy']) expect(prompt).not.toContain(own)
  })

  test('a leitura antecipada de uma conversa nova já conta com o projeto', async () => {
    const reading = () =>
      t.fake.calls.findLast((c) => c.path === '/api/chat' && (c.body?.options as { num_predict?: number })?.num_predict === 1 && JSON.stringify(c.body).includes('Eu e a minha irmã'))
    await t.json('POST', '/api/aquecer', { sessao: null, projeto: padaria.id })
    for (let i = 0; i < 100 && !reading(); i++) await Bun.sleep(20)
    expect(reading()).toBeDefined()
  })

  test('a exportação leva o projeto: pelo id, pelo nome igual ou criando', async () => {
    const other = startTestApp(7794)
    try {
      const { session } = await create(padaria.id)
      await say(session.id, 'Quero falar dos fornecedores.')
      const file = await t.json<ConversationsFile>('GET', `/api/export?session=${session.id}`)
      expect(file.sessions[0]?.project).toEqual({ id: padaria.id, name: 'Padaria', notes: 'Eu e a minha irmã.', share: true })
      expect(await other.json<ImportResult>('POST', '/api/import', file)).toMatchObject({ imported: 1 })
      expect((await other.json<Project[]>('GET', '/api/projects')).map((p) => [p.id, p.name])).toEqual([[padaria.id, 'Padaria']])

      // Do outro lado já existe um projeto com o mesmo nome: a conversa entra nele, e ele não muda.
      const third = startTestApp(7793)
      try {
        const local = await third.json<Project>('POST', '/api/projects', { name: 'PADARIA', notes: 'Daqui.' })
        await third.json('POST', '/api/import', file)
        expect(await third.json<Project[]>('GET', '/api/projects')).toEqual([local])
        expect((await third.json<SessionDetail>('GET', `/api/sessions/${session.id}`)).session.projectId).toBe(local.id)

        // Arquivo de antes dos projetos continua valendo.
        const old = structuredClone(file) as unknown as { sessions: Record<string, unknown>[] }
        for (const s of old.sessions) {
          delete s.project
          s.id = Bun.randomUUIDv7()
          ;(s.messages as { content: string }[])[0]!.content = 'Conversa antiga.'
        }
        expect(await third.json<ImportResult>('POST', '/api/import', old)).toMatchObject({ imported: 1 })
        const bad = structuredClone(file)
        bad.sessions[0]!.project!.name = ''
        expect((await third.request('POST', '/api/import', bad)).status).toBe(400)
      } finally {
        third.close()
      }
    } finally {
      other.close()
    }
  })
})

describe('migração para os lembretes', () => {
  test('o banco da versão 5 ganha a tabela, com cópia antes e sem perder nada', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-migra-'))
    try {
      const file = join(dir, 'jarvis.db')
      const old = new Database(file, { create: true, strict: true })
      old.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
      for (const sql of MIGRATIONS.slice(0, 5)) old.exec(sql)
      old.exec("INSERT INTO meta VALUES ('schema_version', '5')")
      old.exec("INSERT INTO sessions (id, kind, title, created_at, updated_at) VALUES ('s1', 'ideia', 'Café', '2026-12-21', '2026-12-21')")
      old.close()
      expect(validateBackupFile(file)).toBeNull()

      const db = openDatabase(file, join(dir, 'backups'))
      const repo = new Repo(db)
      expect(repo.listReminders()).toEqual([])
      const reminder = repo.createReminder({ kind: 'lembrete', text: 'pagar a luz', dueAt: '2026-12-25T12:00:00.000Z', repeat: null, sessionId: 's1' })
      expect(repo.listReminders()).toEqual([reminder])
      // Apagar a conversa em que ele nasceu não apaga o lembrete.
      repo.deleteSession('s1')
      expect(repo.listReminders()).toEqual([{ ...reminder, sessionId: null }])
      db.close()
      expect(readdirSync(join(dir, 'backups')).some((n) => n.startsWith('antes-da-migracao-v5'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('migração para projetos e áudios', () => {
  test('um banco da versão anterior ganha as tabelas novas, com cópia antes e sem perder nada', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-migra-'))
    try {
      const file = join(dir, 'jarvis.db')
      const old = new Database(file, { create: true, strict: true })
      old.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
      for (const sql of MIGRATIONS.slice(0, 2)) old.exec(sql)
      old.exec("INSERT INTO meta VALUES ('schema_version', '2')")
      old.exec("INSERT INTO sessions (id, kind, title, created_at, updated_at) VALUES ('s1', 'ideia', 'Café', '2026-12-21', '2026-12-21')")
      old.exec("INSERT INTO messages (id, session_id, seq, role, content, via, created_at) VALUES ('m1', 's1', 1, 'user', 'Oi', 'voz', '2026-12-21')")
      old.close()
      // Uma cópia de segurança antiga continua podendo ser restaurada.
      expect(validateBackupFile(file)).toBeNull()

      const db = openDatabase(file, join(dir, 'backups'))
      expect(schemaVersion(db)).toBe(MIGRATIONS.length)
      const repo = new Repo(db)
      expect(repo.getSession('s1')).toMatchObject({ title: 'Café', projectId: null, messageCount: 1 })
      expect(repo.listMessages('s1')[0]).toMatchObject({ content: 'Oi', via: 'voz', audio: null })
      expect(repo.listProjects()).toEqual([])
      db.close()
      expect(readdirSync(join(dir, 'backups')).some((n) => n.startsWith('antes-da-migracao-v2'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
