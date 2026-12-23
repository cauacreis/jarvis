# Passagem de bastão — leia primeiro

Este arquivo leva para a próxima máquina o que foi pedido, pesquisado, decidido e construído de 21 a 23/12/2026, num notebook que serve só para testar o JARVIS com modelos pequenos. Quem continuar (você ou o Claude) começa por aqui, depois lê [desenho.md](desenho.md) e [plano-fase-1.md](plano-fase-1.md).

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
- Em 23/12/2026: "pastas de chat/projetos" e mandar áudios na conversa. Na interface, o nome é Projetos: "pastas" fica para a fase 3, quando o JARVIS vai ler pastas do computador.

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

**Voz** (comparada no notebook em 22/12/2026, sem placa de vídeo):

- Ouvir: o Parakeet TDT 0.6B v3 (NVIDIA, CC BY 4.0), em 8 bits, errou 5,0% das palavras e levou de 0,4 a 0,6 s numa fala curta. O Whisper small, que ele substituiu, errou 5,4% e levou cerca de 3 s. A medida usou 12 gravações de brasileiros do conjunto FLEURS. Com as defesas que o serviço ganhou depois, foram 4,2% em 30 gravações.
- Falar: o Pocket TTS 4 (Kyutai, modelo CC BY 4.0) solta o primeiro som em 0,1 a 0,2 s, porque entrega em fluxo. O Kokoro levava 3 s na primeira frase.
- As oito vozes saíram de 27, por medição: clareza (transcrever de volta), sotaque (se o "t" de "tia" chia como no Brasil), melodia e frases cortadas. Ficaram de fora a Jane, que cortava frases, e o Rafael, a voz de português do próprio pacote, em que o "t" quase não chia. Quem fala nas gravações originais é gente de língua inglesa; o português vem do modelo.
- Fim da fala: nem o Smart Turn v3.2 nem a pontuação do reconhecimento ajudaram. Com gente lendo em voz alta, os dois davam a frase por terminada em 86% das pausas no meio dela. O que funciona é o silêncio: esperar 640 ms corta 6% dessas pausas, e 500 ms cortaria 37%.
- Descartados: Supertonic 3, que não entrega em fluxo e teve o projeto arquivado em setembro de 2026, e MOSS-TTS-Nano, cujo código pede PyTorch 2.7 e não entrega o áudio em pedaços.
- Para a placa NVIDIA, ainda não testados aqui: Qwen3-TTS (português entre dez idiomas, mas nenhuma voz pronta de brasileiro) e o pacote pt-BR do Chatterbox (MIT, sem manutenção desde agosto de 2026). O Pocket TTS também tem uma variante maior, `portuguese_24l`: no notebook, sozinha, gastou 0,75 s de processador por segundo de fala, o dobro da atual.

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

Os comandos estão no `README.md` e no `CLAUDE.md`.

Verificado no notebook, com o `qwen3:1.7b`:

- 133 testes passando (`bun test`), além da checagem de tipos e do lint. Cobrem:
  - a segurança: Host, Origin, JSON, CSP, id fora de formato e caminho para fora da pasta;
  - a fusão do dossiê: o que a pessoa fixou, editou ou apagou não volta;
  - a janela de contexto, a tabela de placas e a leitura do `nvidia-smi`;
  - a limpeza do Markdown;
  - o servidor inteiro contra um Ollama falso: stream, parar, refazer, editar, avaliar, dossiê, perfil, encerrar, exportar, busca sem acento, backup e restauração, e o Ollama caindo antes e no meio de uma resposta;
  - o teste da máquina: a leitura das peças no Windows e no `nvidia-smi`, a nota de velocidade e a recomendação;
  - a voz: texto para fala, o protocolo com o serviço de voz, as rotas, a recusa da ligação sem a origem certa e a ligação inteira com uma voz falsa (turno normal, falar por cima, "uhum" que não interrompe, barulho, fala emendada e eco);
  - o ritmo: separar conversa solta de pedido de análise, o aviso de que vai pensar, a reação quando demora, a leitura antecipada e a resposta repetida que é descartada;
  - exportar e importar conversas num segundo JARVIS vazio: falas, avaliações, dossiê e documento iguais, sem duplicar ao importar de novo, cópia quando a conversa mudou nos dois lados e arquivo errado recusado sem gravar nada;
  - os projetos: criar, mover, excluir sem perder conversa, levar na exportação, e o que cada conversa sabe das outras;
  - os áudios: envio, limites, formato recusado, corrigir o texto sem perder o som, áudio sem fala, cópia de segurança, e uma conversa que não disputa o modelo com a resposta de outra.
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
- Ligações de verdade contra o servidor, com o Ollama, o Parakeet e o Pocket TTS reais e falas gravadas:
  - do fim da fala até a voz começar: de 1,9 a 3,2 s neste notebook (com o Whisper e o Kokoro, de 6,5 a 7 s). São 0,7 a 0,9 s para perceber o fim e transcrever, cerca de 1 s até a primeira palavra do modelo e 1 s até o som;
  - quando a pergunta pede análise, o aviso ("deixa eu pensar nisso um instante") sai em 1 a 2 s;
  - falando por cima: um "tá bom" no meio da resposta não a cortou; uma fala de verdade pausou a voz em 0,6 s, e ficou salvo só o trecho que foi ouvido;
  - a voz não engasgou nas duas últimas ligações;
  - uma pergunta com pausa no meio foi emendada: a resposta que já começava parou, e a pergunta inteira valeu.
- Conversa por texto neste notebook, no ritmo de uma pessoa (uns 18 s entre ler e responder), quatro mensagens seguidas: primeira palavra em 0,8 a 1,8 s e resposta pronta em uns 10 s. Antes, a primeira palavra levava de 2 a 15,5 s e a resposta, de 15 a 29 s. O aviso de que vai pensar aparece em menos de 0,1 s.
- A instalação da voz do zero, numa pasta nova com acento e espaço no caminho: 931 MB baixados do Hugging Face, cada arquivo conferido, e o teste final certo, em 164 s.
- O instalador rodou de verdade no notebook em 22/12/2026, com as duas perguntas respondidas pelo usuário: atalho na área de trabalho e JARVIS fixado na barra de tarefas (Windows 11, build 26200). O pedido de fixar só é aceito depois que o atalho do menu Iniciar entra na lista de aplicativos do Windows, uns 3 s depois de criado; por isso o instalador espera. O caminho para Windows mais antigo, com o clique direito, só foi testado simulado.
- A aba de rede mostrou só requisições para 127.0.0.1.
- Sem internet: com a saída para a rede fechada para o servidor e para a voz, funcionaram a conversa por texto, a voz e uma ligação inteira. O servidor, a voz e o Ollama não abriram conexão para fora.
- O Edge 159, numa janela como a do JARVIS e com perfil vazio, não enviou o texto digitado nem com o corretor ligado. O corretor foi desligado na página mesmo assim: segundo a Microsoft, o Edge pode enviar o texto, conforme a configuração.
- `scripts\jarvis.ps1`, `JARVIS.cmd` e `scripts\parar.ps1` foram rodados de verdade, numa porta de teste, a partir desta pasta, que tem acento no caminho.

Não verificado no notebook:

- A qualidade das respostas. O modelo pequeno se repete, elogia e inventa metas ("50 restaurantes, 30%"). É limite do modelo, não do método, mas só o modelo grande confirma isso.
- A escolha do modelo numa placa NVIDIA de verdade e o ajuste que reduz o contexto até o modelo caber na placa. O código e os testes cobrem, mas nunca rodou com uma GPU.
- O `scripts\instalar.ps1`. Rodou inteiro numa cópia limpa da pasta, em 2 minutos, com a voz baixada do zero, mas sem o ajuste do Ollama e sem o atalho, que mudariam o notebook. O winget instalando o Bun, o Ollama e o uv nunca rodou, porque os três já estavam aqui; só foi conferido que ele acha os pacotes.
- O PDF do documento usa a impressão do navegador. O estilo de impressão existe, mas a janela de impressão não foi aberta no teste.
- A ligação com microfone e voz de verdade, numa sala com eco. O cancelamento de eco é o do navegador; se ele falhar, o modo Aperte para falar resolve.
- O áudio na conversa com o microfone e a voz do usuário. O teste usou um microfone simulado e falas gravadas.
- O computador inteiro sem rede, e o Edge com a conta do usuário (o teste usou um perfil vazio).
- Como as vozes soam para uma pessoa. A escolha foi por medição; quem decide é o ouvido do usuário.
- A ligação na máquina nova. A voz roda só no processador, então a placa fica inteira para o modelo, mas isso nunca rodou lá.

Limites conhecidos:

- O título da sessão nasce na primeira extração e depois só muda se você renomear.
- O servidor continua ligado depois que a janela fecha. Para desligar, rode `scripts\parar.ps1`.
- O modelo pequeno às vezes repete a resposta anterior. Quando a nova começa igual, ela é descartada antes de aparecer, e outra é pedida sem a anterior à vista. Pedir "não repita" não serviu: ele lia o pedido em voz alta.
- Na ligação, a resposta falada para em cinco frases ou 70 palavras na conversa solta, e em oito frases ou 110 palavras quando a pergunta pede análise.
- Memória apertada deixa a voz lenta. Com o Docker e o Chrome abertos e 1,1 GB livre, ela engasgou 2 ou 3 vezes por ligação. Em 23/12/2026, na mesma ligação, entender uma fala levou 4,9 s com 0,6 a 1,2 GB livres e 0,2 s com 4 GB livres. Fechar programas pesados resolve.
- Os áudios ficam no banco, com o arquivo original se ele tiver até 10 MB; acima disso, fica a versão reduzida. A exportação leva só o texto; a cópia de segurança leva o som.
- Durante uma ligação, não dá para mandar áudio: o reconhecimento está ocupado.
- Com a troca entre conversas ligada, o modelo pequeno às vezes puxa um assunto do projeto para onde não cabia (1 em 6 perguntas de teste).
- Num computador lento, quem responde logo depois de o dossiê ser atualizado ainda espera (13 s no pior caso medido): o dossiê usa o mesmo modelo, e a conversa inteira precisa ser relida. Por isso ele espera uma pausa de 45 s, ou quatro mensagens juntarem.
- O notebook não pensa antes de responder sozinho: a 13 palavras por segundo, o raciocínio levaria uns 40 s. Ele avisa e responde direto. O modo Profundo continua valendo quando escolhido.
- Durante a ligação, o dossiê e o perfil esperam e são atualizados quando ela termina. Assim o Ollama reaproveita a leitura da conversa e responde mais rápido.
- O reconhecimento em 8 bits devolve palavras sem sentido em processador sem VNNI, como o do notebook, se a opção `session.x64quantprecision` sair do `voz/servico.py`.
- O reconhecimento escolhe o idioma sozinho e errava em falas curtas ("oi" virava "ой"). Por isso cada fala vai atrás de um trechinho gravado em português (`voz/prefixo.wav`), que é descartado depois.
- O banco está na versão 3: a 2 guarda se cada mensagem veio por texto ou por voz; a 3 trouxe os projetos e os áudios. A migração é automática e faz backup antes.

## 5. Na máquina nova: adaptar, não reescrever

1. Instale o driver NVIDIA recente e o Git (`winget install Git.Git`). O resto, o `JARVIS.cmd` instala.
2. Clone o repositório na pasta Documentos: `git clone https://github.com/cauacreis/jarvis.git "JARVIS 2.0"`.
3. Para ter as skills de design, copie a pasta `.gemini\config` do notebook e ligue a unslop: `New-Item -ItemType Junction -Path "$HOME\.claude\skills\unslop" -Target "$HOME\.gemini\config\skills\unslop"`.
4. Para levar só as conversas feitas no notebook, use Exportar conversas em Ajustes no notebook e Importar conversas na máquina nova; elas se juntam às que já houver lá, com os projetos. Para levar também os áudios, o perfil e os ajustes, use a cópia de segurança e a restauração, que troca tudo. A pasta `data/` não vai pelo git.
5. Dê dois cliques no `JARVIS.cmd`. Na primeira vez ele pergunta se vai para a área de trabalho, para a barra de tarefas ou para as duas, e então instala pelo winget o Bun, o Ollama e o uv, liga o flash attention e o cache de contexto em 8 bits no Ollama, instala as dependências, monta a interface e instala a voz. Depois abre o JARVIS.
6. Abra o JARVIS. O primeiro uso lê as peças, propõe o modelo da tabela, baixa e ajusta o contexto até o modelo caber na placa. Depois, rode o teste de velocidade em Ajustes > Trocar de modelo para confirmar a escolha.
7. Valide o que o notebook não consegue validar:
   - a qualidade das respostas em português, comparando o Qwen3.8-27B com o Gemma 4 em cinco cenários reais;
   - os níveis de pensamento do modelo grande (`thinking.values` do `/api/show`);
   - a velocidade e se o modelo denso ficou 100% na placa (`ollama ps`);
   - a qualidade da extração do dossiê e do perfil com o modelo grande.
8. A voz já veio no passo 5 e roda no processador, igual ao notebook. Valide:
   - uma ligação real, com fone e sem fone;
   - o tempo do fim da sua fala até a voz começar (no notebook, de 1,9 a 3,2 s);
   - se a voz engasga enquanto o modelo grande responde;
   - um áudio de um minuto na conversa (no notebook, 9,6 s para virar texto, com memória livre);
   - a espera pela primeira palavra logo depois de o dossiê ser atualizado, numa conversa longa. Se incomodar, a saída é a extração continuar a mesma conversa, para o Ollama reaproveitar a leitura, com o dossiê no fim do prompt e não no começo;
   - o modo Automático: com o modelo respondendo a 17 palavras por segundo ou mais, ele passa a pensar sozinho nas perguntas difíceis do texto; na ligação, a partir de 42. Os limites estão em `server/jarvis/ritmo.ts`.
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

- Fontes (fase 3): quais pastas o usuário quer entregar, e se o Drive dele é o Google Drive para computador. Ele não confirmou ainda a troca do acesso total por pastas só de leitura.
- A placa exata da máquina nova. O instalador detecta, mas vale confirmar com o usuário.
- Português: comparar o Qwen3.8-27B com o Gemma 4 (31B ou 26B-A4B, conforme a placa) em cinco cenários reais antes de fixar o padrão.
- Voz: o usuário achou a anterior (Kokoro) robótica, e o Pocket TTS entrou no lugar, com oito vozes. Falta ele escolher de ouvido. Outra saída é copiar a voz de um brasileiro a partir de uma gravação, com a permissão da pessoa: o Pocket TTS faz isso, mas esses pesos pedem login e aceite de termos no Hugging Face.
