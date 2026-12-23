# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

JARVIS 2.0 is a local, private thinking partner for one person, the repository owner. It runs an open-weight LLM through Ollama on the owner's own PC and leads a structured conversation about an idea: it asks until it understands, asks for the desired end state, maps the landscape, opens several paths, attacks the weak points, and keeps going until a decision is reached or the owner ends it. It also learns how the owner thinks. Nothing leaves the machine.

## Status (2026-12-23)

Phase 1 is built and tested on the owner's laptop (Ryzen 7 5825U, integrated graphics, 16 GB RAM, no NVIDIA GPU) with small models: `qwen3:1.7b` for the thinking path, `llama3.2` for a model without thinking. Three later requests were built and tested there too: the assistant's name is the owner's choice, a machine test reads the PC parts and measures each installed model, and the voice call (phase 2) works. Conversations can be grouped into projects, and a message can be an audio, recorded or attached. `docs/contexto.md` §4 says what was verified there and what was not. Next it moves to the new machine (32 GB RAM and an NVIDIA GPU), where it is adapted, not rewritten: `docs/contexto.md` §5 lists the steps. So the app must stay machine-independent: hardware detection and the tier table pick the model; nothing assumes this laptop.

Before doing anything, read in this order:

1. `docs/contexto.md`: the request in the owner's words, the decisions and why, verified facts (models, Ollama API), the new-machine checklist, how to work with the owner.
2. `docs/desenho.md`: the design. Model per GPU tier, the conversation method, the dossier, the thinking profile, the phases, the UI direction, security.
3. `docs/plano-fase-1.md`: the phase 1 build plan, with its definition of done.

## Decisions already made

Reopen one only with new facts.

- Fine-tuning comes later, with the owner's own data (ratings, corrections, arena picks): a LoRA on the new machine, adopted only after it wins a blind test. Do not fine-tune on synthetic data.
- "Balanço de pesos" means runtime tuning: quantization, GPU/RAM split, context size, q8_0 KV cache, flash attention, sampling. The setup measures it.
- The model is chosen by GPU tier (table in `docs/desenho.md` §2); 24 GB means Qwen3.8-27B q4_K_M.
- Stack: Ollama native API; a Bun + TypeScript server; Vue 3 + Vite + Tailwind 4; bun:sqlite. Voice is a local Python service managed with uv (`voz/`): Silero VAD, Parakeet TDT v3 (onnx-asr) and Pocket TTS, CPU only so the GPU stays free for the LLM, spawned by the server and spoken to over stdio, never a port.
- UI direction "Mesa noturna" (graphite neutrals, one amber accent, IBM Plex Sans and Mono, dark first), confirmed by the owner. Apply the unslop skill's passes inside it.
- The thinking profile is part of phase 1.

## Working with the owner

- Reply in Brazilian Portuguese. UI text and docs are in pt-BR; code identifiers and commit messages are in English (Conventional Commits).
- Be a candid counselor: open with the flaw, no flattery, disagree with the reason, the alternative and the biggest risk, separate what was verified from what is inferred, never invent numbers or sources. When the owner says to do it anyway, do it without a lecture.
- Work autonomously: fix errors yourself; stop only for decisions that are the owner's, credentials, and outward-facing actions.
- Do not spend tokens needlessly.
- "It has to work for real": run the tests and walk the flow in the browser before calling something done.
- UI work uses the unslop skill (`docs/contexto.md` §5 says how to install it) and the transparency principle: no backstage jargon in the interface.

## Invariants

- Local only. The server binds 127.0.0.1; Ollama stays on 127.0.0.1; no telemetry, CDNs or remote fonts; never the browser's built-in speech recognition, which sends audio to Google or Microsoft. `index.html` turns `spellcheck` and `writingsuggestions` off for the whole page, because Edge can send typed text to Microsoft; no field turns them back on.
- Every state-changing route checks Host and Origin and requires JSON; the two binary uploads, `/api/restore` and `/api/audios`, require `application/octet-stream` instead. Strict CSP. Model output is rendered as Markdown without HTML and without remote images.
- The owner's data lives in `data/`, which is gitignored. Never commit it.
- No model name hardcoded outside the tier table and the settings.

## Commands

- `bun install`: dependencies.
- `bun run dev`: server with watch on 7700 plus Vite on http://127.0.0.1:5173, which proxies `/api`.
- `bun run build`: the interface into `dist/`. `bun run start`: the server on http://127.0.0.1:7700, serving `dist/`.
- `bun test`: every test, against a fake Ollama (`test/fake-ollama.ts`), so no model is needed. One file: `bun test test/dossier.test.ts`. One test: `bun test -t "<name>"`.
- `bun run typecheck` (vue-tsc for `src/`, tsc for `server/`, `shared/`, `test/`, `scripts/`) and `bun run lint` (oxlint).
- Windows scripts: `JARVIS.cmd` is the one file the owner double-clicks. It runs `scripts\jarvis.ps1`, which first runs `scripts\instalar.ps1` in a visible window whenever `Test-PrecisaInstalar` says so (a program, `node_modules` or `dist` is missing, or the signature of the code and lockfiles differs from the stamp `node_modules\.jarvis-instalacao`), then starts Ollama and the server and opens the window (`-SoServidor` skips the window). The installer first asks where to put JARVIS (desktop, taskbar or both; the answer is kept in `data\instalacao.json`, so updates do not ask again, and `-ManterOllama` is remembered there too), then installs Bun, Ollama and uv through winget, sets the Ollama variables, runs `bun install` and the build and installs the voice with `bun scripts/instalar-voz.ts`. Shared functions live in `scripts\comum.ps1`. `scripts\atalhos.ps1` holds the shortcuts and the taskbar: the shortcut, the Edge app window and the pin request share the AppUserModelID `JARVIS.Local`, and the launcher stamps it on the window, because without it a pinned window would reopen plain Edge. `scripts\parar.ps1` stops the server. The `.ps1` files are UTF-8 with BOM and CRLF, because Windows PowerShell 5.1 misreads accents without the BOM.
- Voice: Ajustes > Voz installs it: `uv sync --frozen` in `voz/`, then the models, pinned by revision and SHA-256 in `server/voz/instalar.ts`, into the gitignored `voz/modelos/`, then `servico.py --preparar` and a `--medir` self-test. `voz/.venv/.jarvis-programas` records which `uv.lock` was installed. `bun test test/voz.test.ts` runs the whole call against a stub voice.
- `bun scripts/gerar-icone.ts` regenerates `public/icone.ico` from the same drawing as `public/icone.svg`.
- For a browser check without touching the owner's data, run the server with `JARVIS_PORT` and `JARVIS_DATA_DIR` pointing elsewhere. For an install test on a copy of the folder, also set `JARVIS_MANTER_OLLAMA=1` and either `JARVIS_SEM_ATALHO=1` (no question, no shortcuts) or `JARVIS_PASTA_ATALHOS=<folder>` (shortcuts go there), so the machine's Ollama variables, desktop and taskbar stay as they are.

## Code map

- `server/main.ts` starts Bun.serve on 127.0.0.1. `server/app.ts` holds the routes, the Host/Origin/JSON guard (`server/security.ts`) and the static files.
- `server/jarvis/engine.ts` is the core. It streams a reply, then updates the dossier and the profile in the background. It also writes the consensus document. It also reads the conversation ahead while the person types, and drops a reply that starts exactly like the previous one. `ritmo.ts` sets the pace: whether a message asks for analysis, whether this PC is fast enough to think first, the notices and the spoken fillers. The reminder it adds to each message depends only on saved fields, so Ollama can reuse the prompt it already read. Prompts live in `server/jarvis/prompts.ts`, the dossier merge in `dossier.ts` and the context window in `window.ts`.
- One model serves every conversation, so on a slow PC the engine gives way to the conversation the person is in (`focus`): background work of the others stops for a reply, for typing or for a call, and resumes later (`makeRoom`, `postpone`).
- What the model read is filtered before it counts as the person's: `keepWhatPersonSaid` drops facts and destinations the person never said, and only items that pass `isFromPerson` reach the other conversations of a project (`projectContext`).
- `server/llm/`: the native Ollama client, the tier table (`tiers.ts`, the only place with model names) and `nvidia-smi` detection.
- `server/db/`: the bun:sqlite schema and `Repo`. `transfer.ts` exports and imports conversations: it checks every field of the file before writing, writes in one transaction, skips identical conversations and adds a copy when the same id has other content. The project travels with each conversation; audios travel only as text. The database is at version 3; a migration backs it up first. `shared/types.ts` holds the types and constants that the server and the interface share.
- Replies stream as NDJSON over POST. Changes that any open page must see (dossier, session, profile, status) go over SSE at `/api/events`.
- `server/voz/`: `servico.ts` runs the Python voice service and `protocolo.ts` frames its stdio. `ligacao.ts` is one call: turns, barge-in, and saving only what was heard. `fala.ts` turns Markdown into speakable sentences and spots echo and backchannels ("uhum"). `instalar.ts` installs the voice. `audio.ts` checks an uploaded audio. The service itself is `voz/servico.py`; for an audio message it starts with `--so-ouvir`, without the voice that speaks, and loads that one only if a call comes.
- `server/llm/hardware.ts` reads the PC parts and `server/llm/speed.ts` is the speed test.
- `src/`: Vue 3. `call.ts` holds the call in the browser, with `public/voz-captura.js` as the mic worklet. `audio.ts` records, opens and uploads an audio: the browser decodes the file and sends it with a 16 kHz version, so the server has no decoder. In the interface the word is "projeto"; "pasta" is reserved for the PC folders of phase 3. `store.ts` holds the state, the streams and the SSE handling. `markdown-core.ts` plus `markdown.ts` are the two layers that sanitize model output.
