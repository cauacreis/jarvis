# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

JARVIS 2.0 is a local, private thinking partner for one person, the repository owner. It runs an open-weight LLM through Ollama on the owner's own PC and leads a structured conversation about an idea: it asks until it understands, asks for the desired end state, maps the landscape, opens several paths, attacks the weak points, and keeps going until a decision is reached or the owner ends it. It also learns how the owner thinks. Nothing leaves the machine.

## Status (2026-12-21)

Design only; no code yet. It is built and tested on a new machine (32 GB RAM and an NVIDIA GPU). The laptop where the design was written cannot run it.

Before doing anything, read in this order:

1. `docs/contexto.md`: the request in the owner's words, the decisions and why, verified facts (models, Ollama API), the new-machine checklist, how to work with the owner.
2. `docs/desenho.md`: the design. Model per GPU tier, the conversation method, the dossier, the thinking profile, the phases, the UI direction, security.
3. `docs/plano-fase-1.md`: the phase 1 build plan, with its definition of done.

## Decisions already made

Reopen one only with new facts.

- Fine-tuning comes later, with the owner's own data (ratings, corrections, arena picks): a LoRA on the new machine, adopted only after it wins a blind test. Do not fine-tune on synthetic data.
- "Balanço de pesos" means runtime tuning: quantization, GPU/RAM split, context size, q8_0 KV cache, flash attention, sampling. The setup measures it.
- The model is chosen by GPU tier (table in `docs/desenho.md` §2); 24 GB means Qwen3.8-27B q4_K_M.
- Stack: Ollama native API; a Bun + TypeScript server; Vue 3 + Vite + Tailwind 4; bun:sqlite. Voice (phase 2) is a local Python service managed with uv.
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

- Local only. The server binds 127.0.0.1; Ollama stays on 127.0.0.1; no telemetry, CDNs or remote fonts; never the browser's built-in speech recognition, which sends audio to Google or Microsoft.
- Every state-changing route checks Host and Origin and requires JSON. Strict CSP. Model output is rendered as Markdown without HTML and without remote images.
- The owner's data lives in `data/`, which is gitignored. Never commit it.
- No model name hardcoded outside the tier table and the settings.

## Commands

None yet. Fill this in when the project is scaffolded.
