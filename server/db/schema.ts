// Migrações do banco. Cada entrada leva o banco de uma versão para a seguinte;
// nunca edite uma migração que já rodou: acrescente outra no fim.

export const MIGRATIONS: string[] = [
  `
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('ideia', 'apresentacao')),
    title TEXT NOT NULL DEFAULT '',
    title_locked INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'arquivada', 'concluida')),
    phase TEXT NOT NULL DEFAULT 'ideia',
    profile_seq INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX sessions_updated_idx ON sessions (updated_at DESC);

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    thinking TEXT,
    depth TEXT CHECK (depth IN ('rapido', 'profundo')),
    action TEXT,
    model TEXT,
    prompt_tokens INTEGER,
    output_tokens INTEGER,
    duration_ms INTEGER,
    interrupted INTEGER NOT NULL DEFAULT 0,
    rating INTEGER NOT NULL DEFAULT 0 CHECK (rating IN (-1, 0, 1)),
    correction TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (session_id, seq)
  );

  CREATE TABLE dossiers (
    session_id TEXT PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    through_seq INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE profile_items (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('pensamento', 'valores', 'recursos', 'habilidades', 'objetivos', 'preferencias')),
    text TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('proposto', 'aprovado', 'descartado')),
    source_session_id TEXT REFERENCES sessions (id) ON DELETE SET NULL,
    source_seq INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX profile_items_status_idx ON profile_items (status);

  CREATE TABLE documents (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('consenso')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX documents_session_idx ON documents (session_id, created_at DESC);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // v2: de onde veio cada fala (digitada ou numa ligação)
  `
  ALTER TABLE messages ADD COLUMN via TEXT NOT NULL DEFAULT 'texto' CHECK (via IN ('texto', 'voz'));
  `,
  // v3: projetos, que agrupam conversas, e o áudio das mensagens faladas. Apagar um projeto
  // não apaga as conversas dele. O áudio fica na última coluna: ler o resto da linha não o carrega.
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    share INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  ALTER TABLE sessions ADD COLUMN project_id TEXT REFERENCES projects (id) ON DELETE SET NULL;
  CREATE INDEX sessions_project_idx ON sessions (project_id);

  CREATE TABLE audios (
    id TEXT PRIMARY KEY,
    message_id TEXT UNIQUE REFERENCES messages (id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    peaks TEXT NOT NULL,
    transcript TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data BLOB NOT NULL
  );
  `,
]

export const REQUIRED_TABLES = ['sessions', 'messages', 'dossiers', 'profile_items', 'documents', 'settings', 'meta']
