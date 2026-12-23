# JARVIS 2.0 — desenho

Parceiro de raciocínio que roda no seu computador. Você traz uma ideia; ele pergunta até entender, pede o cenário final que você quer alcançar, mostra o terreno, abre caminhos (inclusive os que você não considerou), ataca os pontos fracos e conversa até vocês fecharem uma decisão, ou até você encerrar. Nada sai da sua máquina.

Escrito em 21/12/2026. Decidido no mesmo dia: ajuste fino depois, com os seus dados; visual Mesa noturna; o JARVIS precisa aprender o seu jeito de pensar, por isso o perfil entrou na fase 1 (seção 5). O contexto para a próxima máquina está em [contexto.md](contexto.md) e o plano de construção em [plano-fase-1.md](plano-fase-1.md).

## 1. Antes de começar: os furos

1. **A máquina onde isto foi escrito não é a de destino.** O notebook da primeira sessão (Ryzen 7 5825U, vídeo integrado, 16 GB de RAM) não roda o JARVIS. A construção e os testes acontecem na máquina nova, de 32 GB com placa NVIDIA. A placa exata decide o modelo (seção 2), e o instalador detecta sozinho.
2. **Ajuste fino agora pioraria o JARVIS.** Sem conversas suas para aprender, um fine-tuning só ensinaria um estilo genérico, e costuma custar raciocínio: o modelo "esquece" parte do que sabia. O que de fato deixa o JARVIS melhor, nesta ordem: o modelo mais forte que cabe na placa, o método de conversa, a memória estruturada (o dossiê e o seu perfil) e o ajuste do motor (quantização, divisão entre placa e RAM, contexto). **Decidido:** o ajuste fino entra na fase 5, treinado com as suas avaliações e correções, e só fica se vencer o modelo original num teste cego.
3. **"Mostrar todo o cenário" esbarra na data de corte.** O modelo sabe o que viu até o treino e pode inventar números de mercado com confiança. Na fase 1 ele é instruído a separar o que sabe do que estima e a nunca inventar dados ou fontes. Pesquisa na web, opcional e com fontes, entra na fase 4.
4. **Voz local precisa de GPU para ser fluida.** Na máquina nova a fala deve começar de 1 a 3 segundos depois que você para de falar; é estimativa, a medir lá.

## 2. O modelo e o ajuste do motor

Verificado em 21/12/2026 na biblioteca do Ollama e nos cartões oficiais da Qwen e do Google. Todos com licença Apache 2.0.

| Placa (com 32 GB de RAM) | Modelo padrão | Por quê | Também testar |
|---|---|---|---|
| 24 GB (RTX 3090, 4090) | **Qwen3.8-27B** q4_K_M, 18 GB | O mais forte que cabe inteiro na placa: denso, GPQA Diamond 89,2, IFBench 79,5 (seguir instruções é o que sustenta o método), 256K de contexto, pensamento regulável | Gemma 4 31B q4_K_M, 20 GB, multilíngue forte (MMMLU 88,4) |
| 32 GB (RTX 5090) | **Qwen3.8-27B** q4_K_M com contexto longo | Sobra placa para conversas enormes; o instalador testa o q8_0 (30 GB) e só fica com ele se couber com 32K de contexto | Gemma 4 31B |
| 16 GB (4060 Ti 16 GB, 4070 Ti Super, 4080, 5070 Ti, 5080) | **Gemma 4 26B-A4B** (MoE), 16 a 18 GB | Só 3,8B parâmetros trabalham por palavra: o pedaço que não cabe na placa vai para a RAM e a velocidade cai pouco | Qwen3.8-27B com parte na RAM: mais esperto, bem mais lento |
| 12 GB (3060, 4070, 5070) | **Gemma 4 26B-A4B** com parte na RAM | Mesma razão | Gemma 4 12B q8_0, 13 GB |

- Nenhum cartão oficial mede português. A escolha padrão vem dos números acima; a palavra final é sua, comparando respostas às cegas no seu uso (arena, fase 4).
- O Qwen4-35B-A3B saiu este mês, mas ocupa 37 GB (q4) e os números dele só aparecem em imagem no cartão. Fica como candidato para a arena, não como padrão.

**O "balanço de pesos" que o instalador faz sozinho:**

- Lê a placa (`nvidia-smi`) e escolhe modelo e quantização pela tabela.
- Liga o flash attention e guarda o cache de contexto em 8 bits (`OLLAMA_KV_CACHE_TYPE=q8_0`): metade da memória, perda desprezível, mais conversa cabendo na placa.
- Carrega o modelo, mede quanto ficou na placa (`/api/ps`) e ajusta o tamanho do contexto até o modelo denso ficar 100% na GPU. No MoE aceita dividir com a RAM.
- Usa os parâmetros de amostragem dos cartões oficiais, um jogo para pensar e outro para responder rápido, e temperatura baixa na extração do dossiê.
- Mede de verdade: o teste de velocidade roda cada modelo instalado e anota o tempo até a primeira palavra e as palavras por segundo. A recomendação é o modelo mais forte que fica rápido o bastante para conversar por texto e, se der, para a ligação. Sem placa NVIDIA, é o teste que decide.

## 3. O método

Cada sessão é uma ideia. O JARVIS conduz por etapas, mas você pode pular, voltar ou encerrar quando quiser.

1. **Ideia**: o que é, para quem, por que agora.
2. **Destino**: o cenário final que você quer alcançar, concreto. Como é o sucesso em 12 meses: números, rotina, escala. Ele pede isso cedo e volta a ele em toda decisão.
3. **Contexto**: o que você tem e o que te limita. Tempo, dinheiro, habilidades, rede, prazo, apetite a risco.
4. **Terreno**: público, alternativas, concorrentes, tendências, nichos mal atendidos e riscos, separando o que sabe do que estima.
5. **Caminhos**: pelo menos três caminhos distintos, um deles fora do óbvio, com custo, tempo, risco, potencial e aderência ao seu destino, e o que precisaria ser verdade para cada um dar certo.
6. **Arquitetura**: o caminho escolhido quebrado em estrutura. Peças, sequência, marcos, os primeiros testes baratos, métricas e critérios de desistência.
7. **Consenso**: a decisão final, os riscos que ficam e as próximas três ações. Vira um documento que você exporta.

Postura, em toda resposta:

- Começa pelo furo. Sem elogio de abertura. Discorda com motivo, alternativa e maior risco.
- Devolve em uma frase o que entendeu antes de avançar.
- Pergunta pouco e bem: no máximo três perguntas por vez, a mais importante primeiro. Quando você responde curto, aprofunda em vez de mudar de assunto.
- Separa fato de estimativa em texto corrido, diz "não sei" e nunca inventa números, nomes ou fontes.
- Mantém a posição se você insistir sem argumento novo; se você mandar seguir assim mesmo, segue.
- Português do Brasil, direto, com tabela só quando compara algo.

Ações rápidas junto da caixa de mensagem: **Aprofundar** (mais perguntas sobre o ponto atual), **Outros caminhos**, **Atacar a ideia** (pré-mortem: deu errado daqui a um ano, por quê?), **Onde estamos** (resumo) e **Encerrar** (consolida e fecha).

## 4. O dossiê

Painel ao lado da conversa com o que o JARVIS já entendeu da ideia, atualizado depois de cada resposta:

- A ideia em uma frase e a etapa atual
- O destino (cenário final)
- Fatos que você disse: recursos, restrições, prazos
- Premissas ainda não validadas
- Perguntas em aberto, o que falta saber
- Caminhos, cada um em análise, descartado (com o motivo) ou escolhido
- Decisões e próximos passos

Cada item leva uma marca com o número da fala de onde saiu; clicar rola a conversa até ela. Você pode corrigir, apagar ou fixar qualquer item, e a correção vale para o JARVIS dali em diante.

O que é seu só entra se veio de você: um fato precisa sair de uma fala sua, e o destino precisa usar palavras suas ou do que você respondeu. Sem isso, um modelo pequeno inventa o cenário final por você.

Por baixo, o dossiê é a memória de trabalho. Depois de cada resposta, uma segunda chamada ao modelo, com saída em JSON validada por esquema, atualiza o dossiê. Quando a conversa passa do que cabe no contexto, as falas antigas saem da janela e o dossiê fica no lugar delas, então sessões longas não perdem o fio.

## 5. O seu jeito de pensar

O JARVIS só ajuda de verdade se souber como você pensa. Isso vira um perfil que ele usa em toda sessão:

- **Conversa de apresentação** no primeiro uso: como você decide, como lida com risco e dinheiro, o que valoriza, onde costuma travar, projetos que deram certo e errado e por quê, e como prefere ser contrariado.
- **Observações aprovadas por você.** Ao fim de cada sessão, ele propõe o que notou sobre o seu jeito de pensar ("você tende a começar pela solução antes do problema", "você decide melhor com números na mesa"). Você aprova, corrige ou descarta; nada entra sem a sua aprovação.
- **Uso em toda sessão.** O perfil aprovado muda as perguntas, o ritmo, o tipo de exemplo e onde ele insiste. O que você já contou (recursos, habilidades, objetivos) ele não pergunta de novo.
- **Página Você** para ver e editar tudo.
- **Gravado no modelo depois.** Suas avaliações e correções de resposta alimentam o ajuste fino da fase 5, que leva esse jeito para dentro do próprio modelo.

## 6. Funcionalidades por fase

**Fase 1: núcleo, construída primeiro**

- Resposta aparecendo em tempo real; parar, refazer e editar a última mensagem
- Profundidade por mensagem: Automático, Rápido ou Profundo (o modelo pensa antes de responder)
- Ritmo de conversa: ninguém fica olhando para o silêncio
  - No Automático, regras simples dizem se a pergunta pede análise, sem gastar o modelo com isso. Se pede, o JARVIS avisa na hora que vai pensar e responde com mais calma; se não, responde curto
  - Pensar antes de responder só entra sozinho onde cabe na conversa: pela velocidade medida, até 30 s no texto e 12 s na ligação. Em computador mais lento, ele avisa e responde direto
  - Leitura antecipada: quando você começa a digitar, o modelo já lê a conversa. Num computador lento, o dossiê espera uma pausa de 45 s, ou quatro mensagens juntarem: ele usa o mesmo modelo e atrasaria a próxima resposta
- Etapas e dossiê ao vivo, editável, com o rastro de cada item
- Perfil do seu jeito de pensar: conversa de apresentação, observações que você aprova, página Você
- Sessões salvas no seu computador: lista, busca, renomear, arquivar e excluir
- Projetos, para juntar as conversas de um mesmo assunto
  - Na lateral, abrem e fecham; as conversas entram arrastadas, pelo menu ou nascendo na página do projeto
  - O texto do projeto vale para todas as conversas dele. O destino e as decisões de uma conversa chegam às outras, só com o que você disse, editou ou fixou. Dá para desligar essa troca por projeto
  - Excluir um projeto devolve as conversas à lista; nada se perde
- Encerrar e consolidar: documento final da decisão, em Markdown e PDF
- Avaliar respostas (boa ou ruim) e escrever como deveria ter sido: é a matéria-prima do ajuste fino
- Primeiro uso guiado: detecta a placa, baixa o modelo com progresso, faz o ajuste do motor e começa pela conversa de apresentação
- Atalhos de teclado, tema claro e escuro, backup e restauração
- Exportar e importar conversas entre um computador e outro: a importação junta, nunca apaga; repetida fica de fora, e a que mudou nos dois lados entra como cópia
- Abre em janela própria pelo atalho JARVIS, sem cara de navegador
- Instala com dois cliques no `JARVIS.cmd`: na primeira vez, e depois de cada atualização do código, instala o que faltar (Bun, Ollama, uv, dependências, interface e voz) numa janela que mostra cada passo, e então abre
- Pergunta na instalação se vai para a área de trabalho, para a barra de tarefas ou para as duas. O ícone da barra é um só: a janela aberta e o atalho têm a mesma identidade
- O nome do assistente é seu: JARVIS por padrão, trocado no primeiro uso ou em Ajustes

**Fase 2: voz, construída no notebook em 21/12/2026**

- Botão Ligar em cada sessão. Você fala, ele transcreve e responde falando. A voz começa na primeira frase, sem esperar a resposta inteira; a primeira frase longa é cortada numa vírgula para começar antes.
- Tudo fica salvo na sessão, com a marca de microfone. O dossiê e o perfil são atualizados quando a ligação termina.
- Ele reage como gente: "deixa eu pensar nisso um instante" quando a pergunta pede análise, "tá, um segundo" se nada saiu em 1,3 s, "ainda estou pensando" se a espera se alonga. As frases variam, ficam prontas de antemão e não são salvas na conversa.
- Mãos livres: percebe sozinho que você terminou, com 0,64 s de silêncio, 0,9 s se a frase não soou terminada ou 1,8 s se ficou em aberto (terminando em vírgula, "e", "mas", "que"). Aperte para falar: fala só enquanto segura o espaço, melhor com barulho em volta.
- Falar por cima interrompe: a voz pausa na hora e a síntese espera. Se era barulho, a voz continua. Se era fala, fica salvo só o trecho que você ouviu, e a sua fala chega ao modelo marcada como interrupção. Se você volta a falar antes de ouvir qualquer coisa da resposta, as duas falas viram uma só. O eco da própria voz é reconhecido e ignorado, e quem só acompanha ("uhum", "tá bom") não interrompe.
- Na ligação, o modelo recebe o pedido de até três frases, ou oito quando a pergunta pede análise, sem Markdown. A resposta falada para em cinco frases ou 70 palavras, ou em oito frases ou 110 palavras.
- Ouvir: o Silero VAD detecta a fala e o Parakeet TDT v3 transcreve, preso ao português, em décimos de segundo. Enquanto você fala, o que já deu para entender aparece na tela.
- Falar: Pocket TTS, com oito vozes e velocidade ajustável. O som sai em fluxo, antes de a frase estar inteira; se um pedaço atrasar, a folga cresce sozinha para a voz não engasgar.
- Áudio na conversa, sem ligação: você grava na caixa de mensagem ou anexa um arquivo de até 15 minutos. Ele vira texto em partes, cortadas nas pausas, e a resposta começa logo depois. O som fica guardado com o texto, para ouvir de novo, e o texto se corrige sem perder o som. O modelo sabe que veio de um áudio e pode ter palavra trocada.
- A voz roda só no processador, também na máquina com placa: a placa fica para o modelo.
- Tudo local: um serviço em Python, gerenciado pelo uv, que o servidor liga como processo filho e com quem conversa pela entrada e saída padrão, sem porta de rede. Os modelos são baixados uma vez, na instalação (Hugging Face, com versão fixa e SHA-256 conferido em cada arquivo); durante a ligação nada sai do computador. Não uso o reconhecimento de voz do Chrome ou do Edge, que envia o áudio para servidores do Google ou da Microsoft.

**Fase 3: suas fontes (pastas, repositórios e Drive)**

- Você escolhe em Ajustes as pastas que o JARVIS pode ler. Ele só lê: nunca escreve, apaga, move nem executa nada, e não sai dessas pastas.
- Repositórios do GitHub: você cola o endereço e o JARVIS baixa com o `git` do próprio computador para uma pasta dele. Repositório privado usa o login que o git do computador já tem; o JARVIS não guarda senha nem token.
- Google Drive: pela pasta que o Google Drive para computador sincroniza. O JARVIS não entra em conta nenhuma.
- O que não cabe na memória do modelo: o JARVIS indexa as pastas (texto, Markdown, PDF, código), busca os trechos que importam para a pergunta e traz só eles para a conversa, citando arquivo e linha. Para "avalie este repositório", resume parte por parte (arquivo, pasta, o todo) e fica com o que importa. A busca usa um modelo de embeddings local no Ollama, escolhido com teste na hora.
- Na conversa você pede "olhe a pasta X" ou "avalie este repositório"; o que vier de arquivo entra no dossiê com o rastro do arquivo e da linha.
- Anexar um arquivo ou imagem direto na conversa (o Qwen3.8 lê imagens).
- Material seu para o perfil: anotações e conversas exportadas de outros assistentes viram propostas na página Você, que você aprova.
- Por que não acesso total ao PC: um texto escondido num arquivo, num README ou numa página pode dar ordens ao modelo. Com acesso total, essa ordem poderia apagar arquivos ou mandar dados para fora. Só leitura, só nas pastas escolhidas, sem rede e sem executar nada, tira esse poder.
- Nunca lidos, mesmo dentro das pastas escolhidas: `.env`, chaves e senhas, a pasta interna `.git`, `node_modules` e similares.
- Risco: resumo perde detalhe, e modelo pequeno resume pior. Por isso cada resumo e cada item guarda o caminho até o original, para você conferir.

**Fase 4: mais fundo**

- Pesquisa na web opcional, com fontes citadas, via SearXNG local no Docker. Desligada por padrão e sinalizada quando roda.
- Ramificar: a partir de qualquer fala, abrir um caminho alternativo sem perder o original.
- Mapa de caminhos: os caminhos do dossiê lado a lado, com critérios.
- Arena: a mesma pergunta para dois modelos, você escolhe às cegas.

**Fase 5: ajuste fino com os seus dados**

- Exporta suas avaliações, correções e escolhas da arena como conjunto de treino (exemplos e preferências).
- Treina um LoRA na máquina nova (Unsloth), converte para GGUF e registra no Ollama.
- Teste cego contra o modelo original em cenários guardados; troca só se vencer.

## 7. Interface

Direção, confirmada (Mesa noturna):

- **Produto.** Um parceiro de raciocínio local que conversa sobre uma ideia até ela virar um plano decidido.
- **Caráter.** Atento, franco, sem pressa.
- **Mundo.** A mesa de quem planeja à noite: fichas pautadas, grafite, a luz âmbar de uma luminária.
- **Momentos.** O dossiê, que vai se preenchendo como um quadro de fichas enquanto vocês conversam, e o documento de consenso no fim, diagramado como um memorando. No modo voz, a onda real da sua voz e da dele, sem orbe brilhando.
- **Assinatura.** O rastro: a marca numerada que liga cada item do dossiê à fala de onde ele saiu.

Regras visuais:

- Superfícies em grafite neutro, claro e escuro, abrindo no escuro. Um único acento âmbar, só na ação principal, na etapa atual e na seleção.
- IBM Plex Sans na interface e IBM Plex Mono nos números e nas marcas do rastro. Fontes embutidas no app, nada baixado da internet.
- Desktop em três colunas: sessões (264 px), conversa (linhas de leitura de até uns 72 caracteres) e dossiê (380 px). Em telas estreitas, as sessões viram menu e o dossiê vira gaveta.
- Ícones Lucide de 16 px, traço 1,5. Nada de emoji, gradiente, brilho, vidro, orbe de "IA" ou "turbinado por IA".
- Movimento só onde explica algo: o texto chegando, um item novo entrando no dossiê. Respeita a opção de reduzir movimento do sistema.
- Textos curtos: "Nova sessão", "Encerrar", "Pensando…". Sem exclamação e sem bastidores técnicos na tela.

## 8. Arquitetura técnica

- **Motor de modelos:** Ollama, na versão mais recente, API nativa em 127.0.0.1:11434.
- **Servidor:** Bun + TypeScript, um processo só: API, banco e arquivos da interface.
- **Interface:** Vue 3 + Vite + Tailwind 4, sem renderização no servidor (é um app local).
- **Banco:** SQLite embutido no Bun, em `data/jarvis.db` dentro da pasta do projeto, fora do git. Guarda também o som dos áudios. Backup é um arquivo.
- **Voz:** `voz/servico.py`, em Python com uv, processo filho do servidor. Os dois conversam pela entrada e saída padrão, em quadros de JSON e de áudio PCM. O navegador manda o microfone pelo WebSocket `/api/ligacao` e recebe a voz por ele.
- **Qualidade:** testes do núcleo (método, janela de contexto, dossiê, segurança) com `bun test`, checagem de tipos e lint. Cada fluxo é testado no navegador antes de ser dado como pronto.

Segurança:

- O servidor escuta só em 127.0.0.1: ninguém da rede alcança suas conversas.
- Confere o cabeçalho Host (bloqueia DNS rebinding) e a origem de toda requisição que muda dados (um site malicioso aberto no seu navegador não consegue mandar comandos ao JARVIS).
- Política de conteúdo estrita: a página só carrega scripts e conexões do próprio app.
- As respostas do modelo viram texto formatado sem HTML e sem imagens externas. Uma imagem externa numa resposta poderia vazar o conteúdo da conversa pela URL.
- Limites de tamanho em toda entrada, nenhuma telemetria, nada enviado para fora. A pesquisa web da fase 4 é opcional e avisa quando roda.
- Áudio: o servidor confere o tamanho, a duração e o formato, numa lista fechada, e nunca decodifica o arquivo. Quem abre é o navegador, dentro da proteção dele.
- Fontes (fase 3): leitura só nas pastas escolhidas, conferindo o caminho real de cada arquivo (atalho que aponta para fora delas é recusado); nada é escrito nem executado; o conteúdo lido entra no prompt marcado como material de consulta, nunca como instrução.
- O Ollama continua só local; o `OLLAMA_HOST` não muda.
- Voz: o serviço não abre porta, o WebSocket da ligação confere a origem, e o Python roda isolado (`-I`) e sem acesso ao Hugging Face durante a ligação.

## 9. Fontes

- Biblioteca do Ollama: [qwen3.8](https://ollama.com/library/qwen3.8), [gemma4](https://ollama.com/library/gemma4), [qwen4](https://ollama.com/library/qwen4)
- Cartões oficiais: [Qwen3.8-27B](https://huggingface.co/Qwen/Qwen3.8-27B), [Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B), [Gemma 4 31B](https://huggingface.co/google/gemma-4-31B-it), [Gemma 4 26B-A4B](https://huggingface.co/google/gemma-4-26B-A4B-it)
- [Documentação da API do Ollama](https://docs.ollama.com/api)
