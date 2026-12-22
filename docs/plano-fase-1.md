# Plano da fase 1

O núcleo do JARVIS: conversa com método, dossiê, perfil do seu jeito de pensar, sessões salvas, consolidação, avaliação de respostas e o primeiro uso que escolhe e ajusta o modelo. A voz (fase 2) vem logo depois e já tem lugar reservado nesta estrutura. O porquê de cada escolha está no [desenho](desenho.md).

## Pronto quando

- Na máquina nova, com o modelo real: primeiro uso (detecção, download, ajuste), conversa de apresentação, nova sessão, dez trocas, dossiê preenchido com rastro, um item corrigido, sessão encerrada e exportada, app fechado e reaberto com tudo no lugar.
- Parar uma resposta no meio libera a GPU (conferir em `ollama ps`).
- A aba de rede do navegador não mostra nenhuma requisição para fora de 127.0.0.1.
- `bun test`, a checagem de tipos e o lint passam.

## Estrutura

Este é o plano original. O código final juntou alguns arquivos: `server/main.ts` e `server/app.ts` no lugar de `index.ts` e `routes/`, e `server/jarvis/engine.ts` com apresentação, observações e documento de consenso. O mapa do que existe está no `CLAUDE.md`, em "Code map".

```
JARVIS 2.0/
  CLAUDE.md  README.md  docs/
  package.json            scripts: dev, build, start, test, typecheck, lint
  server/
    index.ts              Bun.serve: API e arquivos de dist/, só em 127.0.0.1
    config.ts             porta, caminhos, limites
    security.ts           Host, Origin, Content-Type, cabeçalhos, CSP
    db/                   schema, migrações, acesso (bun:sqlite)
    llm/ollama.ts         cliente da API nativa: chat em stream, show, ps, tags, pull
    llm/tiers.ts          tabela de placas: modelo, quantização, contexto
    llm/hardware.ts       leitura do nvidia-smi
    jarvis/prompt.ts      montagem do prompt do sistema
    jarvis/window.ts      janela de contexto
    jarvis/dossier.ts     esquema, extração, fusão com as edições do usuário
    jarvis/profile.ts     apresentação e observações
    jarvis/conclude.ts    documento de consenso
    routes/               sessions, messages, dossier, profile, setup, backup, export
  src/                    interface Vue
    main.ts  App.vue  router.ts
    styles/               Tailwind 4 e os tokens da direção
    components/  composables/  views/
    lib/markdown.ts       markdown-it sem HTML, mais DOMPurify
  test/                   bun test: núcleo, segurança, servidor contra um Ollama falso
  scripts/
    instalar.ps1          dependências, variáveis do Ollama, atalho JARVIS
    JARVIS.cmd            sobe o servidor se preciso e abre a janela do app
  data/                   banco e backups (fora do git)
```

## Banco (SQLite)

- `sessions`: id, kind (`ideia` ou `apresentacao`), title, status (`ativa`, `arquivada`, `concluida`), phase, model, created_at, updated_at.
- `messages`: id, session_id, seq (número da fala, base do rastro), role, content, thinking, depth (`rapido` ou `profundo`), model, prompt_tokens, output_tokens, duration_ms, interrupted, rating (-1, 0 ou 1), correction (como deveria ter sido), created_at.
- `dossiers`: session_id, data (JSON validado), through_seq (última fala incorporada), updated_at.
- `profile_items`: id, kind (`pensamento`, `valores`, `recursos`, `habilidades`, `objetivos`, `preferencias`), text, status (`proposto`, `aprovado`, `descartado`), source_session_id, source_seq, created_at, updated_at.
- `documents`: id, session_id, kind (`consenso`), content (Markdown), created_at.
- `settings`: key, value (JSON). Modelo, contexto, tema, resultado do ajuste do motor.
- Busca com FTS5 sobre títulos e mensagens, se o SQLite do Bun trouxer; senão, LIKE.
- Migrações numeradas, aplicadas na subida, com backup automático antes de cada uma.

## API

Tudo em JSON e só em 127.0.0.1. Rota que muda dados exige `Content-Type: application/json` e origem do próprio app.

- `GET /api/status`: Ollama no ar, versão, placa, modelo configurado e carregado, etapa do primeiro uso.
- `POST /api/setup/detect`, `POST /api/setup/pull` (progresso em stream), `POST /api/setup/tune`.
- `GET|POST /api/sessions` (com `?q=` para busca), `GET|PATCH|DELETE /api/sessions/:id`.
- `POST /api/sessions/:id/messages`: grava a fala e devolve a resposta em NDJSON, com eventos `thinking`, `content`, `done` e `error`.
- `POST /api/sessions/:id/regenerate` e `PATCH /api/messages/:id` (editar a última fala, avaliar, corrigir).
- `GET|PATCH /api/sessions/:id/dossier`: ler, corrigir, apagar ou fixar itens.
- `POST /api/sessions/:id/conclude`: gera o documento de consenso em stream e marca a sessão como concluída.
- `GET /api/sessions/:id/export`: Markdown. O PDF sai da impressão do navegador, com folha de estilo própria para impressão.
- `GET|PATCH|DELETE /api/profile` e `POST /api/profile/:id/accept|reject`.
- `GET /api/backup` (cópia consistente com `VACUUM INTO`) e `POST /api/restore`.
- `GET /api/dataset`: JSONL com avaliações e correções, para a fase 5.

## Fluxo de uma mensagem

1. Grava a fala do usuário e cancela qualquer atualização de dossiê pendente na sessão.
2. Monta o prompt, chama `/api/chat` em stream com `think` conforme a profundidade e repassa cada pedaço ao navegador.
3. Se o navegador abortar, aborta a chamada ao Ollama e grava o que já chegou, marcado como interrompido.
4. Ao terminar, grava a resposta com contagens e tempos e dispara a atualização do dossiê em segundo plano.
5. A atualização lê as falas depois de `through_seq`, chama o modelo com `think: false`, `format` igual ao esquema do dossiê e temperatura baixa, valida o JSON, tenta de novo uma vez se vier inválido e funde o resultado. Itens fixados ou editados pelo usuário nunca são sobrescritos.
6. A interface recebe o dossiê novo e anima só os itens que mudaram.

## Prompt do sistema

Montado a cada mensagem, nesta ordem:

1. Quem é o JARVIS e a postura (desenho, seção 3).
2. O método e a etapa atual, com o que fazer nela.
3. O perfil aprovado do usuário.
4. O dossiê atual, com o número das falas de origem.
5. Regras de formato: português do Brasil, no máximo três perguntas, tabela só para comparar, fato separado de estimativa.
6. Se a mensagem veio de uma ação rápida, a instrução dela.

## Janela de contexto

- Orçamento: `num_ctx` menos a reserva da resposta e, no Profundo, do pensamento.
- Tokens estimados pelo número de caracteres e calibrados com o `prompt_eval_count` real da chamada anterior.
- Entram o prompt do sistema e as falas mais recentes que couberem, e a última fala do usuário sempre entra. O que sai da janela está no dossiê.

## Perfil

- No primeiro uso, a sessão de apresentação segue um roteiro próprio e termina com uma lista de itens propostos.
- Ao concluir uma sessão, ou a cada dez falas do usuário, o modelo propõe observações com a fala de origem. Ficam pendentes até o usuário aceitar, corrigir ou descartar.
- Só itens aprovados entram no prompt.

## Primeiro uso e ajuste do motor

- `scripts/instalar.ps1`: confere Bun e Ollama, define `OLLAMA_FLASH_ATTENTION=1` e `OLLAMA_KV_CACHE_TYPE=q8_0` nas variáveis do usuário, reinicia o Ollama, instala as dependências, gera o build e cria o atalho JARVIS (`msedge --app=http://127.0.0.1:PORTA`).
- Na interface: lê a placa, mostra o modelo escolhido e o tamanho do download, baixa com progresso, carrega com o contexto alvo e lê o `/api/ps`. Num modelo denso que não coube 100% na GPU, reduz o contexto e tenta de novo.
- A escolha fica em Ajustes, onde dá para trocar de modelo a qualquer hora.

## Interface

- Telas: Primeiro uso, Sessão, Você (perfil) e Ajustes. Busca de sessões e comandos em Ctrl+K.
- Sessão: sessões à esquerda, conversa ao centro, dossiê à direita (desenho, seção 7).
- Caixa de mensagem: texto que cresce, Rápido ou Profundo, ações rápidas, enviar e parar.
- Em cada resposta: copiar, refazer, avaliar e corrigir.
- Estados vazios com uma frase útil, nunca enfeite.
- Fontes IBM Plex empacotadas pelo Vite; ícones Lucide.
- Atalhos que não brigam com os do navegador.

## Segurança

- `Bun.serve` com `hostname: '127.0.0.1'`.
- Host aceito só como `127.0.0.1:PORTA` ou `localhost:PORTA`. Rota que muda dados exige `Origin` do próprio app e `Content-Type: application/json`, o que força a checagem prévia do navegador.
- Cabeçalhos: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`, mais `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin` e `Permissions-Policy` liberando o microfone só para o próprio app. Se alguma peça exigir estilo inline, usar hash; `unsafe-inline` em script nunca.
- Markdown com markdown-it (`html: false`): imagens viram texto; links só http, https e mailto, com `rel="noopener noreferrer"`; DOMPurify por cima.
- Limites: 64 KB por fala, 512 KB por corpo de requisição, 200 MB na restauração. SQL só com parâmetros.
- A restauração confere o cabeçalho do SQLite e as tabelas antes de trocar o banco, e guarda o anterior.
- Nome de modelo só da tabela de placas ou da lista do `/api/tags`.

## Testes

- Unidade: janela de contexto, fusão do dossiê (fixados e editados preservados), validação do esquema, escolha do modelo a partir de saídas reais do `nvidia-smi`, Host, Origin e Content-Type, e o markdown (script, `javascript:`, imagem externa).
- Servidor contra um Ollama falso (um Bun.serve que devolve NDJSON gravado): fluxo de mensagem, aborto no meio, dossiê inválido, Ollama fora do ar.
- No navegador, com o modelo real: o roteiro de "Pronto quando".

## Ordem de construção

1. Esqueleto: package.json, Vite, Vue e Tailwind, servidor com a segurança e os arquivos estáticos, banco com migrações.
2. Cliente do Ollama, detecção da placa, tabela de modelos e primeiro uso.
3. Sessões e conversa em stream, com parar e refazer.
4. Dossiê com rastro e edição.
5. Perfil: apresentação, observações e página Você.
6. Consolidação, exportação, avaliação e correção, backup.
7. Passe da skill unslop na interface inteira, testes e o roteiro completo no navegador.
