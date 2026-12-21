# Passagem de bastão — leia primeiro

Este arquivo leva para a próxima máquina o que foi pedido, pesquisado e decidido na primeira sessão, em 21/12/2026, num notebook que não vai rodar o JARVIS. Quem continuar (você ou o Claude) começa por aqui, depois lê [desenho.md](desenho.md) e [plano-fase-1.md](plano-fase-1.md).

## 1. O pedido

Nas palavras do usuário, resumidas sem perder nada:

- Um JARVIS que rode local, com o melhor modelo possível para uma máquina de uns 32 GB de RAM e uma placa de vídeo boa.
- Fazer o fine-tuning, o "balanço de pesos" e tudo mais para ele ficar o melhor possível no tamanho que couber.
- Função: conversar, ajudar a pensar ideias, encontrar nichos, mostrar todo o cenário, arquitetar bem, mostrar soluções, caminhos e outros caminhos; tirar o máximo de detalhes possível do usuário; pedir que ele apresente o cenário final que deseja alcançar com a ideia; discutir até chegar a um consenso ou a uma ideia final, ou até o usuário encerrar.
- Uma interface muito boa, sem slop de IA.
- Tem que funcionar bem e de verdade, com segurança e qualidade.
- Depois acrescentou: pensar também em funcionalidades de interface, conversa por voz, guardar as conversas "e tudo mais".
- Por fim: "a IA tem que entender meu jeito de pensar".

## 2. Decisões tomadas

| Decisão | Escolha | Por quê |
|---|---|---|
| Ajuste fino | Opção A: depois, com os dados do usuário. O app coleta avaliações, correções e escolhas da arena desde o primeiro dia; o LoRA é treinado na máquina nova e só substitui o modelo se vencer um teste cego | Sem dados do usuário, um fine-tuning ensina estilo genérico e costuma tirar raciocínio; o notebook também não tinha GPU NVIDIA |
| "Balanço de pesos" | Ajuste do motor: quantização, divisão entre placa e RAM, tamanho do contexto, cache KV em 8 bits, flash attention e amostragem, medido pelo instalador | É o que muda qualidade e velocidade num modelo local |
| Modelo | Escolhido pela placa (tabela no desenho, seção 2). Com 24 GB: Qwen3.8-27B q4_K_M | Melhor raciocínio e seguimento de instruções que cabe inteiro na placa |
| Visual | Mesa noturna: grafite neutro, um acento âmbar, IBM Plex Sans e Mono, abre no escuro | Escolha do usuário; direção completa no desenho, seção 7 |
| Jeito de pensar | Perfil na fase 1: conversa de apresentação, observações aprovadas pelo usuário, página Você | Pedido explícito do usuário |
| Voz | Fase 2, logo depois do núcleo. Tudo local, nunca o reconhecimento de voz do navegador | O do Chrome e o do Edge enviam o áudio para fora |
| Pilha | Ollama + Bun/TypeScript + Vue 3/Vite/Tailwind 4 + SQLite do Bun; voz em Python com uv | App local, leve, um processo, política de conteúdo estrita |
| Dados | `data/` dentro da pasta do projeto, fora do git | Privado, fácil de copiar e de fazer backup |

## 3. O que foi verificado em 21/12/2026

**Modelos** (biblioteca do Ollama e cartões oficiais; links no desenho, seção 9):

- Qwen3.8-27B: denso, 256K de contexto, Apache 2.0. Pensamento ligado por padrão, com níveis xhigh, medium e low, e desligável por requisição. No Ollama: `27b-q4_K_M` 18 GB, `27b-q8_0` 30 GB. Também lê imagens.
- Gemma 4: 31B denso (`31b-it-q4_K_M` 20 GB) e 26B-A4B MoE com 3,8B ativos (`26b-a4b-it-qat` 16 GB, `26b-a4b-it-q4_K_M` 18 GB), 256K, Apache 2.0. Pensamento configurável; com ele desligado, o 12B, o 26B e o 31B ainda emitem um bloco de pensamento vazio (o template do Ollama trata isso).
- Qwen4-35B-A3B: lançado em dezembro de 2026, 1M de contexto, 37 GB em q4 no Ollama (carrega 20B de embeddings extras), números só em imagem no cartão.
- Amostragem oficial. Qwen pensando: temperature 1.0, top_p 0.95, top_k 20, min_p 0. Qwen sem pensar: temperature 0.7, top_p 0.8, top_k 20, presence_penalty 1.5. Gemma 4: temperature 1.0, top_p 0.95, top_k 64.
- Nenhum cartão oficial mede português. Precisa testar.

**Ollama** (documentação oficial; o notebook tinha a 0.40.22 e a mais nova era a 0.40.25):

- `POST /api/chat`: `think` aceita true, false ou o nome de um nível; os nomes válidos vêm em `thinking.values` do `POST /api/show`. `format` aceita um JSON Schema. As `options` documentadas são seed, temperature, top_k, top_p, min_p, stop, num_ctx e num_predict; presence_penalty e repeat_penalty não aparecem na documentação, então testar se são aceitas. `keep_alive` fica fora de `options`.
- O stream é NDJSON. O pensamento chega em `message.thinking` antes de `message.content`; a última linha traz `done_reason`, `prompt_eval_count`, `eval_count` e as durações em nanossegundos.
- `GET /api/ps` informa `size_vram` e `context_length` do modelo carregado: é assim que se mede se o modelo coube na placa.
- Variáveis: flash attention é automático quando a placa suporta (`OLLAMA_FLASH_ATTENTION=1` força); `OLLAMA_KV_CACHE_TYPE` vem em f16 (usar q8_0); o contexto padrão depende da VRAM e a documentação se contradiz, então o app sempre manda `num_ctx`; `OLLAMA_NUM_PARALLEL` vem em 1; `OLLAMA_KEEP_ALIVE` em 5 minutos; `OLLAMA_HOST` em 127.0.0.1:11434.
- A documentação não diz como cancelar uma geração local. Testar fechando a conexão HTTP e conferir em `ollama ps` se a GPU para.

**Voz** (fontes secundárias; confirmar nos cartões antes de usar):

- Ouvir: Whisper large-v3-turbo (MIT). Alternativa: Granite Speech 5.0 2B da IBM (Apache 2.0, inclui português).
- Falar: Kokoro-82M (Apache 2.0, vozes de português do Brasil, leve). Qwen3-TTS (Apache 2.0, dez idiomas com português, voz personalizável).

**Ainda não verificado:** o português de cada modelo, as vozes em pt-BR, o cancelamento no Ollama e se "tools" aparece como capacidade no `/api/show`.

## 4. Estado atual

- Repositório: https://github.com/cauacreis/jarvis (privado), branch main.
- Só documentação: este arquivo, o desenho, o plano da fase 1, o CLAUDE.md e o README. Nenhum código ainda.
- No notebook, a skill unslop ficou ligada em `~/.claude/skills/unslop` (atalho para `~/.gemini/config/skills/unslop`).

## 5. Na máquina nova

1. Instale o que falta: driver NVIDIA recente, `winget install Git.Git`, `winget install Oven-sh.Bun`, `winget install Ollama.Ollama` e, para a fase 2, `winget install astral-sh.uv`.
2. Clone o repositório na pasta Documentos: `git clone https://github.com/cauacreis/jarvis.git "JARVIS 2.0"`.
3. Para ter as skills de design, copie a pasta `.gemini\config` do notebook e ligue a unslop: `New-Item -ItemType Junction -Path "$HOME\.claude\skills\unslop" -Target "$HOME\.gemini\config\skills\unslop"`.
4. Abra o Claude Code na pasta do projeto e peça para seguir com a fase 1 a partir deste arquivo.
5. O Claude começa pelo `nvidia-smi`, escolhe o modelo pela tabela, baixa, constrói a fase 1 e testa tudo no navegador antes de dizer que está pronto.

## 6. Como trabalhar com o usuário

- Sempre em português do Brasil.
- Postura de conselheiro sincero: começar pelo furo, sem elogio de abertura; ao discordar, dar motivo, alternativa e maior risco; não ficar em cima do muro; separar o que foi verificado do que é inferência e nunca inventar números ou fontes. Se ele mandar fazer mesmo assim, fazer sem sermão.
- Autonomia: resolver erros sozinho; parar só para decisões que são dele, credenciais e ações externas.
- Interface: seguir a skill unslop com a direção já confirmada (Mesa noturna) e o princípio da transparência, sem jargão de bastidores na tela.
- Não gastar tokens à toa.
- "Tem que funcionar de verdade": rodar os testes e percorrer o fluxo no navegador antes de dizer que está pronto.

## 7. Perguntas em aberto

- A placa exata da máquina nova. O instalador detecta, mas vale confirmar com o usuário.
- Português: comparar o Qwen3.8-27B com o Gemma 4 (31B ou 26B-A4B, conforme a placa) em cinco cenários reais antes de fixar o padrão.
- Voz em pt-BR: Kokoro ou Qwen3-TTS, decidido de ouvido na máquina nova.
