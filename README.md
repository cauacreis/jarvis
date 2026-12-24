# JARVIS 2.0

Parceiro de raciocínio que roda no seu computador. Você traz uma ideia; ele pergunta até entender, pede o cenário final que você quer alcançar, mostra o terreno, abre caminhos, ataca os pontos fracos e conversa até vocês fecharem uma decisão. Aprende o seu jeito de pensar, fica ligado perto do relógio e faz coisas no computador quando você chama. Nada sai da sua máquina, a não ser que você conecte uma IA de fora.

**Estado (24/12/2026):** a conversa, a voz, os projetos, o sempre ligado, a câmera, os lembretes e os gestos estão construídos e testados no notebook com modelos pequenos. Falta validar com o modelo grande na máquina nova ([docs/contexto.md](docs/contexto.md), seção 5).

## O que ele faz

- Conduz a conversa por sete etapas: ideia, destino, contexto, terreno, caminhos, arquitetura e consenso.
- Mantém um dossiê ao lado da conversa, preenchido sozinho. Cada item leva o número da fala de onde saiu, e um clique leva até ela. Você edita, fixa e apaga, e o que você corrigiu não volta.
- Tem ações rápidas: aprofundar, outros caminhos, atacar a ideia e onde estamos.
- Conversa rápido e avisa quando vai pensar. No automático, percebe quando a pergunta pede análise, diz na hora que vai pensar e responde com mais calma. Você também pode fixar o modo rápido ou o profundo, em que o modelo pensa antes de responder (quando o modelo sabe pensar).
- Ao encerrar, escreve o documento de consenso: decisão, destino, caminhos descartados, riscos, próximas ações e perguntas em aberto. O documento sai em Markdown ou PDF.
- Monta o seu perfil com uma conversa de apresentação e com observações sobre o seu jeito de pensar. Cada observação só vale depois que você aprova.
- Guarda suas avaliações e correções das respostas para o ajuste fino da fase 5.
- Agrupa conversas em projetos. Cada projeto tem um texto seu, como "somos eu e a minha irmã, nada de empréstimo", que vale para todas as conversas dele, e cada conversa conhece o destino e as decisões das outras. Se elas não tiverem relação, dá para desligar essa troca no projeto.
- Recebe áudios na conversa: grave na caixa de mensagem, ou anexe ou arraste um arquivo de até 15 minutos (MP3, M4A, WAV ou o OGG do WhatsApp). Ele transcreve, responde e guarda o som com o texto. Você ouve de novo e corrige o que ele entendeu errado.
- Olha o que você mostra. Na caixa de mensagem, abra a câmera, mostre a coisa e pergunte; ou cole, arraste ou anexe uma foto. Na ligação, use "Mostrar na câmera" ou diga "olha isso aqui". As perguntas seguintes continuam sobre a mesma foto, e "anota isso", "copia" e "pesquisa isso" valem para o que está nela.
- Busca em todas as conversas e projetos (Ctrl K), sem ligar para acentos.
- Exporta e importa conversas entre computadores, e faz cópia de segurança e restauração.
- Conversa por voz: o botão Ligar abre uma ligação na sessão, com reconhecimento e voz rodando neste computador e oito vozes para escolher. Tudo o que foi dito fica salvo na conversa.
- Lê as peças do computador e mede a velocidade de cada modelo instalado para recomendar o melhor que roda bem nele.
- Atende pelo nome que você escolher; o padrão é JARVIS.

## Chamar sem abrir

O JARVIS liga junto com o Windows e fica perto do relógio, sem janela. Em qualquer programa:

- **Ctrl Alt J** abre um cartão no canto da tela. Fale ou escreva, e a resposta aparece ali. O atalho muda em Ajustes.
- **Pelo nome:** em Ajustes > Chamar sem abrir, ligue "Atender pelo nome" e diga "Jarvis, abre o Spotify". O microfone fica aberto, mas o som é analisado só aqui, e o que não é com ele nunca vira texto. Ocupa cerca de 1,3 GB de memória. Com a tela bloqueada, o microfone fecha.
- **Mostrar:** diga "Jarvis, o que é isso aqui?", "lê isso pra mim" ou "olha isso aqui e anota" e segure a coisa na frente da câmera. Ela abre, tira uma foto e fecha, e a foto aparece no cartão. Para não usar, desligue em Ajustes > Câmera.

O que ele faz:

- abre e fecha programas, sites, pastas e arquivos, e abre uma pesquisa no navegador;
- procura arquivos, lê (texto, PDF, Word, Excel, PowerPoint) e responde sobre eles;
- cria, move, copia e renomeia arquivos e pastas;
- lê a janela da frente, clica, digita e aperta teclas;
- muda volume, brilho, música e janelas, tira print e diz bateria, memória e disco;
- roda comandos, bloqueia, suspende, reinicia e desliga;
- marca lembretes, alarmes e timers.

Agenda, mensagem para outra pessoa, coisas da casa e compras ele ainda não faz, e diz isso quando você pede.

Antes do que não tem volta, ele mostra o que vai fazer e espera o seu sim. Apagar manda para a Lixeira. Rodar comando só vale com um clique. Em Ajustes > No computador dá para pedir que ele pergunte mais, ou desligar as ações.

## Lembretes, alarmes e timers

Peça do jeito que você fala, pelo nome, no Ctrl Alt J, numa conversa ou na tela Lembretes:

- "me lembra de pagar a luz amanhã às 9", "me lembra de regar as plantas toda segunda e quinta às 7";
- "me acorda às 6 e meia", "timer de 10 minutos pro bolo";
- "o que eu tenho amanhã?", "não, às 10", "adia meia hora", "cancela o da luz", "já paguei a luz".

Ele só diz "Anotado" quando marcou de verdade. Se faltar o quê ou quando, pergunta.

Na hora, um cartão aparece no canto da tela, com um toque, e a voz diz o que é. O cartão do lembrete espera a sua resposta. O alarme toca por até 10 minutos e, enquanto toca, aumenta o volume do Windows se ele estiver baixo ou mudo. O timer toca por até 2 minutos.

**O computador precisa estar ligado.** Desligado, ou suspenso com a tampa fechada, ele não toca: o aviso aparece quando você voltar. Os lembretes ficam só aqui. Não vão para o celular nem para a sua agenda.

## Gestos

Em Ajustes > Gestos, ligue "Entender meus gestos". A partir daí, a mão responde no lugar da voz:

| Gesto | O que faz |
|---|---|
| Acenar, ou telefone com a mão | Chama o JARVIS |
| Joinha | Sim. Num lembrete, "feito". Com música tocando, aumenta o volume |
| Polegar para baixo | Não. Num lembrete, adia. Com música tocando, abaixa o volume |
| Mão aberta | Faz ele parar de falar, para o alarme, recusa a pergunta. Com música, pausa e continua |
| Dedo nos lábios | Faz ele parar de falar e para o alarme |
| Paz e amor, ok, rock, punho fechado, um, três ou quatro dedos | O que você combinar |

- **Para combinar**, escreva o pedido em Ajustes ou diga "Jarvis, quando eu fizer paz e amor, abre o Spotify". O que não tem volta continua esperando o seu sim.
- **Segure a mão parada** por cerca de um segundo, de frente para a câmera. Um aviso no canto da tela mostra o que o gesto vai fazer enquanto você segura. Se não era isso, abaixe a mão.
- **Pergunte:** "que gesto é esse?", "quantos dedos eu tô mostrando?", "quais gestos você entende?".
- **Para desligar:** "desliga os gestos", "desliga a câmera", o menu do ícone perto do relógio ou Ajustes.

**A luz da câmera fica acesa enquanto ela estiver aberta.** Em Ajustes você escolhe: "O tempo todo" ou "Só quando for preciso", que é numa conversa por voz, numa pergunta ou num lembrete. Só no primeiro caso dá para chamar acenando, mexer na música e usar os gestos combinados. A câmera fecha quando a tela bloqueia ou apaga, e quando outro programa precisa dela.

Rodar comando nunca vale por gesto, só por clique. Pouca luz e mão longe atrapalham: confira em Ajustes > Gestos > Experimentar, onde nenhum gesto faz nada.

## Outras IAs

O modelo local é o padrão. Se quiser respostas de um modelo maior, conecte a sua chave em Ajustes > Outras IAs: OpenAI, Anthropic, Google, xAI, DeepSeek, Mistral, Groq, OpenRouter ou outro endereço no mesmo formato da OpenAI. Quem cobra é o serviço, pela sua conta. Enquanto uma IA de fora estiver em uso, a conversa sai do computador, com as fotos que você mostrar, e a caixa de mensagem mostra para onde vai.

## Instalar

Dê dois cliques no `JARVIS.cmd`, na pasta do JARVIS. Na primeira vez, ele abre uma janela que mostra cada passo da instalação e, no fim, abre o JARVIS. Leva alguns minutos, a maior parte baixando a voz. Nas outras vezes ele abre direto.

Funciona no Windows 10 e 11. Precisa de internet só na instalação. O que ele faz:

- Pergunta se você quer o JARVIS na área de trabalho, na barra de tarefas ou nas duas, e se ele deve ligar junto com o Windows. Na barra, o próprio Windows pede a sua confirmação. Num Windows mais antigo, que não aceita esse pedido, o JARVIS mostra como fixar com um clique direito.
- Instala pelo winget o que faltar: o Bun, que roda o JARVIS, o Ollama, que roda o modelo, e o uv, que instala a voz. Sem o winget, ele diz onde baixar cada um.
- Liga no Ollama o flash attention e o cache de contexto em 8 bits, com as variáveis de usuário `OLLAMA_FLASH_ATTENTION=1` e `OLLAMA_KV_CACHE_TYPE=q8_0`, e reinicia o Ollama. Isso vale para todo uso do Ollama neste usuário, não só para o JARVIS.
- Avisa se o Ollama estiver aberto para a rede (`OLLAMA_HOST`).
- Instala as dependências, monta a interface e o programa que fica perto do relógio. O programa é montado neste computador, com o compilador que já vem no Windows.
- Instala a voz, que baixa cerca de 1,2 GB e ocupa 1,7 GB: os pacotes Python, a voz Pocket TTS e o reconhecimento Parakeet. Ela roda só no processador e deixa a placa de vídeo para o modelo. Se a voz falhar, o resto funciona, e dá para tentar de novo em Ajustes > Voz.

Depois de atualizar o código, o `JARVIS.cmd` percebe a mudança e instala de novo só o que precisa, sem repetir a pergunta. Para mudar de ideia sobre os atalhos, rode o instalador direto.

O modelo de linguagem fica para a primeira tela do JARVIS, porque a escolha é sua: ele olha a placa de vídeo e a memória, propõe o modelo da tabela, baixa com progresso e mede quanto de conversa cabe na placa. Em Ajustes, o teste de velocidade mede cada modelo instalado.

Para ver a instalação passo a passo, ou escolher o que ela faz, rode o instalador direto:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\instalar.ps1
```

As opções `-SemVoz`, `-SemAtalho` e `-ManterOllama` pulam a voz, a pergunta dos atalhos e o ajuste do Ollama. Quem usa `-ManterOllama` e responde à pergunta não tem o Ollama ajustado nas atualizações seguintes; para ajustar, rode o instalador direto, sem essa opção.

## Usar

- Abra pelo atalho JARVIS na área de trabalho ou pelo `JARVIS.cmd` na pasta. Ele abre numa janela própria do Edge, em http://127.0.0.1:7700.
- Ele continua ligado perto do relógio depois que a janela fecha. Um clique no ícone abre a janela. Com o botão direito aparecem "Falar agora", atender pelo nome, ver gestos, "Ligar junto com o Windows" e "Sair", que desliga tudo. O Windows pode esconder o ícone atrás da setinha; arraste para fora se quiser ver sempre.
- `scripts\parar.ps1` também desliga tudo.
- Se algo falhar, o motivo fica em `data\jarvis-erros.log`.

## O que ele enxerga

Quem olha as fotos é o modelo da conversa, se ele enxergar, ou outro instalado que enxergue. O modelo recomendado para cada máquina já enxerga; Ajustes > Câmera mostra qual é e baixa um se faltar. O texto das fotos é lido também pelo Windows, o que ajuda com letra miúda e placa. Letra de mão ele lê mal.

Neste notebook, sem placa de vídeo, a resposta sobre uma foto leva de 7 a 14 segundos, e o modelo pequeno às vezes troca um objeto por outro. Sobre remédio, ele só lê a embalagem e manda conferir na bula, porque inventa para que serve.

## Seus dados

Tudo fica em `data/`, fora do git: um banco SQLite com conversas, projetos, áudios, fotos, dossiês, documentos e perfil.

Para levar conversas de um computador para outro, em Ajustes:

- **Exportar conversas** baixa um arquivo `.json` com todas as conversas, os projetos, os dossiês e os documentos de consenso. Os áudios vão só como texto, e as fotos, em tamanho reduzido. Para uma conversa só, use "Exportar conversa" no menu dela.
- **Importar conversas** junta as conversas do arquivo às que já estão ali. Nada é apagado: conversa repetida fica de fora, e uma que mudou nos dois lados entra como cópia, com "(importada)" no título. Se já houver um projeto com o mesmo nome, a conversa entra nele.

O perfil e os ajustes não vão nesse arquivo. Para levar tudo, use "Cópia de segurança", que baixa tudo num arquivo só, e "Restaurar", que troca tudo pelo conteúdo dele. Antes de restaurar, o JARVIS guarda a versão atual.

## Privacidade e segurança

- O servidor só aceita conexões desta máquina (127.0.0.1) e só conversa com o Ollama local, a não ser que você conecte uma IA de fora e escolha um modelo dela.
- As chaves das IAs de fora ficam no Cofre de Credenciais do Windows. Não vão para `data/`, para a cópia de segurança nem para a exportação, e a tela só mostra os quatro últimos caracteres.
- A câmera só abre quando você pede, tira uma foto e fecha. A exceção são os gestos, que vêm desligados: com eles, ela fica aberta quando você escolheu. A imagem dos gestos é analisada na memória do programa e descartada na hora: não é guardada, não vai para a conversa nem para IA nenhuma. Com a tela bloqueada, a câmera não abre. Se a ideia de olhar for do modelo, ele pergunta antes. As fotos ficam no banco, sem o lugar e a data que o celular grava nelas.
- Um texto escondido num arquivo ou numa foto pode tentar dar ordens ao modelo. Por isso, depois de ler um arquivo, a tela ou uma foto, tudo o que o modelo pedir além de ler, procurar e mexer em volume ou janelas espera o seu sim.
- Senhas, chaves, dados dos navegadores e o banco do próprio JARVIS nunca são lidos nem mexidos, e nada muda nas pastas do Windows e dos programas.
- Não há telemetria, CDN nem fonte de fora: a aba de rede do navegador só mostra 127.0.0.1.
- Toda rota que muda dados confere Host e Origin e só aceita JSON ou, no envio de áudio e de foto e na restauração, dados binários: formatos que um formulário de outro site não consegue mandar. Isso impede que um site malicioso aberto no mesmo navegador mexa nos seus dados.
- As respostas do modelo viram Markdown sem HTML e sem imagens externas, só com links http, https e mailto.
- A janela do JARVIS é do Edge. O corretor e as sugestões de escrita dele ficam desligados na tela do JARVIS porque, conforme a configuração, o Edge manda o texto digitado para a Microsoft. Por isso os erros de digitação não aparecem sublinhados.
- A voz roda neste computador: o reconhecimento de voz do navegador não é usado, porque ele manda o áudio para o Google ou a Microsoft. Os áudios enviados na conversa são transcritos e guardados aqui. Depois da instalação, nada disso usa a internet.

## Créditos da voz

Tudo de uso livre, com crédito aos autores:

- Voz: [Pocket TTS](https://github.com/kyutai-labs/pocket-tts), da Kyutai (código MIT, modelo CC BY 4.0).
- Vozes: George, Charles, Anna, Vera e Azelma vêm do [VCTK](https://datashare.ed.ac.uk/handle/10283/3443) (CC BY 4.0); Stuart e Caro, do [Voice-Zero](https://github.com/OwenTyme/voice-zero), com gravações do LibriVox (CC0); Javert, do [Unmute Voice Donation](https://unmute.sh/voice-donation) (CC0).
- Reconhecimento: [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), da NVIDIA (CC BY 4.0), convertido e lido pelo [onnx-asr](https://github.com/istupakov/onnx-asr) (MIT).
- Detecção de fala: [Silero VAD](https://github.com/snakers4/silero-vad) (MIT).

## Créditos dos gestos

Tudo Apache 2.0, com a origem de cada arquivo em [windows/gestos/LEIA-ME.md](windows/gestos/LEIA-ME.md):

- Mãos e gestos: [dynamic_gestures](https://github.com/ai-forever/dynamic_gestures), da ai-forever, treinado com o [HaGRID](https://github.com/hukenovs/hagrid).
- Pontos da mão: MediaPipe Hands, do Google, [convertido pelo OpenCV](https://huggingface.co/opencv/handpose_estimation_mediapipe).

## Desenvolvimento

```powershell
bun install
bun run dev        # servidor com recarga e Vite em http://127.0.0.1:5173
bun run build      # interface em dist/
bun run start      # servidor em http://127.0.0.1:7700, servindo dist/
bun test           # testes, com um Ollama falso: não precisa de modelo
bun run typecheck
bun run lint
```

Variáveis de ambiente:

- `JARVIS_PORT`: porta do servidor. Padrão: 7700.
- `JARVIS_DATA_DIR`: pasta dos dados. Padrão: `data/`.
- `JARVIS_TELAS_DIR`: pasta da interface montada. Padrão: `dist/`. O JARVIS em uso serve `dist/` direto, então monte em outra pasta para testar sem mudar as telas dele.
- `JARVIS_PROGRAMA`: o programa que mexe no Windows. Padrão: `programa\JARVIS.exe`.
- `JARVIS_PASTA_INICIO`: para teste, onde o programa do relógio põe o atalho de início, no lugar da pasta Inicializar do Windows. Com ela, a tarefa que liga o JARVIS na entrada não é criada.
- `OLLAMA_URL`: endereço do Ollama. Padrão: http://127.0.0.1:11434. Recusa endereço que não seja desta máquina.
- `JARVIS_KEEP_ALIVE`: quanto tempo o modelo fica carregado entre mensagens. Padrão: 30m.
- `JARVIS_ESPERA_DOSSIE_MS`: num computador lento, de quanto precisa ser a pausa na conversa para o dossiê ser atualizado. Padrão: 45000.

## Documentos

- [Passagem de bastão](docs/contexto.md): leia primeiro
- [Desenho](docs/desenho.md)
- [Plano da fase 1](docs/plano-fase-1.md)
- [Plano do sempre ligado](docs/plano-sempre-ligado.md)
