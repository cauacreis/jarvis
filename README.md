# JARVIS 2.0

Parceiro de raciocínio que roda no seu computador. Você traz uma ideia; ele pergunta até entender, pede o cenário final que você quer alcançar, mostra o terreno, abre caminhos, ataca os pontos fracos e conversa até vocês fecharem uma decisão. Aprende o seu jeito de pensar, e nada sai da sua máquina.

**Estado (23/12/2026):** fase 1 e voz construídas e testadas no notebook com modelos pequenos. Falta validar com o modelo grande na máquina nova ([docs/contexto.md](docs/contexto.md), seção 5).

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
- Busca em todas as conversas e projetos (Ctrl K), sem ligar para acentos.
- Exporta e importa conversas entre computadores, e faz cópia de segurança e restauração.
- Conversa por voz: o botão Ligar abre uma ligação na sessão, com reconhecimento e voz rodando neste computador e oito vozes para escolher. Tudo o que foi dito fica salvo na conversa.
- Lê as peças do computador e mede a velocidade de cada modelo instalado para recomendar o melhor que roda bem nele.
- Atende pelo nome que você escolher; o padrão é JARVIS.

## Instalar

Dê dois cliques no `JARVIS.cmd`, na pasta do JARVIS. Na primeira vez, ele abre uma janela que mostra cada passo da instalação e, no fim, abre o JARVIS. Leva alguns minutos, a maior parte baixando a voz. Nas outras vezes ele abre direto.

Funciona no Windows 10 e 11. Precisa de internet só na instalação. O que ele faz:

- Pergunta se você quer o JARVIS na área de trabalho, na barra de tarefas ou nas duas. Na barra, o próprio Windows pede a sua confirmação. Num Windows mais antigo, que não aceita esse pedido, o JARVIS mostra como fixar com um clique direito.
- Instala pelo winget o que faltar: o Bun, que roda o JARVIS, o Ollama, que roda o modelo, e o uv, que instala a voz. Sem o winget, ele diz onde baixar cada um.
- Liga no Ollama o flash attention e o cache de contexto em 8 bits, com as variáveis de usuário `OLLAMA_FLASH_ATTENTION=1` e `OLLAMA_KV_CACHE_TYPE=q8_0`, e reinicia o Ollama. Isso vale para todo uso do Ollama neste usuário, não só para o JARVIS.
- Avisa se o Ollama estiver aberto para a rede (`OLLAMA_HOST`).
- Instala as dependências e monta a interface.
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
- O servidor continua rodando depois que a janela fecha, então abrir de novo é instantâneo. Para desligar, rode `scripts\parar.ps1`.
- Se algo falhar, o motivo fica em `data\jarvis-erros.log`.

## Seus dados

Tudo fica em `data/`, fora do git: um banco SQLite com conversas, projetos, áudios, dossiês, documentos e perfil.

Para levar conversas de um computador para outro, em Ajustes:

- **Exportar conversas** baixa um arquivo `.json` com todas as conversas, os projetos, os dossiês e os documentos de consenso. Os áudios vão só como texto. Para uma conversa só, use "Exportar conversa" no menu dela.
- **Importar conversas** junta as conversas do arquivo às que já estão ali. Nada é apagado: conversa repetida fica de fora, e uma que mudou nos dois lados entra como cópia, com "(importada)" no título. Se já houver um projeto com o mesmo nome, a conversa entra nele.

O perfil e os ajustes não vão nesse arquivo. Para levar tudo, use "Cópia de segurança", que baixa tudo num arquivo só, e "Restaurar", que troca tudo pelo conteúdo dele. Antes de restaurar, o JARVIS guarda a versão atual.

## Privacidade e segurança

- O servidor só aceita conexões desta máquina (127.0.0.1) e só conversa com o Ollama local.
- Não há telemetria, CDN nem fonte de fora: a aba de rede do navegador só mostra 127.0.0.1.
- Toda rota que muda dados confere Host e Origin e só aceita JSON ou, no envio de áudio e na restauração, dados binários: formatos que um formulário de outro site não consegue mandar. Isso impede que um site malicioso aberto no mesmo navegador mexa nos seus dados.
- As respostas do modelo viram Markdown sem HTML e sem imagens externas, só com links http, https e mailto.
- A janela do JARVIS é do Edge. O corretor e as sugestões de escrita dele ficam desligados na tela do JARVIS porque, conforme a configuração, o Edge manda o texto digitado para a Microsoft. Por isso os erros de digitação não aparecem sublinhados.
- A voz roda neste computador: o reconhecimento de voz do navegador não é usado, porque ele manda o áudio para o Google ou a Microsoft. Os áudios enviados na conversa são transcritos e guardados aqui. Depois da instalação, nada disso usa a internet.

## Créditos da voz

Tudo de uso livre, com crédito aos autores:

- Voz: [Pocket TTS](https://github.com/kyutai-labs/pocket-tts), da Kyutai (código MIT, modelo CC BY 4.0).
- Vozes: George, Charles, Anna, Vera e Azelma vêm do [VCTK](https://datashare.ed.ac.uk/handle/10283/3443) (CC BY 4.0); Stuart e Caro, do [Voice-Zero](https://github.com/OwenTyme/voice-zero), com gravações do LibriVox (CC0); Javert, do [Unmute Voice Donation](https://unmute.sh/voice-donation) (CC0).
- Reconhecimento: [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), da NVIDIA (CC BY 4.0), convertido e lido pelo [onnx-asr](https://github.com/istupakov/onnx-asr) (MIT).
- Detecção de fala: [Silero VAD](https://github.com/snakers4/silero-vad) (MIT).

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
- `OLLAMA_URL`: endereço do Ollama. Padrão: http://127.0.0.1:11434. Recusa endereço que não seja desta máquina.
- `JARVIS_KEEP_ALIVE`: quanto tempo o modelo fica carregado entre mensagens. Padrão: 30m.
- `JARVIS_ESPERA_DOSSIE_MS`: num computador lento, de quanto precisa ser a pausa na conversa para o dossiê ser atualizado. Padrão: 45000.

## Documentos

- [Passagem de bastão](docs/contexto.md): leia primeiro
- [Desenho](docs/desenho.md)
- [Plano da fase 1](docs/plano-fase-1.md)
