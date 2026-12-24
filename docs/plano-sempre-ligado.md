# Plano: sempre ligado, com IA de fora e mãos no computador

**Construído em 23/12/2026.** A câmera, os lembretes e os gestos entraram no dia seguinte. O resultado está em [desenho.md](desenho.md) §6, e o que foi e o que não foi verificado, em [contexto.md](contexto.md) §4.

Pedido do dono em 23/12/2026: "que ele inicia ao ligar sozinho, funcione em background o tempo todo, que dê pra conectar a API de qualquer ia famosa nele, (...) p eu n precisar abrir ele e só chamar ele q ele faz oq eu precisar e mandar, precisamos q ele tenha liberdade pelo desktop e tudo mais".

É a segunda vez que ele pede acesso amplo ao computador (a primeira foi em 21/12). Vale a decisão dele: a "fonte só de leitura, só nas pastas escolhidas" deixa de ser o limite.

## O que muda nas regras

- **Local continua sendo o padrão.** Nada sai do computador, a não ser que o dono conecte a chave de um serviço e escolha um modelo dele. A tela mostra isso o tempo todo.
- **Ele age.** Abre, procura e lê sem perguntar. O que não tem volta espera um sim.
- **Ele ouve o nome.** O microfone só fica aberto quando o dono liga a opção. O som é analisado aqui; o que não é com ele some na hora, sem ser gravado nem registrado.

## As peças

| Peça | Onde | O que faz |
|---|---|---|
| Programa do Windows | `windows/*.cs` → `programa/JARVIS.exe` | Ícone na bandeja, atalho de teclado, cartão na tela, microfone e som sem navegador, liga e vigia o servidor, vê os gestos pela câmera. Compilado na instalação pelo compilador C# que vem no Windows: nada a baixar |
| Mãos e olhos | o mesmo exe com `--maos`, filho do servidor, por entrada e saída padrão | Abre programas, janelas, volume, teclado, elementos da tela, Lixeira; tira a foto da câmera e lê o texto impresso nela |
| Ações | `server/desktop/` | Catálogo, risco, confirmação, registro do que foi feito |
| IAs de fora | `server/llm/` | Um cliente para Ollama, um para a API da Anthropic e um para as compatíveis com a da OpenAI |
| Escuta | `voz/servico.py` + `server/desktop/` | Detector de voz sempre ligado; só o começo de cada fala é transcrito, para achar o nome |

## Risco das ações

1. **Livre**: abrir programa, site ou pasta; procurar; ler; volume; música; janelas. Faz na hora.
2. **Muda algo**: criar, mover, renomear, digitar, clicar. Faz se foi o dono que pediu; fica no registro.
3. **Sem volta**: apagar, enviar, comprar, rodar comando, desligar o computador. Sempre mostra o que vai fazer e espera o sim. Comando só com clique, nunca só por voz. Criar um arquivo com nome repetido pergunta antes e manda o atual para a Lixeira; mover e copiar nunca substituem.

- **Conteúdo lido não dá ordem.** Depois de ler arquivo, tela ou foto, tudo o que o modelo pedir além de ler, procurar e mexer em volume ou janelas pede confirmação, inclusive abrir site: é assim que um texto escondido tentaria mandar dados para fora.
- **Nunca lidos**: senhas e chaves (`.env`, `.ssh`, cofres do Windows e dos navegadores) e o banco do próprio JARVIS.
- Pedidos comuns ("abre o Spotify", "abaixa o volume") são entendidos por regra, sem modelo: resposta na hora, e certa mesmo com o modelo pequeno.

## Chaves

Guardadas no Cofre de Credenciais do Windows (`Bun.secrets`), nunca em `data/`, na cópia de segurança, na exportação ou no registro. A tela só mostra os últimos quatro caracteres.

## Pronto quando

- Reiniciar o notebook e o JARVIS estar lá, sem janela.
- "Jarvis, abre o Spotify" funcionar sem abrir nada antes, e o atalho de teclado também.
- Conectar uma chave, escolher um modelo e conversar; tirar a chave e tudo voltar ao local.
- Apagar um arquivo pedir confirmação e ir para a Lixeira.
- Um arquivo com ordem escondida não conseguir fazer nada sozinho.
