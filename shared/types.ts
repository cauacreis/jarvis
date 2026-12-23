// Tipos e constantes compartilhados entre o servidor e a interface.

export const PHASES = ['ideia', 'destino', 'contexto', 'terreno', 'caminhos', 'arquitetura', 'consenso'] as const
export type Phase = (typeof PHASES)[number]
export const PHASE_LABELS: Record<Phase, string> = {
  ideia: 'Ideia',
  destino: 'Destino',
  contexto: 'Contexto',
  terreno: 'Terreno',
  caminhos: 'Caminhos',
  arquitetura: 'Arquitetura',
  consenso: 'Consenso',
}
export function isPhase(value: unknown): value is Phase {
  return typeof value === 'string' && (PHASES as readonly string[]).includes(value)
}

export type SessionKind = 'ideia' | 'apresentacao'
export type SessionStatus = 'ativa' | 'arquivada' | 'concluida'
export type Depth = 'rapido' | 'profundo'
/** O que a pessoa escolhe. Em "auto", o assistente pensa antes só quando a pergunta pede. */
export const DEPTH_CHOICES = ['auto', 'rapido', 'profundo'] as const
export type DepthChoice = (typeof DEPTH_CHOICES)[number]

export const QUICK_ACTIONS = ['aprofundar', 'caminhos', 'atacar', 'onde'] as const
export type QuickAction = (typeof QUICK_ACTIONS)[number]
export const QUICK_ACTION_LABELS: Record<QuickAction, string> = {
  aprofundar: 'Aprofundar',
  caminhos: 'Outros caminhos',
  atacar: 'Atacar a ideia',
  onde: 'Onde estamos',
}

/** Conversas sobre o mesmo assunto. */
export interface Project {
  id: string
  name: string
  /** O que o assistente precisa saber em todas as conversas do projeto. */
  notes: string
  /** Cada conversa conhece o destino e as decisões das outras do projeto. */
  share: boolean
  createdAt: string
  updatedAt: string
}

export interface Session {
  id: string
  projectId: string | null
  kind: SessionKind
  title: string
  titleLocked: boolean
  status: SessionStatus
  phase: Phase
  createdAt: string
  updatedAt: string
  messageCount: number
}

export type MessageVia = 'texto' | 'voz'

/** O áudio de uma mensagem falada. O texto da mensagem é a transcrição dele. */
export interface MessageAudio {
  durationMs: number
  /** O desenho do som: o volume de cada trecho, de 0 a 100. */
  peaks: number[]
}
/** Quantos trechos o desenho do som tem. */
export const AUDIO_PEAKS = 56
/** Formatos que o app guarda e toca. */
export const AUDIO_MIMES = ['audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/flac', 'audio/wav'] as const
export type AudioMime = (typeof AUDIO_MIMES)[number]

export interface Message {
  id: string
  sessionId: string
  seq: number
  role: 'user' | 'assistant'
  content: string
  thinking: string | null
  depth: Depth | null
  action: QuickAction | null
  model: string | null
  promptTokens: number | null
  outputTokens: number | null
  durationMs: number | null
  interrupted: boolean
  /** Digitada ou falada numa ligação. */
  via: MessageVia
  /** Mensagem enviada como áudio na conversa. */
  audio: MessageAudio | null
  rating: -1 | 0 | 1
  correction: string | null
  createdAt: string
}

export interface DossierItem {
  id: string
  text: string
  source: number | null
  pinned: boolean
  edited: boolean
}

export const PATH_STATUSES = ['em-analise', 'descartado', 'escolhido'] as const
export type PathStatus = (typeof PATH_STATUSES)[number]
export const PATH_STATUS_LABELS: Record<PathStatus, string> = {
  'em-analise': 'em análise',
  descartado: 'descartado',
  escolhido: 'escolhido',
}

export interface PathItem extends DossierItem {
  status: PathStatus
  reason: string
}

export const SINGLE_SECTIONS = ['idea', 'destination'] as const
export type SingleSection = (typeof SINGLE_SECTIONS)[number]
export const LIST_SECTIONS = ['facts', 'assumptions', 'openQuestions', 'paths', 'decisions', 'nextSteps'] as const
export type ListSection = (typeof LIST_SECTIONS)[number]
export type DossierSection = SingleSection | ListSection
export const DOSSIER_SECTIONS: readonly DossierSection[] = [...SINGLE_SECTIONS, ...LIST_SECTIONS]
export const SECTION_LABELS: Record<DossierSection, string> = {
  idea: 'Ideia',
  destination: 'Destino',
  facts: 'Fatos',
  assumptions: 'Premissas',
  openQuestions: 'Perguntas em aberto',
  paths: 'Caminhos',
  decisions: 'Decisões',
  nextSteps: 'Próximos passos',
}

export interface Dossier {
  title: string
  phase: Phase
  idea: DossierItem | null
  destination: DossierItem | null
  facts: DossierItem[]
  assumptions: DossierItem[]
  openQuestions: DossierItem[]
  paths: PathItem[]
  decisions: DossierItem[]
  nextSteps: DossierItem[]
  /** Textos normalizados que a pessoa apagou: o modelo não os traz de volta. */
  removed: string[]
}

export type DossierEdit =
  | { op: 'edit'; section: DossierSection; id: string; text: string }
  | { op: 'add'; section: DossierSection; text: string }
  | { op: 'remove'; section: DossierSection; id: string }
  | { op: 'pin'; section: DossierSection; id: string; pinned: boolean }
  | { op: 'status'; id: string; status: PathStatus; reason: string }

export const PROFILE_KINDS = ['pensamento', 'valores', 'recursos', 'habilidades', 'objetivos', 'preferencias'] as const
export type ProfileKind = (typeof PROFILE_KINDS)[number]
export const PROFILE_KIND_LABELS: Record<ProfileKind, string> = {
  pensamento: 'Como você pensa',
  valores: 'O que você valoriza',
  recursos: 'Recursos',
  habilidades: 'Habilidades',
  objetivos: 'Objetivos',
  preferencias: 'Como prefere trabalhar',
}
export type ProfileStatus = 'proposto' | 'aprovado' | 'descartado'

export interface ProfileItem {
  id: string
  kind: ProfileKind
  text: string
  status: ProfileStatus
  sourceSessionId: string | null
  sourceSeq: number | null
  createdAt: string
  updatedAt: string
}

export interface ConsensusDocument {
  id: string
  sessionId: string
  content: string
  createdAt: string
}

export interface TuneResult {
  model: string
  numCtx: number
  onGpu: 'total' | 'parcial' | 'nenhum'
  sizeGb: number
  vramGb: number
  measuredAt: string
}

export interface Settings {
  model: string | null
  numCtx: number
  userName: string
  /** Como o assistente se chama na tela e nas conversas. */
  assistantName: string
  /** Último teste de velocidade dos modelos neste computador. */
  speed: SpeedReport | null
  voice: VoiceSettings
  setupDone: boolean
  tuned: TuneResult | null
}

export const CONTEXT_SIZES = [4096, 8192, 16384, 32768, 65536, 131072] as const

// Voz

/** Escolhidas entre 27 por medição: clareza, sotaque, melodia e nenhuma frase cortada. */
export const VOICES = ['javert', 'george', 'stuart_bell', 'charles', 'anna', 'caro_davy', 'vera', 'azelma'] as const
export type VoiceName = (typeof VOICES)[number]
export const VOICE_LABELS: Record<VoiceName, string> = {
  javert: 'Javert',
  george: 'George',
  stuart_bell: 'Stuart',
  charles: 'Charles',
  anna: 'Anna',
  caro_davy: 'Caro',
  vera: 'Vera',
  azelma: 'Azelma',
}
export const VOICE_GROUPS: { label: string; voices: VoiceName[] }[] = [
  { label: 'Masculinas', voices: ['javert', 'george', 'stuart_bell', 'charles'] },
  { label: 'Femininas', voices: ['anna', 'caro_davy', 'vera', 'azelma'] },
]
/** O que a instalação da voz baixa, em MB: programas, voz e reconhecimento de fala. */
export const VOICE_DOWNLOAD_MB = 1200
export type CallMode = 'maos-livres' | 'aperte'
export type VoiceState = 'parado' | 'iniciando' | 'pronto' | 'erro'

export interface VoiceSettings {
  voice: VoiceName
  /** Velocidade da fala, de 0,8 a 1,3. */
  speed: number
  mode: CallMode
}

/** Em que pé está a ligação. "escutando" é a pessoa falando agora. */
export type CallState = 'preparando' | 'ouvindo' | 'escutando' | 'transcrevendo' | 'pensando' | 'falando' | 'erro'

/** Do servidor para a tela, na ligação (o áudio da voz vai em mensagens binárias). */
export type CallServerMessage =
  | { type: 'estado'; estado: CallState }
  | { type: 'pronto' }
  | { type: 'parcial'; texto: string }
  | { type: 'chat'; event: ChatEvent }
  /** Uma frase vai começar a chegar, em vários pedaços de áudio, e depois acabou de chegar. */
  | { type: 'fala'; id: number; texto: string }
  | { type: 'fala-fim'; id: number }
  | { type: 'pausar' }
  | { type: 'continuar' }
  | { type: 'calar' }
  | { type: 'aviso'; texto: string }
  | { type: 'erro'; mensagem: string }

/** Da tela para o servidor, na ligação (o microfone vai em mensagens binárias). */
export type CallClientMessage =
  | { type: 'mudo'; on: boolean }
  | { type: 'modo'; modo: CallMode }
  | { type: 'apertar'; baixo: boolean }
  | { type: 'tocando'; id: number }
  | { type: 'tocou'; id: number }
  | { type: 'interromper' }
  | { type: 'fim' }

export interface VoiceStatus {
  state: VoiceState
  /** O que falta instalar: os programas, a voz ou o reconhecimento. */
  missing: string[]
  error: string | null
  /** O instalador do Python (uv) foi encontrado neste computador. */
  canInstall: boolean
  installing: boolean
}

export type VoiceInstallEvent =
  | { type: 'etapa'; texto: string; percent: number | null }
  | { type: 'done'; status: VoiceStatus }
  | { type: 'error'; message: string }
  | { type: 'ping' }

export type GpuVendor = 'nvidia' | 'amd' | 'intel' | 'outra'

export interface GpuInfo {
  name: string
  vramGb: number
  vendor: GpuVendor
  /** Integrada: divide a memória do computador e quase nunca acelera o Ollama. */
  integrated: boolean
}

export interface CpuInfo {
  name: string
  cores: number | null
  threads: number
}

export interface TierInfo {
  id: string
  label: string
  model: string
  alternatives: string[]
  numCtx: number
  dense: boolean
}

export interface HardwareInfo {
  cpu: CpuInfo
  gpus: GpuInfo[]
  ramGb: number
  freeRamGb: number
  /** Espaço livre onde o Ollama guarda os modelos. */
  diskFreeGb: number | null
  tier: TierInfo
}

/** Medida de um modelo neste computador. */
export interface SpeedResult {
  model: string
  ok: boolean
  error: string | null
  sizeGb: number
  /** Parte do modelo que ficou na placa de vídeo, de 0 a 1. */
  gpuShare: number
  loadSeconds: number | null
  /** Do envio até a primeira palavra, com o modelo já carregado. */
  firstWordSeconds: number | null
  wordsPerSecond: number | null
  /** Quantos pedaços de texto (tokens) o modelo lê por segundo. */
  readTokensPerSecond: number | null
  /** Ritmo bom para conversar por texto. */
  goodForText: boolean
  /** Ritmo bom para a ligação, que precisa começar a falar logo. */
  goodForVoice: boolean
}

export interface SpeedReport {
  measuredAt: string
  results: SpeedResult[]
  recommended: string | null
  reason: string
}

export type SpeedEvent =
  | { type: 'start'; model: string; index: number; total: number }
  | { type: 'result'; result: SpeedResult }
  | { type: 'done'; report: SpeedReport }
  | { type: 'error'; message: string }
  | { type: 'ping' }

export interface InstalledModel {
  name: string
  sizeGb: number
  family: string | null
  parameterSize: string | null
  quantization: string | null
}

export interface StatusInfo {
  ollama: { up: boolean; version: string | null }
  settings: Settings
  modelInstalled: boolean
  thinking: boolean
  pendingProfile: number
  /** A voz está instalada e a ligação pode ser usada. */
  voiceInstalled: boolean
}

export interface SessionDetail {
  session: Session
  messages: Message[]
  dossier: Dossier
  document: ConsensusDocument | null
  generating: boolean
  backgroundBusy: boolean
  dossierUpdating: boolean
}

export interface ProfileData {
  userName: string
  items: ProfileItem[]
}

/** Eventos da resposta em stream (NDJSON). */
export type ChatEvent =
  /** "notice" é a reação imediata de quem vai pensar antes de responder; não fica salva. */
  | { type: 'start'; userMessage: Message | null; assistantSeq: number; notice: string | null }
  | { type: 'thinking'; text: string }
  | { type: 'content'; text: string }
  | { type: 'ping' }
  | { type: 'done'; message: Message }
  | { type: 'stopped' }
  | { type: 'error'; message: string }

/** Eventos do encerramento em stream (NDJSON). */
export type ConcludeEvent =
  | { type: 'status'; text: string }
  | { type: 'content'; text: string }
  | { type: 'ping' }
  | { type: 'done'; session: Session; document: ConsensusDocument | null }
  | { type: 'error'; message: string }

/** Progresso do download de um modelo (NDJSON). */
export type PullEvent =
  | { type: 'progress'; status: string; completed: number | null; total: number | null }
  | { type: 'ping' }
  | { type: 'done' }
  | { type: 'error'; message: string }

/** Eventos do servidor para a interface (SSE em /api/events). */
/** O áudio enviado, enquanto é transcrito (NDJSON). */
export type AudioEvent =
  | { type: 'progress'; percent: number }
  | { type: 'done'; audio: { id: string; text: string } }
  | { type: 'error'; message: string }
  | { type: 'ping' }

export type ServerEvent =
  | { type: 'sessions' }
  | { type: 'projects' }
  | { type: 'session'; session: Session }
  | { type: 'generating'; sessionId: string; on: boolean }
  | { type: 'message'; sessionId: string; message: Message }
  | { type: 'message-removed'; sessionId: string; messageId: string }
  | { type: 'dossier'; sessionId: string; dossier: Dossier }
  | { type: 'dossier-status'; sessionId: string; state: 'atualizando' | 'pronto' | 'erro' }
  | { type: 'profile'; pending: number }
  | { type: 'restored' }

export const LIMITS = {
  message: 32_000,
  title: 120,
  dossierItem: 400,
  profileItem: 400,
  userName: 60,
  assistantName: 40,
  projectName: 80,
  projectNotes: 2000,
  /** Um áudio de 15 minutos dá umas 2.200 palavras: ainda cabe na memória do modelo pequeno. */
  audioSeconds: 15 * 60,
  audioBytes: 30 * 1024 * 1024,
} as const

export const DEFAULT_ASSISTANT_NAME = 'JARVIS'

// Exportar e importar conversas: outro JARVIS junta estas conversas às dele, sem
// apagar nada. Diferente da cópia de segurança, que troca tudo.

export const CONVERSATIONS_FORMAT = 'jarvis-conversas'
export const CONVERSATIONS_VERSION = 1

export interface ExportedMessage {
  seq: number
  role: Message['role']
  content: string
  thinking: string | null
  depth: Depth | null
  action: QuickAction | null
  model: string | null
  promptTokens: number | null
  outputTokens: number | null
  durationMs: number | null
  interrupted: boolean
  via: MessageVia
  rating: Message['rating']
  correction: string | null
  createdAt: string
}

export interface ExportedSession {
  id: string
  /** O projeto vai junto, para a conversa chegar no lugar certo do outro lado. */
  project: Pick<Project, 'id' | 'name' | 'notes' | 'share'> | null
  kind: SessionKind
  title: string
  titleLocked: boolean
  status: SessionStatus
  phase: Phase
  /** Até que fala o perfil já leu: a importação não propõe de novo o que já foi proposto. */
  profileSeq: number
  createdAt: string
  updatedAt: string
  messages: ExportedMessage[]
  dossier: Dossier
  dossierThroughSeq: number
  documents: { content: string; createdAt: string }[]
}

export interface ConversationsFile {
  format: typeof CONVERSATIONS_FORMAT
  version: typeof CONVERSATIONS_VERSION
  exportedAt: string
  sessions: ExportedSession[]
}

export interface ImportResult {
  /** Conversas que não existiam aqui. */
  imported: number
  /** Já existiam aqui com outro conteúdo: entraram como cópia, e a daqui ficou como estava. */
  copies: number
  /** Iguais a uma conversa daqui, ou vazias: ficaram de fora. */
  skipped: number
}
