import { Database } from 'bun:sqlite'
import { closeSync, mkdirSync, openSync, readdirSync, readSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { MIGRATIONS, REQUIRED_TABLES } from './schema'

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '')

export function openDatabase(file: string, backupsDir: string): Database {
  const db = new Database(file, { create: true, strict: true })
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA synchronous = NORMAL')
  migrate(db, backupsDir)
  return db
}

export function schemaVersion(db: Database): number {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  const row = db.query("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | null
  return row ? Number(row.value) : 0
}

function migrate(db: Database, backupsDir: string) {
  let version = schemaVersion(db)
  if (version > MIGRATIONS.length) {
    throw new Error('Este banco é de uma versão mais nova do app.')
  }
  // Antes de mexer num banco que já tem dados, guarda uma cópia.
  if (version > 0 && version < MIGRATIONS.length) backupTo(db, backupsDir, `antes-da-migracao-v${version}`)
  for (; version < MIGRATIONS.length; version++) {
    const sql = MIGRATIONS[version] as string
    const next = version + 1
    db.transaction(() => {
      db.exec(sql)
      db.query(
        "INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      ).run(String(next))
    })()
  }
}

/** Cópia consistente do banco, feita com o banco aberto. Guarda as 15 mais recentes. */
export function backupTo(db: Database, dir: string, prefix: string): string {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${prefix}-${stamp()}.db`)
  db.query('VACUUM INTO ?').run(file)
  const backups = readdirSync(dir)
    .filter((name) => name.endsWith('.db'))
    .sort()
  for (const old of backups.slice(0, Math.max(0, backups.length - 15))) rmSync(join(dir, old), { force: true })
  return file
}

/** Confere se um arquivo é um backup do JARVIS antes de colocá-lo no lugar do banco. */
export function validateBackupFile(file: string): string | null {
  const header = Buffer.alloc(16)
  const fd = openSync(file, 'r')
  try {
    readSync(fd, header, 0, 16, 0)
  } finally {
    closeSync(fd)
  }
  if (header.toString('latin1') !== 'SQLite format 3\u0000') return 'Esse arquivo não é uma cópia de segurança válida.'

  let db: Database | undefined
  try {
    db = new Database(file, { readonly: true })
    const tables = new Set(
      (db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name),
    )
    if (!REQUIRED_TABLES.every((t) => tables.has(t))) return 'Esse arquivo não é uma cópia de segurança válida.'
    const row = db.query("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | null
    if (!row || Number(row.value) > MIGRATIONS.length) return 'Essa cópia é de uma versão mais nova do app.'
    const check = db.query('PRAGMA integrity_check').get() as Record<string, string> | null
    if (!check || Object.values(check)[0] !== 'ok') return 'O backup está corrompido.'
    return null
  } catch {
    return 'Não consegui ler esse backup.'
  } finally {
    db?.close()
  }
}
