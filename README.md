# JARVIS 2.0

Parceiro de raciocínio que roda no seu computador. Você traz uma ideia; ele pergunta até entender, pede o cenário final que você quer alcançar, mostra o terreno, abre caminhos, ataca os pontos fracos e conversa até vocês fecharem uma decisão. Aprende o seu jeito de pensar, e nada sai da sua máquina.

**Estado (21/12/2026):** fase 1 construída e testada no notebook com modelos pequenos. Falta validar com o modelo grande na máquina nova ([docs/contexto.md](docs/contexto.md), seção 5).

## O que ele faz

- Conduz a conversa por sete etapas: ideia, destino, contexto, terreno, caminhos, arquitetura e consenso.
- Mantém um dossiê ao lado da conversa, preenchido sozinho. Cada item leva o número da fala de onde saiu, e um clique leva até ela. Você edita, fixa e apaga, e o que você corrigiu não volta.
- Tem ações rápidas: aprofundar, outros caminhos, atacar a ideia e onde estamos.
- Responde no modo rápido ou no profundo, em que o modelo pensa antes de responder (quando o modelo sabe pensar).
- Ao encerrar, escreve o documento de consenso: decisão, destino, caminhos descartados, riscos, próximas ações e perguntas em aberto. O documento sai em Markdown ou PDF.
- Monta o seu perfil com uma conversa de apresentação e com observações sobre o seu jeito de pensar. Cada observação só vale depois que você aprova.
- Guarda suas avaliações e correções das respostas para o ajuste fino da fase 5.
- Busca em todas as conversas (Ctrl K), sem ligar para acentos, e faz cópia de segurança e restauração.
- Conversa por voz: o botão Ligar abre uma ligação na sessão, com reconhecimento e voz rodando neste computador. Tudo o que foi dito fica salvo na conversa.
- Lê as peças do computador e mede a velocidade de cada modelo instalado para recomendar o melhor que roda bem nele.
- Atende pelo nome que você escolher; o padrão é JARVIS.

## Instalar

Precisa de Windows, Bun e Ollama:

```powershell
winget install Oven-sh.Bun
```

```powershell
winget install Ollama.Ollama
```

Depois, na pasta do JARVIS:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\instalar.ps1
```

O instalador faz quatro coisas:

- Liga no Ollama o flash attention e o cache de contexto em 8 bits, com as variáveis de usuário `OLLAMA_FLASH_ATTENTION=1` e `OLLAMA_KV_CACHE_TYPE=q8_0`, e reinicia o Ollama. Isso vale para todo uso do Ollama neste usuário, não só para o JARVIS.
- Avisa se o Ollama estiver aberto para a rede (`OLLAMA_HOST`).
- Instala as dependências e monta a interface.
- Cria o atalho JARVIS na área de trabalho.
- Avisa se faltar o uv, que a voz usa.

No primeiro uso, o JARVIS olha a placa de vídeo e a memória e propõe o modelo da tabela. Depois baixa o modelo e mede quanto de conversa cabe na placa. Em Ajustes, o teste de velocidade mede cada modelo instalado.

A voz é opcional e se instala em Ajustes > Voz. Ela precisa do uv:

```powershell
winget install astral-sh.uv
```

A instalação da voz ocupa cerca de 1,1 GB: os pacotes Python, a voz Kokoro e o reconhecimento Whisper. Com placa NVIDIA, baixa também os pacotes da placa e o Whisper turbo (1,5 GB).

## Usar

- Abra pelo atalho JARVIS na área de trabalho ou pelo `JARVIS.cmd` na pasta. Ele abre numa janela própria do Edge, em http://127.0.0.1:7700.
- O servidor continua rodando depois que a janela fecha, então abrir de novo é instantâneo. Para desligar, rode `scripts\parar.ps1`.
- Se algo falhar, o motivo fica em `data\jarvis-erros.log`.

## Seus dados

Tudo fica em `data/`, fora do git: um banco SQLite com conversas, dossiês, documentos e perfil.

Em Ajustes, "Cópia de segurança" baixa tudo num arquivo só, e "Restaurar" volta a partir dele. Antes de restaurar, o JARVIS guarda a versão atual. É assim que as conversas passam de uma máquina para outra.

## Privacidade e segurança

- O servidor só aceita conexões desta máquina (127.0.0.1) e só conversa com o Ollama local.
- Não há telemetria, CDN nem fonte de fora: a aba de rede do navegador só mostra 127.0.0.1.
- Toda rota que muda dados confere Host e Origin e exige JSON. Isso impede que um site malicioso aberto no mesmo navegador mexa nos seus dados.
- As respostas do modelo viram Markdown sem HTML e sem imagens externas, só com links http, https e mailto.
- A voz roda neste computador: o reconhecimento de voz do navegador não é usado, porque ele manda o áudio para o Google ou a Microsoft. Depois da instalação, a ligação não usa a internet.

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

## Documentos

- [Passagem de bastão](docs/contexto.md): leia primeiro
- [Desenho](docs/desenho.md)
- [Plano da fase 1](docs/plano-fase-1.md)
