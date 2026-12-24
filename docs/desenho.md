# JARVIS 2.0 — desenho

Parceiro de raciocínio que roda no seu computador. Você traz uma ideia; ele pergunta até entender, pede o cenário final que você quer alcançar, mostra o terreno, abre caminhos (inclusive os que você não considerou), ataca os pontos fracos e conversa até vocês fecharem uma decisão, ou até você encerrar. Fica ligado perto do relógio, atende sem abrir janela e faz coisas no computador. Nada sai da sua máquina, a não ser que você conecte uma IA de fora e escolha ela para responder.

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
| Sem placa NVIDIA | O melhor da tabela que passa no teste de velocidade. No notebook, **Qwen3.5 2B** q4_K_M, 1,9 GB | Conversa e enxerga com um modelo só, na memória que há | Gemma 4 E4B e E2B |

- Nenhum cartão oficial mede português. A escolha padrão vem dos números acima; a palavra final é sua, comparando respostas às cegas no seu uso (arena, fase 4).
- O Qwen4-35B-A3B saiu este mês, mas ocupa 37 GB (q4) e os números dele só aparecem em imagem no cartão. Fica como candidato para a arena, não como padrão.

**O "balanço de pesos" que o instalador faz sozinho:**

- Lê a placa (`nvidia-smi`) e escolhe modelo e quantização pela tabela.
- Liga o flash attention e guarda o cache de contexto em 8 bits (`OLLAMA_KV_CACHE_TYPE=q8_0`): metade da memória, perda desprezível, mais conversa cabendo na placa.
- Carrega o modelo, mede quanto ficou na placa (`/api/ps`) e ajusta o tamanho do contexto até o modelo denso ficar 100% na GPU. No MoE aceita dividir com a RAM.
- Usa os parâmetros de amostragem dos cartões oficiais, um jogo para pensar e outro para responder rápido, e temperatura baixa na extração do dossiê.
- Se o modelo da conversa não enxerga, o mais leve que enxerga (Qwen3.5 2B) lê as fotos por ele. É um download à parte, oferecido em Ajustes > Câmera.
- Mede de verdade: o teste de velocidade roda cada modelo instalado e anota o tempo até a primeira palavra e as palavras por segundo. A recomendação é o modelo mais forte que fica rápido o bastante para conversar por texto e, se der, para a ligação. Sem placa NVIDIA, é o teste que decide.

## 3. O método

Cada sessão é uma ideia. O JARVIS conduz por etapas, mas você pode pular, voltar ou encerrar quando quiser.

1. **Ideia**: para quem é, que problema resolve, por que agora.
2. **Destino**: o cenário final que você quer alcançar, concreto. Como é o sucesso em 12 meses: números, rotina, escala. Ele pede isso cedo e volta a ele em toda decisão.
3. **Contexto**: o que você tem e o que te limita. Tempo, dinheiro, habilidades, rede, prazo, apetite a risco.
4. **Terreno**: público, alternativas, concorrentes, tendências, nichos mal atendidos e riscos, separando o que sabe do que estima.
5. **Caminhos**: pelo menos três caminhos distintos, um deles fora do óbvio, com custo, tempo, risco, potencial e aderência ao seu destino, e o que precisaria ser verdade para cada um dar certo.
6. **Arquitetura**: o caminho escolhido quebrado em estrutura. Peças, sequência, marcos, os primeiros testes baratos, métricas e critérios de desistência.
7. **Consenso**: a decisão final, os riscos que ficam e as próximas três ações. Vira um documento que você exporta.

Postura, em toda resposta:

- Começa pelo furo. Sem elogio de abertura. Discorda com motivo, alternativa e maior risco.
- Não devolve o que você acabou de dizer: começa pela opinião ou pela pergunta. Se a sua fala tiver mais de uma leitura, pergunta qual é a certa.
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
- Áudio na conversa, sem ligação: você grava na caixa de mensagem ou anexa um arquivo de até 15 minutos. Ele vira texto em partes, cortadas nas pausas, e a resposta começa logo depois. O som fica guardado com o texto, para ouvir de novo, e o texto se corrige sem perder o som. O modelo sabe que veio de um áudio e pode ter palavra trocada. Quando nada se entende, ele diz se faltou som ou se faltou palavra, e o áudio continua na caixa.
- A voz roda só no processador, também na máquina com placa: a placa fica para o modelo.
- Tudo local: um serviço em Python, gerenciado pelo uv, que o servidor liga como processo filho e com quem conversa pela entrada e saída padrão, sem porta de rede. Os modelos são baixados uma vez, na instalação (Hugging Face, com versão fixa e SHA-256 conferido em cada arquivo); durante a ligação nada sai do computador. Não uso o reconhecimento de voz do Chrome ou do Edge, que envia o áudio para servidores do Google ou da Microsoft.

**Sempre ligado, com mãos no computador, câmera e IA de fora** (23 e 24/12/2026, pedidos do dono)

- **Liga junto com o Windows** e fica perto do relógio, sem janela. O programa é `programa/JARVIS.exe`, montado na instalação com o compilador que já vem no Windows. Quem o chama é uma tarefa do Agendador, assim que você entra: o Windows só abre a pasta Inicializar por último, e no notebook isso levou mais de 5 minutos. O atalho nessa pasta continua lá, porque é ele que diz se o início está ligado.
- **Vigia o servidor** e o religa se cair. Resposta lenta é computador ocupado, não queda.
- **Atende em qualquer programa.** Ctrl Alt J abre um cartão no canto da tela: fale ou escreva. Com "Atender pelo nome" ligado, basta dizer "Jarvis, abre o Spotify". O nome é achado pelo som, sem transcrever: o que não é com ele nunca vira texto. Com a tela bloqueada, o microfone fecha.
- **Faz coisas no computador:** abre e fecha programas, sites, pastas e arquivos; abre uma pesquisa no navegador; procura e lê arquivos (texto, PDF, Word, Excel, PowerPoint); lê a janela que está na frente; cria, move e renomeia; digita e clica; mexe no volume, na música e nas janelas; diz bateria, memória e disco; roda comandos.
- **Pedido comum não passa pelo modelo.** "Abre o Spotify" é entendido por regra (`server/desktop/ordens.ts`): sai na hora, e certo mesmo com o modelo pequeno. O que a regra não entende vai para o modelo, que usa as mesmas ações.
- **Pergunta solta é só conversa.** O modelo pequeno só recebe as ações quando a fala pede algo no computador. Com elas sempre à mão, ele abria o Google para quase tudo e demorava mais, porque a lista de ações também é lida. "Quanto tá o dólar?" abre a pesquisa por regra.
- **Não finge que fez.** Agenda, mensagem, casa e compra ele ainda não faz, e uma regra diz isso. Se o modelo pequeno afirma que fez algo sem ter feito, a frase é cortada antes de aparecer.
- **Não fecha o que você não citou.** Se o programa pedido não está aberto, ele diz. Se o modelo pequeno escolhe outra janela por conta própria, pergunta antes.
- **O que não tem volta espera um sim:** apagar, abrir um arquivo que roda programa, apertar um botão que envia, compra ou apaga, desligar, rodar comando. A pergunta mostra o que vai acontecer e vale por voz ou por clique; comando, só por clique. Apagar manda para a Lixeira, e mover nunca substitui o que já existe.
- **Texto lido não dá ordem.** Depois que ele lê um arquivo ou a tela, tudo o que o modelo pedir além de ler, procurar e mexer em volume ou janelas espera o sim. É a resposta ao risco que fazia o acesso total ser desaconselhado: a ordem escondida num README ainda pode enganar o modelo, mas não age sozinha.
- **Nunca lidos nem mexidos:** `.env`, `.ssh`, chaves, cofres de senha, dados dos navegadores e o banco do próprio JARVIS.
- **Olha o que você mostra.** "Olha isso aqui", "o que é isso?", "lê isso pra mim": a câmera abre, espera a luz assentar, tira uma foto e fecha. Vale na caixa de mensagem, na ligação e no chamado. Também dá para colar, arrastar ou anexar uma foto. As perguntas seguintes continuam sobre a mesma foto.
  - "Anota isso" cria um arquivo de texto com o que está escrito, "copia" manda para a área de transferência, e "pesquisa isso" abre a busca com o nome da coisa. É feito por regra: olhando a foto, o modelo pequeno só diria que fez.
  - Texto impresso é lido pelo próprio Windows e respondido na hora, sem o modelo. Letra de mão vai para o modelo.
  - Modelo pequeno se perde com muita instrução e uma foto junto. Por isso a pergunta sobre a foto vai num pedido curto, só dela. Quando a pergunta junta a foto e a ideia ("isso serve pra minha loja?"), são dois passos: ele diz o que vê, e a conversa responde sabendo disso. Um modelo grande que enxerga recebe a foto dentro da conversa.
  - Perguntar o que é uma coisa não é falar da ideia: fica fora do dossiê, do perfil e do documento final.
  - Remédio: ele lê o nome e a dose na embalagem. Para que serve e como tomar, manda conferir na bula ou com um farmacêutico, porque o modelo pequeno inventou isso no teste.
- **IA de fora, se você quiser.** OpenAI, Anthropic, Google, xAI, DeepSeek, Mistral, Groq, OpenRouter ou qualquer endereço no formato da OpenAI. Você cola a chave em Ajustes e escolhe o modelo. A tela avisa antes, e a caixa de mensagem mostra para onde vai enquanto ela estiver em uso.

**Lembretes, alarmes e timers** (24/12/2026, pedido do dono)

- **Pede-se como se fala**, pelo nome, no Ctrl Alt J, numa conversa, na ligação ou na tela Lembretes. Vale mais de um por frase, com repetição ("toda segunda e quinta às 7", "a cada 2 horas") e antecedência ("um dia antes"). Também dá para perguntar, corrigir ("não, às 10"), adiar, cancelar e dar por feito ("já paguei a luz").
- **Quem lê a data é o programa** (`server/lembretes/quando.ts`), nunca o modelo, que erra conta de calendário. Sem dia ou sem hora, ele pergunta. Quando escolhe a hora por conta própria ("antes de dormir"), diz qual escolheu.
- **Só a ferramenta diz "Anotado".** No teste, o modelo pequeno respondeu "Anotado para todos os dias" sem ter marcado nada, e com a ferramenta à mão continuou sem usá-la. Por isso:
  - a regra (`pedido.ts`) conhece muitos jeitos de pedir e responde na hora;
  - o que ela não entende, o modelo pequeno só põe numa ficha: o que fazer, o quê e quando. Quem marca é o programa, com a data lida na frase da pessoa;
  - data que a pessoa não disse vira pergunta, e a frase que diz que marcou sem ter marcado nunca aparece.
- **Na hora:** um cartão no canto da tela, um toque e a voz dizendo o que é. O lembrete toca de novo depois de um minuto e de cinco, e o cartão espera a resposta. O alarme toca por até 10 minutos e é o único que mexe no volume do Windows: sobe para 40% se estiver abaixo disso ou mudo, e devolve quando para. O timer toca por até 2 minutos.
- **O aviso novo passa na frente** do que ficou sem resposta, que continua esperando atrás dele. Só um alarme ou timer ainda tocando segura o lugar. Mais de dois atrasados viram um cartão só.
- **Clique atrasado não vale:** nos primeiros 0,5 s depois que o cartão muda, os botões não respondem.
- **Durante uma conversa** com ele, o cartão aparece calado, e o som vem quando ela acaba.
- **O computador precisa estar ligado.** Com um alarme ou timer nas próximas 12 horas, o programa não deixa o Windows suspender por falta de uso. Tampa fechada ou computador desligado ele não resolve: o aviso aparece na volta.
- Os lembretes ficam só no JARVIS. Agenda e celular, não.

**Gestos pela câmera** (24/12/2026, pedido do dono)

- **A mão responde no lugar da voz.** Joinha é sim, polegar para baixo é não, mão aberta ou dedo nos lábios faz ele parar, acenar ou o telefone com a mão chama. Com música tocando, a mão aberta pausa e continua, e o joinha e o polegar para baixo mexem no volume. Paz e amor, ok, rock, punho fechado, um, três e quatro dedos fazem o que a pessoa combinar.
- **O mesmo gesto muda de sentido com a situação** (`server/desktop/gestos.ts`), nesta ordem: uma pergunta esperando resposta, um alarme tocando, ele falando ou pensando, a pergunta que ele acabou de fazer, um lembrete na tela, a conversa aberta e, por último, nada acontecendo. O servidor manda ao programa a lista do que vale agora e confere de novo quando o gesto chega: um que ficou velho não faz nada.
- **Nada vale sem querer.** Quem coça o rosto passa por vários gestos. Por isso ele só vale com a mão parada, segurado por meio segundo (parar), 0,8 s (o comum), 1 s (os combinados) ou 1,5 s (dizer sim ao que não tem volta), e precisa ser desfeito antes de valer outra vez. Enquanto a pessoa segura, um aviso no canto mostra a mão vista, o que vai acontecer e quanto falta.
- **Dizer sim com o joinha vale o mesmo que falar.** Comando continua só com clique. Com duas perguntas na tela, nenhum gesto responde.
- **Quem reconhece** são três modelos pequenos (5,7 MB), rodados pelo motor de IA que já vem no Windows, dentro do programa do relógio e só no processador. Um acha a mão, outro diz o gesto e o terceiro acha 21 pontos dela. O gesto só conta quando os pontos e o classificador concordam: eles erram em lugares diferentes. O modelo de linguagem não participa, porque levaria uns 15 s por foto.
- **A câmera:** vem desligada para isso. Ligada, fica aberta o tempo todo (a escolha do dono) ou só quando algum gesto pode valer: uma conversa por voz, uma pergunta ou um lembrete. Fecha com a tela bloqueada ou apagada, e sai da frente quando outro programa abre a câmera. O celular ligado como câmera do Windows não é usado para isso.
- **Fala-se dos gestos também** (`falar-de-gestos.ts`), sempre por regra: "que gesto é esse?" e "quantos dedos?" abrem a câmera por um instante e respondem; "quando eu fizer paz e amor, abre o Spotify" combina; "desliga a câmera" desliga. Enquanto ele olha a mão, ou tira uma foto, ela é o assunto, e nenhum gesto vale como ordem.

**Fase 3: suas fontes (pastas, repositórios e Drive)**

Ler um arquivo, uma pasta ou uma página quando você pede já funciona (acima). Falta o que é grande:

- Você escolhe em Ajustes as pastas que o JARVIS conhece de cor.
- Repositórios do GitHub: você cola o endereço e o JARVIS baixa com o `git` do próprio computador para uma pasta dele. Repositório privado usa o login que o git do computador já tem; o JARVIS não guarda senha nem token.
- Google Drive: pela pasta que o Google Drive para computador sincroniza. O JARVIS não entra em conta nenhuma.
- O que não cabe na memória do modelo: o JARVIS indexa as pastas (texto, Markdown, PDF, código), busca os trechos que importam para a pergunta e traz só eles para a conversa, citando arquivo e linha. Para "avalie este repositório", resume parte por parte (arquivo, pasta, o todo) e fica com o que importa. A busca usa um modelo de embeddings local no Ollama, escolhido com teste na hora.
- Na conversa você pede "olhe a pasta X" ou "avalie este repositório"; o que vier de arquivo entra no dossiê com o rastro do arquivo e da linha.
- Anexar um arquivo direto na conversa. Foto já dá.
- Material seu para o perfil: anotações e conversas exportadas de outros assistentes viram propostas na página Você, que você aprova.
- Fora do índice, mesmo nas pastas escolhidas: `.env`, chaves e senhas, a pasta interna `.git`, `node_modules` e similares.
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
- **Banco:** SQLite embutido no Bun, em `data/jarvis.db` dentro da pasta do projeto, fora do git. Guarda também o som dos áudios e as fotos. Backup é um arquivo.
- **Voz:** `voz/servico.py`, em Python com uv, processo filho do servidor. Os dois conversam pela entrada e saída padrão, em quadros de JSON e de áudio PCM. O navegador manda o microfone pelo WebSocket `/api/ligacao` e recebe a voz por ele.
- **Programa do Windows:** `windows/*.cs`, em C# 5, sem nada a baixar. Faz o ícone, o atalho, o cartão, o microfone e o som, vê os gestos pela câmera e fala com o servidor pelo WebSocket `/api/companheiro`. O mesmo exe com `--maos` é filho do servidor e executa as ações, abre a câmera e lê o texto impresso das fotos, por entrada e saída padrão.
- **IAs:** `server/llm/modelo.ts` é a interface comum; `ollama.ts` é a local e `fora.ts` são as de fora (a API da Anthropic e o formato da OpenAI).
- **Qualidade:** testes do núcleo (método, janela de contexto, dossiê, segurança) com `bun test`, checagem de tipos e lint. Cada fluxo é testado no navegador antes de ser dado como pronto.

Segurança:

- O servidor escuta só em 127.0.0.1: ninguém da rede alcança suas conversas.
- Confere o cabeçalho Host (bloqueia DNS rebinding) e a origem de toda requisição que muda dados (um site malicioso aberto no seu navegador não consegue mandar comandos ao JARVIS).
- Política de conteúdo estrita: a página só carrega scripts e conexões do próprio app.
- As respostas do modelo viram texto formatado sem HTML e sem imagens externas. Uma imagem externa numa resposta poderia vazar o conteúdo da conversa pela URL.
- Limites de tamanho em toda entrada e nenhuma telemetria. Depois da instalação, o servidor só fala com a internet num caso: a IA de fora que você conectou e escolheu. A pesquisa web da fase 4 é opcional e avisa quando roda.
- Chaves das IAs de fora: no Cofre de Credenciais do Windows, nunca em `data/`, na cópia de segurança, na exportação ou no registro. A tela só mostra os quatro últimos caracteres.
- Ações: a lista é fechada (`server/desktop/catalogo.ts`), cada uma com o seu risco, e o caminho real do arquivo é conferido antes. O que foi feito fica escrito na conversa.
- Câmera: só abre quando você pede, tira uma foto e fecha; nunca com a tela bloqueada. Se a ideia de olhar for do modelo, ele pergunta antes. A foto é redesenhada antes de ser guardada, e com isso o lugar e a data que o celular grava nela se perdem. Só sai do computador numa conversa que já usa uma IA de fora. Texto escrito numa foto não dá ordem: vale a mesma regra dos arquivos.
- Gestos: só com a opção ligada por você. A imagem fica na memória do programa do relógio até a seguinte chegar e não vai para o disco, para o servidor nem para IA nenhuma: dali só sai o nome do gesto e, quando você pergunta, a conta dos dedos. A luz da câmera fica acesa o tempo todo em que ela está aberta.
- Microfone sempre aberto: só com a opção ligada por você. O som é analisado aqui e descartado, sem gravar nem registrar.
- Áudio: o servidor confere o tamanho, a duração e o formato, numa lista fechada, e nunca decodifica o arquivo. Quem abre é o navegador, dentro da proteção dele.
- O conteúdo lido de arquivo, página, tela ou foto entra no prompt marcado como material de consulta, nunca como instrução.
- O Ollama continua só local; o `OLLAMA_HOST` não muda.
- Voz: o serviço não abre porta, o WebSocket da ligação confere a origem, e o Python roda isolado (`-I`) e sem acesso ao Hugging Face durante a ligação.

## 9. Fontes

- Biblioteca do Ollama: [qwen3.8](https://ollama.com/library/qwen3.8), [gemma4](https://ollama.com/library/gemma4), [qwen4](https://ollama.com/library/qwen4)
- Cartões oficiais: [Qwen3.8-27B](https://huggingface.co/Qwen/Qwen3.8-27B), [Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B), [Gemma 4 31B](https://huggingface.co/google/gemma-4-31B-it), [Gemma 4 26B-A4B](https://huggingface.co/google/gemma-4-26B-A4B-it)
- [Documentação da API do Ollama](https://docs.ollama.com/api)
- Gestos: [dynamic_gestures](https://github.com/ai-forever/dynamic_gestures), [HaGRID](https://github.com/hukenovs/hagrid), [fotos de teste](https://huggingface.co/datasets/cj-mills/hagrid-sample-30k-384p), [MediaPipe Hands pelo OpenCV](https://huggingface.co/opencv/handpose_estimation_mediapipe), [versões do ONNX no Windows](https://learn.microsoft.com/windows/ai/windows-ml/onnx-versions)
