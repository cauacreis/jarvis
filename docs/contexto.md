# Passagem de bastão — leia primeiro

Este arquivo leva para a próxima máquina o que foi pedido, pesquisado, decidido e construído de 21 a 24/12/2026, num notebook que serve só para testar o JARVIS com modelos pequenos. Quem continuar (você ou o Claude) começa por aqui, depois lê [desenho.md](desenho.md) e [plano-fase-1.md](plano-fase-1.md).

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
- Também em 23/12/2026: "que ele inicia ao ligar sozinho, funcione em background o tempo todo, que dê pra conectar a API de qualquer ia famosa nele, (...) p eu n precisar abrir ele e só chamar ele q ele faz oq eu precisar e mandar, precisamos q ele tenha liberdade pelo desktop e tudo mais". Foi a segunda vez que ele pediu acesso amplo ao computador, e vale a decisão dele. O plano está em [plano-sempre-ligado.md](plano-sempre-ligado.md).
- Em 23/12/2026: "pastas de chat/projetos" e mandar áudios na conversa. Na interface, o nome é Projetos: "pastas" fica para a fase 3, quando o JARVIS vai ler pastas do computador.
- Em 24/12/2026: "Ligar pelo nome", e "Preciso que ele entenda qualquer coisa q eu pedir na camera, qualquer coisa q eu mostrar e tudo mais, ele tem q olhar minha camera". Também autorizou baixar três modelos que enxergam, para comparar.
- No mesmo dia, em resposta à pergunta se o JARVIS devia criar lembretes e alarmes também: "Fazer lembretes".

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
| Acesso ao computador | Livre para abrir, procurar, ler, criar e organizar; apagar, substituir, enviar e rodar comando esperam um sim. Em Ajustes há também "Com cuidado" e "Desligado" | Pedido do usuário. O sim protege do modelo pequeno, que erra, e de ordem escondida em texto lido |
| IA de fora | Opcional, com a chave do usuário. A local é o padrão, e a tela mostra quando a conversa sai do computador | Pedido do usuário. O notebook só roda modelo fraco |
| Atender pelo nome | Vem desligado; o usuário ligou no notebook em 24/12/2026. O nome é procurado pelo som, neste computador, sem transcrever o resto | Microfone aberto o tempo todo é decisão dele |
| Câmera | Sob pedido: abre, tira uma foto e fecha. Se a ideia de olhar for do modelo, ele pergunta antes. Nenhum vídeo vai para o modelo | Privacidade, e o tempo: neste notebook, ler uma foto leva uns 7 s |
| Gestos | Câmera aberta o tempo todo, escolha do usuário em 24/12/2026, entre isso e "só quando ele está comigo". Numa instalação nova, vêm desligados. Quem reconhece são modelos pequenos dentro do programa do relógio, e a imagem não sai da memória dele | O usuário quer chamar acenando e mexer na música de longe, e sabe do custo: a luz da câmera fica acesa, gasta mais bateria e um gesto sem querer pode disparar algo |
| Modelo do notebook | `qwen3.5:2b`, um só para conversar e enxergar | Dois modelos não cabem na memória ao mesmo tempo, e trocar de um para o outro custaria segundos a cada foto |
| Lembretes | Ficam só no JARVIS e avisam neste computador. A data é lida por código, e só a ferramenta diz "Anotado" | O modelo pequeno dizia que tinha marcado sem marcar, e erra conta de calendário |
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

**Voz** (comparada no notebook em 22/12/2026, sem placa de vídeo):

- Ouvir: o Parakeet TDT 0.6B v3 (NVIDIA, CC BY 4.0), em 8 bits, errou 5,0% das palavras e levou de 0,4 a 0,6 s numa fala curta. O Whisper small, que ele substituiu, errou 5,4% e levou cerca de 3 s. A medida usou 12 gravações de brasileiros do conjunto FLEURS. Com as defesas que o serviço ganhou depois, foram 4,2% em 30 gravações.
- Falar: o Pocket TTS 4 (Kyutai, modelo CC BY 4.0) solta o primeiro som em 0,1 a 0,2 s, porque entrega em fluxo. O Kokoro levava 3 s na primeira frase.
- As oito vozes saíram de 27, por medição: clareza (transcrever de volta), sotaque (se o "t" de "tia" chia como no Brasil), melodia e frases cortadas. Ficaram de fora a Jane, que cortava frases, e o Rafael, a voz de português do próprio pacote, em que o "t" quase não chia. Quem fala nas gravações originais é gente de língua inglesa; o português vem do modelo.
- Fim da fala: nem o Smart Turn v3.2 nem a pontuação do reconhecimento ajudaram. Com gente lendo em voz alta, os dois davam a frase por terminada em 86% das pausas no meio dela. O que funciona é o silêncio: esperar 640 ms corta 6% dessas pausas, e 500 ms cortaria 37%.
- Descartados: Supertonic 3, que não entrega em fluxo e teve o projeto arquivado em setembro de 2026, e MOSS-TTS-Nano, cujo código pede PyTorch 2.7 e não entrega o áudio em pedaços.
- Para a placa NVIDIA, ainda não testados aqui: Qwen3-TTS (português entre dez idiomas, mas nenhuma voz pronta de brasileiro) e o pacote pt-BR do Chatterbox (MIT, sem manutenção desde agosto de 2026). O Pocket TTS também tem uma variante maior, `portuguese_24l`: no notebook, sozinha, gastou 0,75 s de processador por segundo de fala, o dobro da atual.

**Olhos** (comparados no notebook em 24/12/2026, com nove fotos de teste em 512 pontos, sem placa de vídeo):

- `qwen3.5:2b` (1,9 GB) acertou 8 de 9, leu a foto em 6,4 a 7,7 s e terminou a resposta em 7,6 a 13,3 s. Ficou. Também conversa melhor que o `qwen3:1.7b`, que elogiava: ele critica, e a primeira palavra das falas seguintes sai em 0,9 s.
- `qwen3.5:4b` (3,3 GB) acertou as mesmas 8, em 14 a 18 s. `qwen3-vl:2b` (1,9 GB) levou 57 s até a primeira palavra. Os dois foram apagados.
- Texto impresso quem lê é o próprio Windows (`Windows.Media.Ocr`), em 0,1 s por foto. Letra de mão ele não lê: aí vai o modelo, que às vezes troca uma letra.
- O cache do `qwen3.5` só volta até o fim de um pedido já lido. Por isso as falas sobre uma foto são sempre escritas do mesmo jeito: se uma mudar, a foto é lida de novo.

**Ainda não verificado:** o português de cada modelo de linguagem grande e se "tools" aparece como capacidade no `/api/show`.

## 4. Estado atual

- Repositório: https://github.com/cauacreis/jarvis (privado), branch main.
- Decidido em 21/12/2026: a fase 1 é construída primeiro no notebook e testada com modelos pequenos (`qwen3:1.7b`, que pensa, e `llama3.2`, que não pensa). Depois vai para a máquina nova, onde é adaptada, não reescrita.
- No notebook, a skill unslop ficou ligada em `~/.claude/skills/unslop` (atalho para `~/.gemini/config/skills/unslop`).

**A fase 1 está construída (21/12/2026).** No mesmo dia vieram três pedidos a mais, também construídos e testados no notebook:

- **O nome do assistente.** Escolhido no primeiro uso e em Ajustes; o padrão é JARVIS. Aparece na interface e no prompt.
- **O teste da máquina.** O JARVIS lê as peças (processador, placas de vídeo de qualquer marca, memória e espaço livre) e mede cada modelo instalado: tempo até a primeira palavra e palavras por segundo. Recomenda o mais forte que passa. Para texto, o mínimo é 4 palavras por segundo e a primeira palavra em até 12 s; para a ligação, 5 palavras por segundo e até 4 s. Só a memória de placa NVIDIA conta para a tabela de placas.
- **A ligação (a fase 2, antecipada).** Botão Ligar em cada sessão: conversa por voz, tudo local, e cada fala fica salva na sessão com a marca de microfone. Como funciona está em `docs/desenho.md` §6.

**Em 23/12/2026 entraram os projetos e os áudios na conversa:**

- **Projetos.** Agrupam conversas na lateral, com página própria. O texto do projeto vai em toda conversa dele. O destino e as decisões das outras conversas também vão, até 1.500 letras, mas só o que a pessoa disse, editou ou fixou: um palpite do assistente numa conversa não vira combinado nas outras. Essa troca se desliga por projeto. Excluir um projeto não apaga as conversas dele.
- **Áudios.** Gravados na caixa de mensagem ou anexados, até 15 minutos. O navegador abre o arquivo e o reduz para 16 kHz; o servidor transcreve em partes de até 18 s, cortadas nas pausas, com o mesmo reconhecimento da ligação. O modelo lê o texto e sabe que veio de um áudio.
- **O destino precisa vir da pessoa.** O modelo pequeno inventava o cenário final ("testar com 10 restaurantes") e dizia que tinha saído da fala 1. Agora o destino só entra no dossiê se pelo menos 20% das palavras dele estiverem no que a pessoa disse, ou na fala do assistente que ela respondeu.

**Também em 23/12/2026, o sempre ligado:** início com o Windows, programa perto do relógio, atalho Ctrl Alt J, atender pelo nome, ações no computador e IAs de fora. O que faz e como se protege está em `docs/desenho.md` §6. No notebook, o início com o Windows e o "Atender pelo nome" estão ligados; o nome, desde 24/12.

**Em 24/12/2026 entrou a câmera:** ele olha o que a pessoa mostra, na caixa de mensagem, na ligação e no chamado. Como funciona está em `docs/desenho.md` §6. No mesmo dia:

- **O dossiê ficou mais difícil de sujar.** O que é só sobre uma foto não entra. "Não informado", pergunta à pessoa e resposta inteira do modelo não viram item. Com modelo pequeno, o destino só conta depois que a pessoa falou de um objetivo.
- **Ele sobe logo que o usuário entra.** O Windows abre a pasta Inicializar por último, e isso levou 5 min 22 s depois do login. Agora uma tarefa do Agendador o chama.
- **O programa do relógio sumiu das 9h04 às 11h12**, e com ele o nome e o Ctrl Alt J. O computador estava ocupado com um teste de modelos, o servidor demorou a responder e o programa achou que ele tinha caído. Ao religar, a instalação rodou de novo no meio do uso, com código pela metade, e o programa novo não compilou. Três correções: resposta lenta não conta como queda, religar nunca instala, e o programa antigo volta quando o novo não compila.

- **O chamado parou de inventar.** Com o `qwen3.5:2b`, ele abria o Google para quase toda pergunta e dizia que tinha feito o que não sabe fazer ("já adicionei a consulta na sua agenda"). Agora as ações só vão ao modelo quando a fala pede algo no computador, o que ele não faz é dito por regra, e a frase que afirma uma ação que não houve é cortada. Pedir para fechar o Photoshop, que não estava aberto, fez o modelo mandar fechar outra janela (num teste, com ações de mentira); isso também foi fechado.

**Também em 24/12/2026 entraram os lembretes, alarmes e timers.** Como funcionam está em `docs/desenho.md` §6. O que apareceu na construção:

- **"Anotado" sem ter marcado.** Fora das frases que a regra conhece, o `qwen3.5:2b` copiava as respostas prontas do histórico ("Anotado para segunda e quinta-feira...") e nada ficava marcado. Dar a ferramenta não resolveu: em 2 de 2 pedidos ele não a usou. Resolveu pedir uma ficha preenchida, sem conversa, e deixar o programa marcar.
- **A voz lê número errado** quando ele vem em algarismo. Tudo o que vai para a voz passa antes por `server/voz/numeros.ts`, que escreve horas, datas e números por extenso.
- **Um lembrete esquecido calava os seguintes**, porque o cartão dele ficava na frente. Agora o mais novo passa à frente.
- **Janela de outro programa por cima.** O bichinho do aplicativo do ChatGPT fica sempre no alto e cobria o cartão. O cartão volta para cima em 0,5 s.

**Também em 24/12/2026 entraram os gestos pela câmera.** Como funcionam está em `docs/desenho.md` §6. O que apareceu na construção:

- **Um modelo só não basta.** Sozinho, o classificador errou o gesto em 17 de 252 fotos, e os pontos da mão, em 6. Exigindo que os dois concordem, sobrou 1. O localizador de palma do MediaPipe foi testado e ficou de fora.
- **O motor de IA do Windows lê os modelos sem instalar nada,** até pelo compilador antigo de C# que já vem nele. Os três modelos vão no repositório (`windows/gestos/`), com a licença.
- **O fim do aceno parecia mão aberta**, e mandava parar. Depois de um aceno, a mão parada só vale 1 s mais tarde.
- **"Que gesto é esse?" ia para o modelo que olha fotos**, que leva 15 s e não conhece gestos. Agora sai por regra, em 2 a 3 s.
- **Um teste mexeu no volume do computador do usuário:** o joinha de mentira passou pelas mãos de teste até o Windows e subiu de 56% para 100%. Foi devolvido, e as mãos de teste agora respondem volume e brilho sem tocar em nada.

Os comandos estão no `README.md` e no `CLAUDE.md`.

Verificado no notebook, com o `qwen3:1.7b` e, desde 24/12/2026, com o `qwen3.5:2b`:

- 567 testes passando (`bun test`), além da checagem de tipos e do lint. Os 4 de `test/ouvir.test.ts` usam o Python da voz e ficam de fora sem ela. Cobrem:
  - a segurança: Host, Origin, JSON, CSP, id fora de formato e caminho para fora da pasta;
  - a fusão do dossiê: o que a pessoa fixou, editou ou apagou não volta;
  - a janela de contexto, a tabela de placas e a leitura do `nvidia-smi`;
  - a limpeza do Markdown;
  - o servidor inteiro contra um Ollama falso: stream, parar, refazer, editar, avaliar, dossiê, perfil, encerrar, exportar, busca sem acento, backup e restauração, e o Ollama caindo antes e no meio de uma resposta;
  - o teste da máquina: a leitura das peças no Windows e no `nvidia-smi`, a nota de velocidade e a recomendação. A pergunta do teste continua a conversa que o aquecimento leu: sem isso, o `qwen3.5:2b`, que só reaproveita a leitura assim, levava 13,2 s em vez de 0,9 s e era reprovado;
  - a voz: texto para fala, o protocolo com o serviço de voz, as rotas, a recusa da ligação sem a origem certa e a ligação inteira com uma voz falsa (turno normal, falar por cima, "uhum" que não interrompe, barulho, fala emendada e eco);
  - o ritmo: separar conversa solta de pedido de análise, o aviso de que vai pensar, a reação quando demora, a leitura antecipada e a resposta repetida que é descartada;
  - exportar e importar conversas num segundo JARVIS vazio: falas, avaliações, dossiê e documento iguais, sem duplicar ao importar de novo, cópia quando a conversa mudou nos dois lados e arquivo errado recusado sem gravar nada;
  - a repetição da fala da pessoa: o que sai com modelo pequeno e com modelo grande, a crítica e a pergunta que ficam, a segunda tentativa quando só vem repetição, e o que o modelo relê;
  - os projetos: criar, mover, excluir sem perder conversa, levar na exportação, e o que cada conversa sabe das outras;
  - os áudios: envio, limites, formato recusado, corrigir o texto sem perder o som, áudio sem fala, cópia de segurança, e uma conversa que não disputa o modelo com a resposta de outra;
  - a câmera: quando uma frase pede para olhar, a foto conferida no servidor, o texto impresso, o remédio, a pergunta sobre a foto e a ideia, a pergunta antes de olhar por conta própria, a tela bloqueada e o que fica fora do dossiê;
  - os lembretes: a leitura de datas e horas ditas em português, os pedidos, as correções, o que se repete, a ordem dos avisos, o que é dito em voz alta, as rotas e a frase que diz que marcou sem ter marcado;
  - os gestos: o que cada um vale em cada situação, o gesto atrasado que não vale, o joinha que não responde a comando, a tela bloqueada, os combinados e as frases sobre gestos;
  - o que foi ouvido: som em que o detector não acha fala ainda vai para o reconhecimento, e a limpeza do texto não apaga números falados.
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
- Projetos, no navegador: criar, conversar dentro, arrastar uma conversa para o projeto e de volta, mover pelo menu, editar, buscar, excluir, tela de celular e tema claro. Com o modelo de verdade, uma decisão tomada numa conversa foi lembrada em outra, e um assunto sem relação não se misturou.
- Áudios, no Edge de verdade com um microfone simulado: gravar, ouvir antes, descartar, enviar, ouvir depois de recarregar a página, anexar OGG, MP3 e M4A, corrigir o texto e receber outra resposta. Arquivo de 40 minutos e áudio sem fala são recusados com aviso, sem deixar conversa vazia para trás.
  - Um minuto de áudio levou 9,6 s para virar texto, e dez segundos, 0,9 s, com memória livre. Com o computador apertado (de 0,6 a 2,6 GB livres), o mesmo minuto levou de 28 a 60 s.
  - Numa fala gravada de 8,5 s, a resposta começou 1,4 s depois do envio: o reconhecimento carrega enquanto a pessoa fala.
  - Em 23/12/2026, o primeiro áudio gravado com o microfone do usuário foi recusado com "Não ouvi nenhuma fala", com som forte por quase 2 s. A gravação não pôde ser analisada, então a causa exata não está provada. Foram achados e corrigidos três motivos para recusar fala de verdade: o detector de fala vetava o áudio sozinho (um "oi" sintético ficou no limite e era recusado); a limpeza do texto apagava números ("12345", de quem conta para testar o microfone, virava vazio); e fala que o reconhecimento devolvia vazia não ganhava segunda chance, nem na ligação.
  - Com vozes sintéticas num quarto simulado, frase inteira voltou vazia em 1 de 126 gravações, e palavra solta em 12 de 126, quase sempre com gente falando ao fundo. Silêncio, chiado, sopro, batidas, teclado, tosse, assobio e música não viraram palavra.
- A repetição da fala, em 23/12/2026. O usuário reclamou que o JARVIS devolvia o que ele dizia. Nas três respostas dele, medidas sem ler o texto, as primeiras 8, 14 e 16 palavras eram cópia. A causa era uma linha da nossa postura ("Antes de avançar, devolva em uma frase o que você entendeu"), que o modelo pequeno cumpria copiando. A linha saiu, cada fala leva uma nota que diz por onde começar, e o filtro corta o que ainda escapa.
  - Com falas inventadas e o `qwen3:1.7b`, 14 de 18 respostas abriam recontando a fala; depois, 4 de 18, quase todas com uma avaliação junto.
  - Nas três respostas do usuário, a versão final do corte tira exatamente as 8, 14 e 16 palavras copiadas e deixa o resto (conferido de novo em 24/12, sem ler o texto).
- Ligações de verdade contra o servidor, com o Ollama, o Parakeet e o Pocket TTS reais e falas gravadas:
  - do fim da fala até a voz começar: de 1,9 a 3,2 s neste notebook (com o Whisper e o Kokoro, de 6,5 a 7 s). São 0,7 a 0,9 s para perceber o fim e transcrever, cerca de 1 s até a primeira palavra do modelo e 1 s até o som;
  - quando a pergunta pede análise, o aviso ("deixa eu pensar nisso um instante") sai em 1 a 2 s;
  - falando por cima: um "tá bom" no meio da resposta não a cortou; uma fala de verdade pausou a voz em 0,6 s, e ficou salvo só o trecho que foi ouvido;
  - a voz não engasgou nas duas últimas ligações;
  - uma pergunta com pausa no meio foi emendada: a resposta que já começava parou, e a pergunta inteira valeu.
- Conversa por texto neste notebook, no ritmo de uma pessoa (uns 18 s entre ler e responder), quatro mensagens seguidas: primeira palavra em 0,8 a 1,8 s e resposta pronta em uns 10 s. Antes, a primeira palavra levava de 2 a 15,5 s e a resposta, de 15 a 29 s. O aviso de que vai pensar aparece em menos de 0,1 s.
- A instalação da voz do zero, numa pasta nova com acento e espaço no caminho: 931 MB baixados do Hugging Face, cada arquivo conferido, e o teste final certo, em 164 s.
- O instalador rodou de verdade no notebook em 22/12/2026, com as duas perguntas respondidas pelo usuário: atalho na área de trabalho e JARVIS fixado na barra de tarefas (Windows 11, build 26200). O pedido de fixar só é aceito depois que o atalho do menu Iniciar entra na lista de aplicativos do Windows, uns 3 s depois de criado; por isso o instalador espera. O caminho para Windows mais antigo, com o clique direito, só foi testado simulado.
- O sempre ligado, em 23/12/2026:
  - **Programa do relógio, de verdade:** põe o servidor no ar em cerca de 10 s, religa o servidor derrubado em 10 s, fecha tudo em "Sair" em 6 s e ocupa uns 110 MB. O atalho Ctrl Alt J apertado por um script abriu o chamado. O atalho de início foi para a pasta Inicializar de verdade.
  - **Ações de verdade:** abrir a Calculadora, digitar, ler a tela e fechar; mandar um arquivo de teste para a Lixeira depois de perguntar; ler bateria, memória e disco.
  - **Microfone de verdade:** o programa recebe som sem falhar, com o ruído normal da sala. O nome dito pelo alto-falante, com volume baixo, não chegou ao microfone, então falta a voz de uma pessoa.
  - **Chamado inteiro com falas gravadas:** "Jarvis, quanto tem de bateria?" foi atendido em 1 s por escrito e em 4 s por voz, com a voz ainda carregando. Com ela carregada, a resposta falada sai em 0,6 s.
  - **O nome, com vozes sintéticas e a sensibilidade normal:** 89 de 96 chamados atendidos e nenhum engano em 280 frases parecidas. Com gente falando ao fundo, 34 de 49; longe e com eco, 24 de 49, com 2 enganos em 23.
  - **Custo de esperar o nome**, no uso de verdade em 24/12: cerca de 1,3 GB de memória (de 1,0 a 1,6 GB, conforme o Windows recolhe) e 0,3% do processador. Cada fala por perto custa uns 2 s de processador.
  - **Nomes de programa mal ouvidos:** "os botifi" abre o Spotify. A comparação pelo som acertaria por acaso em 2% das palavras comuns.
  - **IA de fora:** os oito endereços respondem e recusam chave inventada. A tela inteira (conectar, aviso, conversar, voltar, desconectar) foi percorrida com uma IA de mentira neste computador.
- A câmera, em 24/12/2026, com o `qwen3.5:2b`:
  - **Câmera de verdade:** foto em 1,2 s, em 1280 por 720, com a luz já estável. Nada foi guardado.
  - **"Olha isso aqui e me diz o que é":** primeira palavra em 10 s e resposta em 15 s, contando abrir a câmera. A pergunta seguinte sobre a mesma foto sai em 3 s.
  - **No JARVIS do usuário, com a câmera dele:** o caminho inteiro funcionou. Com o modelo ainda fora da memória, a primeira palavra saiu em 16 s e a resposta em 22 s. A foto e a conversa de teste foram apagadas sem ninguém ver, então o acerto não foi conferido.
  - **Texto impresso:** uma tela de erro inteira lida em 1,3 s, com a linha de código certa.
  - **Foto e ideia na mesma pergunta:** 15,6 s numa ligação.
  - **Acerto:** 33 de 35 perguntas sobre imagens de teste, várias delas desenhos. Sobre remédio, em 15 de 15 ele não disse para que serve.
  - **Com sete fotos realistas:** acertou cachorro, bicicleta infantil com rodinhas, guarda-chuva transparente, árvore no outono, menino com bolhas de sabão e restaurante com a placa "20". Errou a espécie de um pássaro, com um nome inventado. De 8,7 a 13,8 s cada.
  - **"Copia isso"** num bilhete à mão: a lista inteira certa, em 6 s.
- O chamado com o `qwen3.5:2b`, em 24/12/2026: fato e conta certos em 2,3 a 4,2 s ("18% de 350"); uma mensagem de Natal em 8,5 s; o que sai por regra, em até 0,3 s. Pedido fora das regras que precisa das ações pode levar uns 35 s neste notebook.
- Os lembretes, em 24/12/2026, com o programa do relógio de verdade, num JARVIS de teste e com o som baixo:
  - **Lembrete:** o cartão apareceu, tocou e a voz falou logo depois do toque, porque é carregada 20 s antes. Marcado com menos de 20 s de folga, a voz chega atrasada.
  - **Alarme:** com o Windows em 6% ou mudo, tocou em 40% e devolveu como estava ao parar.
  - **Dois avisos seguidos:** o novo passou à frente, o clique dado no instante da troca não valeu, e o primeiro voltou depois. Três atrasados viraram um cartão, e "Ver lembretes" abriu a janela em 1,6 s.
  - **Com o `qwen3.5:2b`:** o que sai por regra leva até 0,1 s. O que precisa do modelo, de 4 a 12 s ("cuida pra eu molhar as plantas toda segunda e quinta às 7 da manhã" foi marcado certo).
  - **No navegador:** a tela Lembretes, com dois pedidos numa frase só, mostrou os dois antes de marcar.
- Os gestos, em 24/12/2026, com o programa do relógio de verdade num JARVIS de teste:
  - **Acerto:** em 252 fotos do HaGRID, 187 certas, 1 errada e as outras sem resposta, 31 delas com a mão pequena demais na imagem. Em 25 fotos de mãos fazendo outra coisa, 1 gesto falso.
  - **Tempo, com fotos no lugar da câmera:** os 12 gestos parados valem de 0,9 a 1,8 s depois de aparecer; o aceno, de 1,5 a 4,8 s. Com o `qwen3.5:2b` respondendo ao mesmo tempo, 12 de 12, de 1,0 a 1,5 s. Com o computador compilando e abrindo outra câmera, 3 de 13 não saíram em 2,6 s.
  - **O caminho inteiro:** sim, não e parar numa pergunta, lembrete dado por feito, música pausada e volume mudado, gesto combinado, e o cartão aberto e fechado só com a mão.
  - **Câmera de verdade:** abre em 1,0 a 1,6 s e custa de 9% a 12% de um núcleo (menos de 1% do computador) e 140 MB. Outro programa pediu a câmera e tirou a foto dele em 2,6 s; o JARVIS saiu da frente e voltou 3,5 s depois. Nenhum gesto falso em 10 minutos, sem saber se havia alguém na frente.
  - **"Que gesto é esse?":** de 2 a 3 s; sem mão nenhuma, 4,5 a 5,3 s. O aceno saiu em 9 de 12; nos outros, ele disse "mão aberta" ou que não viu.
  - **Contar dedos:** 179 de 179 quando o gesto é conhecido; 23 de 40 quando não é, e aí ele diz que não tem certeza.
- **A câmera, no navegador:** abrir a câmera na conversa, no projeto e na ligação, anexar foto, gravar áudio com a câmera aberta e, com um download simulado, baixar em Ajustes o modelo que enxerga. A câmera fecha quando a ligação termina.
- A aba de rede mostrou só requisições para 127.0.0.1.
- Sem internet: com a saída para a rede fechada para o servidor e para a voz, funcionaram a conversa por texto, a voz e uma ligação inteira. O servidor, a voz e o Ollama não abriram conexão para fora.
- O Edge 159, numa janela como a do JARVIS e com perfil vazio, não enviou o texto digitado nem com o corretor ligado. O corretor foi desligado na página mesmo assim: segundo a Microsoft, o Edge pode enviar o texto, conforme a configuração.
- `scripts\jarvis.ps1`, `JARVIS.cmd` e `scripts\parar.ps1` foram rodados de verdade, numa porta de teste, a partir desta pasta, que tem acento no caminho.

Não verificado no notebook:

- A qualidade das respostas. O modelo pequeno se repete, elogia e inventa metas ("50 restaurantes, 30%"). É limite do modelo, não do método, mas só o modelo grande confirma isso.
- A escolha do modelo numa placa NVIDIA de verdade e o ajuste que reduz o contexto até o modelo caber na placa. O código e os testes cobrem, mas nunca rodou com uma GPU.
- O `scripts\instalar.ps1`. Rodou inteiro numa cópia limpa da pasta, em 2 minutos, com a voz baixada do zero, mas sem o ajuste do Ollama e sem o atalho, que mudariam o notebook. O winget instalando o Bun, o Ollama e o uv nunca rodou, porque os três já estavam aqui; só foi conferido que ele acha os pacotes.
- O sempre ligado: uma pergunta falada logo depois do atalho, no programa de verdade. O atalho abriu o chamado, mas a resposta não chegou em 18 s, com 16% de bateria, o Windows economizando energia e 0,9 GB livre; o mesmo caminho respondeu quando foi testado sem o programa. Falta repetir na tomada.
- O sempre ligado: a tarefa do Agendador num login de verdade (chamada à mão, o JARVIS subiu em 11,9 s), o nome dito pela voz do usuário na sala dele, a tela bloqueada fechando o microfone (só testado no servidor), a captura de tela e o desligar do computador.
- Os lembretes: pedir com a voz do usuário, a tela bloqueada, o computador suspenso na hora do aviso e o alarme em volume alto. Que a tampa fechada suspende é o padrão do Windows, não foi testado.
- Os gestos com a mão do usuário, na luz da casa dele. As fotos de teste são de outras pessoas, e a câmera de verdade só foi testada sem ninguém fazendo gesto. Também falta saber quantos gestos falsos aparecem num dia inteiro, quanto gasta de bateria e se a câmera fecha com a tela bloqueada ou apagada de verdade (o aviso do Windows chega; bloquear não foi testado).
- Se ele acerta o que o usuário mostrar com um objeto de verdade na mão, na luz da casa dele.
- Conversar com uma IA de fora usando uma chave de verdade. Só o usuário tem as chaves.
- O PDF do documento usa a impressão do navegador. O estilo de impressão existe, mas a janela de impressão não foi aberta no teste.
- A ligação com microfone e voz de verdade, numa sala com eco. O cancelamento de eco é o do navegador; se ele falhar, o modo Aperte para falar resolve.
- O áudio na conversa com o microfone e a voz do usuário, depois da correção de 23/12/2026. Se for recusado de novo, `data\jarvis-erros.log` ganha uma linha "áudio sem texto" com a duração, os segundos de voz, o volume e a certeza de fala, sem o som e sem nenhuma palavra.
- O computador inteiro sem rede, e o Edge com a conta do usuário (o teste usou um perfil vazio).
- Como as vozes soam para uma pessoa. A escolha foi por medição; quem decide é o ouvido do usuário.
- A ligação na máquina nova. A voz roda só no processador, então a placa fica inteira para o modelo, mas isso nunca rodou lá.

Limites conhecidos:

- O título da sessão nasce na primeira extração e depois só muda se você renomear.
- O servidor continua ligado depois que a janela fecha. Para desligar, rode `scripts\parar.ps1`.
- Modelo pequeno abre a resposta recontando a fala da pessoa, e `server/jarvis/eco.ts` corta essa abertura. Com menos de 5 bilhões de parâmetros, o corte é rígido; acima disso, só saem a cópia e a frase em que nada é novo, para não perder crítica. Paráfrase com ressalva ("Você está tentando criar um curso, mas o mercado já está cheio") passa nos dois. Enquanto a frase pode ser repetição, ela fica retida: neste notebook, a primeira palavra demora cerca de 1,3 s a mais.
- O modelo pequeno diz que coisa é, mas erra o nome exato: espécie de bicho ou planta, modelo de aparelho. Às vezes troca um objeto por outro parecido (o desenho de um martelo virou "uma faca simples"). Em letra de mão, pode errar uma letra.
- Ele erra contas de calendário: em 24/12, disse que faltavam 8 dias para o Natal. Que dia é hoje sai por regra, certo.
- A frase que afirma o que não foi feito é achada pelo verbo ("já adicionei", "reguei"). Uma forma nova pode escapar; a lista está em `server/jarvis/eco.ts`.
- Com o `qwen3.5:2b`, atualizar o dossiê leva de 38 a 60 s neste notebook. É em segundo plano, e para quando a pessoa volta a escrever.
- O modelo pequeno às vezes repete a resposta anterior. Quando a nova começa igual, ela é descartada antes de aparecer, e outra é pedida sem a anterior à vista. Pedir "não repita" não serviu: ele lia o pedido em voz alta.
- Na ligação, a resposta falada para em cinco frases ou 70 palavras na conversa solta, e em oito frases ou 110 palavras quando a pergunta pede análise.
- Memória apertada deixa a voz lenta. Com o Docker e o Chrome abertos e 1,1 GB livre, ela engasgou 2 ou 3 vezes por ligação. Em 23/12/2026, na mesma ligação, entender uma fala levou 4,9 s com 0,6 a 1,2 GB livres e 0,2 s com 4 GB livres. Fechar programas pesados resolve.
- Os áudios ficam no banco, com o arquivo original se ele tiver até 10 MB; acima disso, fica a versão reduzida. A exportação leva só o texto; a cópia de segurança leva o som.
- Durante uma ligação, não dá para mandar áudio: o reconhecimento está ocupado.
- Palavra solta com gente falando ao fundo ainda pode voltar vazia, umas 10 em 100 com vozes sintéticas. A segunda tentativa só afasta o trechinho em português; sem ele, o texto aparece mais vezes, mas em inglês e errado.
- Com a troca entre conversas ligada, o modelo pequeno às vezes puxa um assunto do projeto para onde não cabia (1 em 6 perguntas de teste).
- Num computador lento, quem responde logo depois de o dossiê ser atualizado ainda espera (13 s no pior caso medido): o dossiê usa o mesmo modelo, e a conversa inteira precisa ser relida. Por isso ele espera uma pausa de 45 s, ou quatro mensagens juntarem.
- O notebook não pensa antes de responder sozinho: a 13 palavras por segundo, o raciocínio levaria uns 40 s. Ele avisa e responde direto. O modo Profundo continua valendo quando escolhido.
- Durante a ligação, o dossiê e o perfil esperam e são atualizados quando ela termina. Assim o Ollama reaproveita a leitura da conversa e responde mais rápido.
- O reconhecimento em 8 bits devolve palavras sem sentido em processador sem VNNI, como o do notebook, se a opção `session.x64quantprecision` sair do `voz/servico.py`.
- O reconhecimento escolhe o idioma sozinho e errava em falas curtas ("oi" virava "ой"). Por isso cada fala vai atrás de um trechinho gravado em português (`voz/prefixo.wav`), que é descartado depois.
- Com pouca bateria o Windows economiza energia, e a resposta falada levou de 8 a 13 s em vez de 4 s.
- Na primeira vez que alguém chama pelo atalho depois de o computador ligar, a voz leva uns 12 s para carregar (medido na bateria): a resposta aparece por escrito e é dita quando ela chega. Com "Atender pelo nome" ligado, parte disso já fica pronta, e são uns 4 s.
- Ele não pesquisa na internet por conta própria: abre a pesquisa no navegador. Ler o resultado depende de a página estar na frente.
- O nome de programa é reconhecido por texto e por som. "O seu tifi" foi posto à mão; outros nomes difíceis podem precisar disso em `server/desktop/programas.ts`.
- Lembrete só avisa com o computador ligado, e só neste computador. A exportação de conversas não leva os lembretes; a cópia de segurança leva.
- A ficha do lembrete depende do modelo pequeno: ele às vezes encurta o assunto ("remédio" em vez de "tomar o remédio") e trocou "já resolvi" por "cancela" num teste. Por isso, cancelar algo que se repete pede confirmação quando quem entendeu foi ele.
- Os gestos pedem luz e a mão inteira à vista, de frente. Com pouca luz a câmera entrega menos imagens por segundo, e o aceno é o primeiro a falhar: numa luz fraca, 9 de 15; numa média, 14 de 15.
- Depois de acenar por uns 2 s e deixar a mão aberta parada, 3 de 15 vezes ele entendeu "mão aberta" em vez do aceno.
- Os gestos que servem de sim, não, parar e chamar não mudam de sentido. Combinados são só os sete livres, um pedido em cada.
- O banco está na versão 6: a 2 guarda se cada mensagem veio por texto ou por voz; a 3 trouxe os projetos e os áudios; a 4, os pedidos rápidos e as ações feitas em cada resposta; a 5, as fotos; a 6, os lembretes. A migração é automática e faz backup antes.

## 5. Na máquina nova: adaptar, não reescrever

1. Instale o driver NVIDIA recente e o Git (`winget install Git.Git`). O resto, o `JARVIS.cmd` instala.
2. Clone o repositório na pasta Documentos: `git clone https://github.com/cauacreis/jarvis.git "JARVIS 2.0"`.
3. Para ter as skills de design, copie a pasta `.gemini\config` do notebook e ligue a unslop: `New-Item -ItemType Junction -Path "$HOME\.claude\skills\unslop" -Target "$HOME\.gemini\config\skills\unslop"`.
4. Para levar só as conversas feitas no notebook, use Exportar conversas em Ajustes no notebook e Importar conversas na máquina nova; elas se juntam às que já houver lá, com os projetos. Para levar também os áudios, o perfil e os ajustes, use a cópia de segurança e a restauração, que troca tudo. A pasta `data/` não vai pelo git.
5. Dê dois cliques no `JARVIS.cmd`. Na primeira vez ele pergunta se vai para a área de trabalho, para a barra de tarefas ou para as duas, e se liga junto com o Windows, e então instala pelo winget o Bun, o Ollama e o uv, liga o flash attention e o cache de contexto em 8 bits no Ollama, instala as dependências, monta a interface e instala a voz. Depois abre o JARVIS.
6. Abra o JARVIS. O primeiro uso lê as peças, propõe o modelo da tabela, baixa e ajusta o contexto até o modelo caber na placa. Depois, rode o teste de velocidade em Ajustes > Trocar de modelo para confirmar a escolha.
7. Valide o que o notebook não consegue validar:
   - a qualidade das respostas em português, comparando o Qwen3.8-27B com o Gemma 4 em cinco cenários reais;
   - os níveis de pensamento do modelo grande (`thinking.values` do `/api/show`);
   - a velocidade e se o modelo denso ficou 100% na placa (`ollama ps`);
   - a qualidade da extração do dossiê e do perfil com o modelo grande;
   - a câmera. Um modelo grande que enxerga recebe a foto dentro da conversa, sem o pedido curto que o pequeno precisa. Esse caminho só rodou nos testes, com um modelo de mentira. A regra do remédio vale para todos: não afrouxe sem medir.
8. A voz já veio no passo 5 e roda no processador, igual ao notebook. Valide:
   - uma ligação real, com fone e sem fone;
   - o tempo do fim da sua fala até a voz começar (no notebook, de 1,9 a 3,2 s);
   - se a voz engasga enquanto o modelo grande responde;
   - um áudio de um minuto na conversa (no notebook, 9,6 s para virar texto, com memória livre);
   - a espera pela primeira palavra logo depois de o dossiê ser atualizado, numa conversa longa. Se incomodar, a saída é a extração continuar a mesma conversa, para o Ollama reaproveitar a leitura, com o dossiê no fim do prompt e não no começo;
   - se o modelo grande ainda devolve a sua fala. Com ele vale a regra leve do `server/jarvis/eco.ts`; se for preciso, o limite está em `SMALL_MODEL_BILLIONS`;
   - o modo Automático: com o modelo respondendo a 17 palavras por segundo ou mais, ele passa a pensar sozinho nas perguntas difíceis do texto; na ligação, a partir de 42. Os limites estão em `server/jarvis/ritmo.ts`.
   - os gestos, se a máquina tiver câmera: em Ajustes > Gestos > Experimentar, com a luz de lá. Eles vêm desligados, e a escolha não vai pelo git;
   - o chamado pelo nome, com a voz do usuário, e as ações pedidas de um jeito que a regra não entende: é aí que o modelo grande deve fazer diferença.
   Se nenhuma voz convencer, é aqui que vale testar a variante `portuguese_24l`, o Qwen3-TTS e o Chatterbox pt-BR.
9. Depois vem a fase 3 (fontes).

## 6. Como trabalhar com o usuário

- Sempre em português do Brasil.
- Postura de conselheiro sincero: começar pelo furo, sem elogio de abertura; ao discordar, dar motivo, alternativa e maior risco; não ficar em cima do muro; separar o que foi verificado do que é inferência e nunca inventar números ou fontes. Se ele mandar fazer mesmo assim, fazer sem sermão.
- Autonomia: resolver erros sozinho; parar só para decisões que são dele, credenciais e ações externas.
- Interface: seguir a skill unslop com a direção já confirmada (Mesa noturna) e o princípio da transparência, sem jargão de bastidores na tela.
- Não gastar tokens à toa.
- "Tem que funcionar de verdade": rodar os testes e percorrer o fluxo no navegador antes de dizer que está pronto.

## 7. Perguntas em aberto

- Fontes (fase 3): quais pastas o usuário quer que o JARVIS conheça de cor, e se o Drive dele é o Google Drive para computador.
- A placa exata da máquina nova. O instalador detecta, mas vale confirmar com o usuário.
- Português: comparar o Qwen3.8-27B com o Gemma 4 (31B ou 26B-A4B, conforme a placa) em cinco cenários reais antes de fixar o padrão.
- Voz: o usuário achou a anterior (Kokoro) robótica, e o Pocket TTS entrou no lugar, com oito vozes. Falta ele escolher de ouvido. Outra saída é copiar a voz de um brasileiro a partir de uma gravação, com a permissão da pessoa: o Pocket TTS faz isso, mas esses pesos pedem login e aceite de termos no Hugging Face.
