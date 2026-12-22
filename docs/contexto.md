# Passagem de bastão — leia primeiro

Este arquivo leva para a próxima máquina o que foi pedido, pesquisado, decidido e construído em 21/12/2026, num notebook que serve só para testar o JARVIS com modelos pequenos. Quem continuar (você ou o Claude) começa por aqui, depois lê [desenho.md](desenho.md) e [plano-fase-1.md](plano-fase-1.md).

## 1. O pedido

Nas palavras do usuário, resumidas sem perder nada:

- Um JARVIS que rode local, com o melhor modelo possível para uma máquina de uns 32 GB de RAM e uma placa de vídeo boa.
- Fazer o fine-tuning, o "balanço de pesos" e tudo mais para ele ficar o melhor possível no tamanho que couber.
- Função: conversar, ajudar a pensar ideias, encontrar nichos, mostrar todo o cenário, arquitetar bem, mostrar soluções, caminhos e outros caminhos; tirar o máximo de detalhes possível do usuário; pedir que ele apresente o cenário final que deseja alcançar com a ideia; discutir até chegar a um consenso ou a uma ideia final, ou até o usuário encerrar.
- Uma interface muito boa, sem slop de IA.
- Tem que funcionar bem e de verdade, com segurança e qualidade.
- Depois acrescentou: pensar também em funcionalidades de interface, conversa por voz, guardar as conversas "e tudo mais".
- Por fim: "a IA tem que entender meu jeito de pensar".
- Em 21/12/2026, já construindo: entregar ao JARVIS pastas, "ou dar acesso total do pc", repositórios do GitHub para ele baixar e o Drive, para ele olhar, avaliar e entender as ideias; e, quando algo for grande demais, resumir e ficar com o mais importante. Proposta (desenho, fase 3): pastas escolhidas só para leitura, repositórios pelo git do computador, Drive pela pasta sincronizada, busca e resumo por partes com o rastro até o original. Acesso total ao PC foi desaconselhado pelo risco de injeção de prompt.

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
- Decidido em 21/12/2026: a fase 1 é construída primeiro no notebook e testada com modelos pequenos (`qwen3:1.7b`, que pensa, e `llama3.2`, que não pensa). Depois vai para a máquina nova, onde é adaptada, não reescrita.
- No notebook, a skill unslop ficou ligada em `~/.claude/skills/unslop` (atalho para `~/.gemini/config/skills/unslop`).

**A fase 1 está construída (21/12/2026).** No mesmo dia vieram três pedidos a mais, também construídos e testados no notebook:

- **O nome do assistente.** Escolhido no primeiro uso e em Ajustes; o padrão é JARVIS. Aparece na interface e no prompt.
- **O teste da máquina.** O JARVIS lê as peças (processador, placas de vídeo de qualquer marca, memória e espaço livre) e mede cada modelo instalado: tempo até a primeira palavra e palavras por segundo. Recomenda o mais forte que passa. Para texto, o mínimo é 4 palavras por segundo e a primeira palavra em até 12 s; para a ligação, 5 palavras por segundo e até 4 s. Só a memória de placa NVIDIA conta para a tabela de placas.
- **A ligação (a fase 2, antecipada).** Botão Ligar em cada sessão: conversa por voz, tudo local, e cada fala fica salva na sessão com a marca de microfone. Como funciona está em `docs/desenho.md` §6.

Os comandos estão no `README.md` e no `CLAUDE.md`.

Verificado no notebook, com o `qwen3:1.7b`:

- 108 testes passando (`bun test`), além da checagem de tipos e do lint. Cobrem:
  - a segurança: Host, Origin, JSON, CSP, id fora de formato e caminho para fora da pasta;
  - a fusão do dossiê: o que a pessoa fixou, editou ou apagou não volta;
  - a janela de contexto, a tabela de placas e a leitura do `nvidia-smi`;
  - a limpeza do Markdown;
  - o servidor inteiro contra um Ollama falso: stream, parar, refazer, editar, avaliar, dossiê, perfil, encerrar, exportar, busca sem acento, backup e restauração, e o Ollama caindo antes e no meio de uma resposta;
  - o teste da máquina: a leitura das peças no Windows e no `nvidia-smi`, a nota de velocidade e a recomendação;
  - a voz: texto para fala, o protocolo com o serviço de voz, as rotas, a recusa da ligação sem a origem certa e a ligação inteira com uma voz falsa (turno normal, falar por cima, barulho, fala emendada e eco);
  - exportar e importar conversas num segundo JARVIS vazio: falas, avaliações, dossiê e documento iguais, sem duplicar ao importar de novo, cópia quando a conversa mudou nos dois lados e arquivo errado recusado sem gravar nada.
- Percorrido no navegador:
  - primeiro uso;
  - conversa em stream;
  - modo profundo com o raciocínio aparecendo;
  - parar com Esc, que libera o Ollama na hora;
  - dossiê preenchido ao vivo, com o rastro acendendo e levando à fala;
  - correção do destino, que se manteve depois da extração seguinte;
  - encerramento com o documento sendo escrito;
  - reabrir;
  - revisão do perfil (aprovar, corrigir, descartar);
  - Ajustes e tema claro;
  - busca (Ctrl K);
  - telas estreitas (celular e meia tela);
  - o teste de velocidade em Ajustes, que recomendou o `qwen3:1.7b` também para a ligação;
  - Ajustes > Voz, com a amostra de cada voz;
  - o aviso quando o navegador não libera o microfone;
  - uma ligação inteira com um microfone simulado, porque o navegador embutido do Claude Code bloqueia o microfone de verdade.
- Ligações de verdade contra o servidor, com o Ollama, o Whisper e o Kokoro reais e uma fala gravada:
  - a transcrição voltou exata;
  - do fim da fala até a voz começar: de 6,5 a 7 s neste notebook. São 3 s para perceber o fim e transcrever, 1 s até a primeira palavra do modelo e 3 s para sintetizar a primeira frase;
  - falar por cima pausou a voz na hora, a síntese esperou e ficou salvo só o trecho que foi ouvido.
- O instalador rodou de verdade no notebook em 22/12/2026, com as duas perguntas respondidas pelo usuário: atalho na área de trabalho e JARVIS fixado na barra de tarefas (Windows 11, build 26200). O pedido de fixar só é aceito depois que o atalho do menu Iniciar entra na lista de aplicativos do Windows, uns 3 s depois de criado; por isso o instalador espera. O caminho para Windows mais antigo, com o clique direito, só foi testado simulado.
- A aba de rede mostrou só requisições para 127.0.0.1.
- `scripts\jarvis.ps1`, `JARVIS.cmd` e `scripts\parar.ps1` foram rodados de verdade, numa porta de teste, a partir desta pasta, que tem acento no caminho.

Não verificado no notebook:

- A qualidade das respostas. O modelo pequeno se repete, elogia e inventa metas ("50 restaurantes, 30%"). É limite do modelo, não do método, mas só o modelo grande confirma isso.
- A escolha do modelo numa placa NVIDIA de verdade e o ajuste que reduz o contexto até o modelo caber na placa. O código e os testes cobrem, mas nunca rodou com uma GPU.
- O `scripts\instalar.ps1`. Rodou inteiro numa cópia limpa da pasta, em 2 minutos, com a voz baixada do zero, mas sem o ajuste do Ollama e sem o atalho, que mudariam o notebook. O winget instalando o Bun, o Ollama e o uv nunca rodou, porque os três já estavam aqui; só foi conferido que ele acha os pacotes.
- O PDF do documento usa a impressão do navegador. O estilo de impressão existe, mas a janela de impressão não foi aberta no teste.
- A ligação com microfone e voz de verdade, numa sala com eco. O cancelamento de eco é o do navegador; se ele falhar, o modo Aperte para falar resolve.
- A voz numa placa NVIDIA. A instalação põe os pacotes da GPU e baixa também o Whisper turbo, mas isso nunca rodou.

Limites conhecidos:

- O título da sessão nasce na primeira extração e depois só muda se você renomear.
- O servidor continua ligado depois que a janela fecha. Para desligar, rode `scripts\parar.ps1`.
- O modelo pequeno às vezes repete a resposta anterior inteira ou fala em voz alta instruções do prompt. É limite do modelo.
- Na ligação, a resposta falada para em cinco frases ou 75 palavras, mesmo que o modelo queira seguir.
- Durante a ligação, o dossiê e o perfil esperam e são atualizados quando ela termina. Assim o Ollama reaproveita a leitura da conversa e responde mais rápido.
- O `espeak-ng`, que a voz usa para pronunciar, não abre caminhos com acento no Windows. O serviço copia os dados dele para `C:\ProgramData\JARVIS\espeak-ng-data`.
- O banco está na versão 2: cada mensagem guarda se veio por texto ou por voz. A migração é automática e faz backup antes.

## 5. Na máquina nova: adaptar, não reescrever

1. Instale o driver NVIDIA recente e o Git (`winget install Git.Git`). O resto, o `JARVIS.cmd` instala.
2. Clone o repositório na pasta Documentos: `git clone https://github.com/cauacreis/jarvis.git "JARVIS 2.0"`.
3. Para ter as skills de design, copie a pasta `.gemini\config` do notebook e ligue a unslop: `New-Item -ItemType Junction -Path "$HOME\.claude\skills\unslop" -Target "$HOME\.gemini\config\skills\unslop"`.
4. Para levar só as conversas feitas no notebook, use Exportar conversas em Ajustes no notebook e Importar conversas na máquina nova; elas se juntam às que já houver lá. Para levar também o perfil e os ajustes, use a cópia de segurança e a restauração, que troca tudo. A pasta `data/` não vai pelo git.
5. Dê dois cliques no `JARVIS.cmd`. Na primeira vez ele pergunta se vai para a área de trabalho, para a barra de tarefas ou para as duas, e então instala pelo winget o Bun, o Ollama e o uv, liga o flash attention e o cache de contexto em 8 bits no Ollama, instala as dependências, monta a interface e instala a voz (com a placa NVIDIA, os pacotes da GPU e o Whisper turbo). Depois abre o JARVIS.
6. Abra o JARVIS. O primeiro uso lê as peças, propõe o modelo da tabela, baixa e ajusta o contexto até o modelo caber na placa. Depois, rode o teste de velocidade em Ajustes > Trocar de modelo para confirmar a escolha.
7. Valide o que o notebook não consegue validar:
   - a qualidade das respostas em português, comparando o Qwen3.8-27B com o Gemma 4 em cinco cenários reais;
   - os níveis de pensamento do modelo grande (`thinking.values` do `/api/show`);
   - a velocidade e se o modelo denso ficou 100% na placa (`ollama ps`);
   - a qualidade da extração do dossiê e do perfil com o modelo grande.
8. A voz já veio no passo 5. Com placa NVIDIA, a instalação põe os pacotes da GPU (`uv sync --frozen --extra gpu`) e baixa também o Whisper turbo (1,5 GB). O teste da instalação escolhe o reconhecimento mais preciso que transcreve em até 2 s. Valide:
   - uma ligação real, com fone e sem fone;
   - o tempo do fim da sua fala até a voz começar (no notebook, de 6,5 a 7 s);
   - a síntese da voz: o Kokoro continua no processador. Se a primeira frase demorar, teste o `onnxruntime-gpu` no lugar do `onnxruntime`, que não convivem no mesmo ambiente.
9. Depois vem a fase 3 (fontes).

## 6. Como trabalhar com o usuário

- Sempre em português do Brasil.
- Postura de conselheiro sincero: começar pelo furo, sem elogio de abertura; ao discordar, dar motivo, alternativa e maior risco; não ficar em cima do muro; separar o que foi verificado do que é inferência e nunca inventar números ou fontes. Se ele mandar fazer mesmo assim, fazer sem sermão.
- Autonomia: resolver erros sozinho; parar só para decisões que são dele, credenciais e ações externas.
- Interface: seguir a skill unslop com a direção já confirmada (Mesa noturna) e o princípio da transparência, sem jargão de bastidores na tela.
- Não gastar tokens à toa.
- "Tem que funcionar de verdade": rodar os testes e percorrer o fluxo no navegador antes de dizer que está pronto.

## 7. Perguntas em aberto

- Fontes (fase 3): quais pastas o usuário quer entregar, e se o Drive dele é o Google Drive para computador. Ele não confirmou ainda a troca do acesso total por pastas só de leitura.
- A placa exata da máquina nova. O instalador detecta, mas vale confirmar com o usuário.
- Português: comparar o Qwen3.8-27B com o Gemma 4 (31B ou 26B-A4B, conforme a placa) em cinco cenários reais antes de fixar o padrão.
- Voz em pt-BR: o Kokoro está construído, com as vozes Dora, Alex e Santa. Na máquina nova, decidir de ouvido se vale comparar com o Qwen3-TTS.
