import { describe, expect, test } from 'bun:test'
import { matchProgram, searchAddress, siteAddress, siteNamed } from '../server/desktop/programas'
import { asksForComputer, asksForTools, parseOrders } from '../server/desktop/ordens'
import { keyCombo, normalizeHotkey } from '../server/desktop/teclas'
import { fold, isJustName, likeness, misheard, percent, SURE } from '../server/desktop/texto'

const quick = (text: string) => parseOrders(text, { quick: true, assistantName: 'JARVIS' })
const talk = (text: string) => parseOrders(text, { quick: false, assistantName: 'JARVIS' })
/** "abrir alvo=Spotify", para comparar de uma olhada. */
const short = (steps: ReturnType<typeof quick>) =>
  steps?.map((s) => [s.tool, ...Object.entries(s.args).filter(([k, v]) => k !== 'artigo' && k !== 'so_programa' && v !== '').map(([k, v]) => `${k}=${String(v)}`)].join(' ')) ?? null

describe('pedidos entendidos por regra', () => {
  test.each<[string, string[]]>([
    ['abre o Spotify', ['abrir alvo=Spotify']],
    ['Jarvis, abre o Spotify pra mim, por favor.', ['abrir alvo=Spotify']],
    ['Ei Jarvis, você pode abrir o bloco de notas?', ['abrir alvo=bloco de notas']],
    ['abre o Chrome e o Spotify', ['abrir alvo=Chrome', 'abrir alvo=Spotify']],
    ['Abre a pasta Downloads', ['abrir alvo=Downloads tipo=pasta']],
    ['abre o site da Amazon', ['abrir alvo=Amazon tipo=site']],
    ['Abre youtube.com', ['abrir alvo=youtube.com']],
    ['abre a planilha de custos', ['abrir alvo=custos tipo=arquivo formato=planilha']],
    ['apaga o arquivo rascunho.txt dos documentos', ['apagar caminhos=rascunho.txt pasta=documentos']],
    ['Exclui a pasta chamada Coisas Velhas da minha área de trabalho.', ['apagar caminhos=Coisas Velhas formato=pasta pasta=área de trabalho']],
    ['deleta o pdf contrato antigo', ['apagar caminhos=contrato antigo formato=pdf']],
    ['fecha o Chrome', ['janela fazer=fechar qual=Chrome']],
    ['minimiza tudo', ['janela fazer=minimizar qual=todas']],
    ['mostra a área de trabalho', ['janela fazer=minimizar qual=todas']],
    ['aumenta o volume', ['volume mudar=10']],
    ['abaixa um pouco o som', ['volume mudar=-6']],
    ['aumenta bastante o volume', ['volume mudar=25']],
    ['coloca o volume em 30%', ['volume nivel=30']],
    ['deixa o volume no máximo', ['volume nivel=100']],
    ['põe o volume em quarenta e cinco por cento', ['volume nivel=45']],
    ['abaixa o volume em vinte', ['volume mudar=-20']],
    ['abaixa o volume pra vinte', ['volume nivel=20']],
    ['tira o som', ['volume mudo=true']],
    ['volta o som', ['volume mudo=false']],
    ['diminui o brilho da tela', ['brilho mudar=-10']],
    ['pausa a música', ['musica fazer=tocar-pausar']],
    ['próxima música', ['musica fazer=proxima']],
    ['volta pra música anterior', ['musica fazer=anterior']],
    ['bloqueia o computador', ['energia fazer=bloquear']],
    ['desliga o PC', ['energia fazer=desligar']],
    ['coloca o computador pra dormir', ['energia fazer=suspender']],
    ['tira um print', ['captura_de_tela']],
    ['tira um print da tela', ['captura_de_tela']],
    ['pesquisa no YouTube receita de bolo de cenoura', ['pesquisar_na_web texto=receita de bolo de cenoura onde=youtube']],
    ['Procura cafeteiras e moedores no Google', ['pesquisar_na_web texto=cafeteiras e moedores onde=google']],
    ['cadê o pdf do contrato?', ['procurar_arquivos nome=contrato formato=pdf']],
    ['acha a planilha de custos', ['procurar_arquivos nome=custos formato=planilha']],
    ['que horas são?', ['hora qual=hora']],
    ['que dia é hoje?', ['hora qual=data']],
    ['Quanto tem de bateria?', ['estado_do_computador qual=bateria']],
    ['quanta bateria ainda tem', ['estado_do_computador qual=bateria']],
    ['como tá a memória do computador', ['estado_do_computador qual=memoria']],
    ['quanto espaço livre tem no HD?', ['estado_do_computador qual=disco']],
    ['abre o primeiro', ['abrir_achado numero=1']],
  ])('%s', (said, expected) => {
    expect(short(talk(said))).toEqual(expected)
    expect(short(quick(said))).toEqual(expected)
  })

  test.each<[string, string[]]>([
    ['quero que você abra o Spotify', ['abrir alvo=Spotify']],
    ['quero abrir o Word', ['abrir alvo=Word']],
    ['quero abrir uma planilha de custos', ['abrir alvo=custos tipo=arquivo formato=planilha']],
    // Contar uma ideia a quem está perto do relógio não pode virar "não achei neste computador".
    ['Quero abrir uma escola de violão.', []],
    ['eu queria abrir um negócio de marmita com meu irmão', []],
    ['preciso abrir uma empresa', []],
    ['quero abrir meu próprio negócio', []],
    ['abrir uma pasta downloads', ['abrir alvo=downloads tipo=pasta']],
    ['abre', ['abrir_achado numero=1']],
    ['minimiza', ['janela fazer=minimizar']],
    ['maximiza essa janela', ['janela fazer=maximizar']],
    ['fecha isso', ['janela fazer=fechar']],
    ['próxima', ['musica fazer=proxima']],
    ['pausa', ['musica fazer=tocar-pausar']],
    ['para a música', ['musica fazer=tocar-pausar']],
    ['cancela', ['energia fazer=cancelar']],
    ['volume 30', ['volume nivel=30']],
    ['mais baixo', []],
    ['aumenta', ['volume mudar=10']],
    ['aperta control C', ['teclas teclas=ctrl+c']],
    ['aperta enter', ['teclas teclas=enter']],
    ['digita Bom dia, tudo bem?', ['escrever texto=Bom dia, tudo bem?']],
    ['abre o bloco de notas e digita comprar pão', ['abrir alvo=bloco de notas', 'escrever texto=comprar pão']],
    ['pesquisa o preço do dólar', ['pesquisar_na_web texto=o preço do dólar onde=google']],
    ['procura um vídeo de bolo', ['pesquisar_na_web texto=bolo onde=youtube']],
    ['acha meu vídeo da praia', ['procurar_arquivos nome=praia formato=video']],
    ['roda o Steam', ['abrir alvo=Steam']],
    ['abre aquele arquivo de orçamento que eu mexi ontem', ['abrir alvo=orçamento tipo=arquivo']],
    ['o que tá escrito aqui na minha tela?', ['ler_tela']],
    ['lê o que tá na tela', ['ler_tela']],
    ['O que tem na minha tela?', ['ler_tela']],
    ['bateria', ['estado_do_computador qual=bateria']],
    ['como tá o computador?', ['estado_do_computador']],
    ['quais janelas estão abertas agora?', ['janela fazer=listar']],
    ['tem algum pdf de contrato nos meus documentos?', ['procurar_arquivos nome=contrato formato=pdf pasta=documentos']],
    ['tem alguma planilha de custos aqui no computador?', ['procurar_arquivos nome=custos formato=planilha']],
    ['eu tenho algum arquivo chamado orçamento?', ['procurar_arquivos nome=orçamento']],
    ['tem algum pdf em Downloads?', ['procurar_arquivos formato=pdf pasta=Downloads']],
    ['que programas estão abertos no computador?', ['janela fazer=listar']],
    ['o que tá aberto?', ['janela fazer=listar']],
    ['quanto tá o dólar hoje?', ['pesquisar_na_web texto=quanto tá o dólar hoje onde=google']],
    ['vai chover amanhã em Vitória?', ['pesquisar_na_web texto=vai chover amanhã em Vitória onde=google']],
    ['quais as últimas notícias?', ['pesquisar_na_web texto=quais as últimas notícias onde=google']],
    ['que horas abre o shopping?', ['pesquisar_na_web texto=que horas abre o shopping onde=google']],
  ])('nos pedidos rápidos: %s', (said, expected) => {
    expect(short(quick(said)) ?? []).toEqual(expected)
  })

  test.each([
    'Quero abrir uma cafeteria em Curitiba.',
    'Abrir uma loja exige capital?',
    'abrir uma loja',
    'Abre mão do lucro no começo.',
    'Abre a mente, cara.',
    'Penso em fechar parcerias com restaurantes.',
    'Fechar o negócio depende do preço.',
    'A ideia é aumentar o volume de vendas e reduzir custos.',
    'aumentar o volume de vendas',
    'Minimizar o risco é a prioridade.',
    'próxima etapa',
    'para música',
    'volume 30',
    'Procurar um sócio seria melhor?',
    'Pesquisa de mercado custa caro',
    'cancela',
    'pausa',
    'digita bom dia',
    'Acho que o documento de consenso ficou bom.',
    'O que você acha do vídeo de lançamento?',
    'Mostrar o produto em vídeo',
    'Oi, tudo bem?',
    'Eu quero que ele funcione o tempo todo.',
    'abre um espaço para perguntas',
    'Quanto tempo leva para abrir uma empresa?',
    'Quanto custa a bateria?',
    'Como está a memória da equipe?',
    'Quanto espaço tem o mercado?',
    'O que tem na página de vendas?',
    'Quanto tá o dólar hoje?',
    'Quais as últimas notícias do mercado de café?',
  ])('conversa continua sendo conversa: %s', (said) => {
    expect(short(talk(said))).toBeNull()
  })

  test('"pesquisa isso" aponta para algo, e a palavra "isso" não vai para o Google', () => {
    for (const said of ['pesquisa isso', 'Pesquisa isso aqui no Google', 'procura essa coisa no YouTube', 'pesquisa sobre isso']) expect([said, short(quick(said))]).toEqual([said, null])
  })

  test('quando a frase diz "programa" ou "arquivo", é um pedido até numa conversa', () => {
    const sure = (text: string) => talk(text)?.[0]?.sure === true
    for (const text of ['fecha o programa Photoshop', 'fecha a janela do Excel', 'abre a planilha de custos', 'apaga o arquivo rascunho.txt']) expect([text, sure(text)]).toEqual([text, true])
    for (const text of ['fecha o caixa', 'abre o Spotify', 'fecha o jogo']) expect([text, sure(text)]).toEqual([text, false])
    expect(short(talk('tem algum pdf de contrato nos meus documentos?'))).toEqual(['procurar_arquivos nome=contrato formato=pdf pasta=documentos'])
    expect(short(talk('tem alguma planilha de custos no computador?'))).toEqual(['procurar_arquivos nome=custos formato=planilha'])
    for (const text of ['tem algum documento de abertura de empresa?', 'tem vídeo de treino que ajuda?']) expect([text, short(talk(text))]).toEqual([text, null])
  })

  test('o que ele ainda não faz é dito, e não fingido', () => {
    const what = (text: string) => {
      const step = quick(text)?.[0]
      return step?.tool === 'ainda_nao' ? step.args.o_que : null
    }
    const wrong = (kind: string | null, phrases: string[]) => phrases.map((p) => [p, what(p)]).filter(([, got]) => got !== kind)
    expect(wrong('agenda', ['adiciona na minha agenda dentista sexta às 15h', 'marca uma reunião com o João amanhã', 'o que tem na minha agenda hoje?', 'quais são meus compromissos de hoje?', 'cancela a consulta de sexta'])).toEqual([])
    expect(wrong('mensagem', ['manda um e-mail pro João', 'manda mensagem pra minha mãe dizendo que eu vou atrasar', 'avisa a Maria que eu vou atrasar', 'liga pro João', 'liga pra minha mãe', 'manda bom dia no whatsapp pro Pedro'])).toEqual([])
    expect(wrong('casa', ['acende a luz da sala', 'apaga as luzes', 'liga a TV', 'fecha a torneira', 'liga o ar condicionado'])).toEqual([])
    expect(wrong('compra', ['compra pão', 'pede uma pizza', 'chama um uber', 'paga a conta de luz', 'faz um pix de 50 reais pro João', 'reserva uma mesa pra dois'])).toEqual([])
    expect(wrong('emergencia', ['chama uma ambulância', 'liga pro SAMU', 'liga para a polícia', 'chama os bombeiros'])).toEqual([])
    expect(
      wrong(null, [
        'comprar ou alugar um apartamento?',
        'compra de imóveis compensa?',
        'pagar à vista ou parcelado?',
        'me lembra o nome da capital da Austrália',
        'o que você acha da agenda do governo?',
        'liga o wi-fi',
        'liga a música',
        'abre a calculadora',
        'fecha a janela',
        'cancela o desligamento',
        'aumenta o volume',
        'diz pra mim que horas são',
        'me chama de chefe',
        'escreve um e-mail pedindo desculpa ao cliente',
        'como eu marco uma consulta no SUS?',
        'abre o Google Agenda',
        'abre o WhatsApp',
        'abre o relógio',
      ]),
    ).toEqual([])
    // Numa conversa, a mesma frase é sobre a ideia.
    for (const text of ['marca uma reunião com o sócio', 'compra pão', 'liga pro João']) expect([text, short(talk(text))]).toEqual([text, null])
  })

  test('agradecer e se despedir têm resposta pronta', () => {
    const which = (text: string) => {
      const steps = quick(text)
      return steps?.length === 1 && steps[0]?.tool === 'cortesia' ? steps[0].args.qual : null
    }
    const rows: [string, string | null][] = [
      ['valeu', 'obrigado'],
      ['Valeu, Jarvis!', 'obrigado'],
      ['muito obrigado!', 'obrigado'],
      ['Obrigada, Jarvis.', 'obrigado'],
      ['tá bom, obrigado', 'obrigado'],
      ['era só isso, valeu mesmo', 'obrigado'],
      ['não, obrigado', 'dispensa'],
      ['tchau', 'tchau'],
      ['valeu, até amanhã!', 'tchau'],
      ['ok', null],
      ['não', null],
      ['só isso', null],
      ['obrigado por quê?', null],
      ['falou com o João?', null],
      ['valeu a pena?', null],
    ]
    expect(rows.map(([text]) => [text, which(text)])).toEqual(rows)
    expect(short(quick('valeu, abre a calculadora'))).toEqual(short(quick('abre a calculadora')))
    // Numa conversa sobre a ideia, quem responde é o modelo.
    expect(talk('valeu')).toBeNull()
  })

  test('um pedido rápido só leva ferramentas quando é para fazer algo no computador', () => {
    const wrong = (phrases: string[], expected: boolean) => phrases.filter((p) => asksForTools(p) !== expected)
    expect(
      wrong(
        [
          'qual é a capital da Austrália?',
          'quanto é 15% de 240?',
          'como se diz bom dia em inglês?',
          'o que você acha de vender bolo pela internet?',
          'tô cansado hoje',
          'o que é bitcoin?',
          'escreve um poema curto sobre café',
          'como eu começo um negócio?',
          'qual a melhor forma de guardar dinheiro?',
          'como faço pra mandar um currículo bom?',
          'me conta uma piada',
          'obrigado',
        ],
        false,
      ),
    ).toEqual([])
    expect(
      wrong(
        [
          'tem algum pdf de contrato nos meus documentos?',
          'cria uma nota na área de trabalho com pão, leite e ovos',
          'o que tá escrito aqui na minha tela?',
          'coloca uma música calma',
          'manda um e-mail pro João',
          'procura o arquivo do orçamento',
          'você pode fechar as janelas que eu não uso?',
        ],
        true,
      ),
    ).toEqual([])
    // A resposta a uma pergunta dele completa o pedido de antes.
    expect(asksForTools('sim, o mais novo')).toBe(false)
    expect(asksForTools('sim, o mais novo', 'Achei dois contratos. Quer que eu abra algum?')).toBe(true)
    expect(asksForTools('sim', 'Qual é o seu maior receio?')).toBe(false)
  })

  test('o nome escolhido também é tirado do começo', () => {
    expect(short(parseOrders('Oi Sexta-feira, abre o Word', { quick: true, assistantName: 'Sexta-feira' }))).toEqual(['abrir alvo=Word'])
  })

  test('sabe quando a conversa pede algo no computador', () => {
    for (const text of ['resume o pdf do contrato que está em Downloads', 'olha a pasta do projeto', 'o que tem na minha tela?', 'leia o arquivo plano.md']) expect(asksForComputer(text)).toBe(true)
    for (const text of ['quero abrir uma cafeteria', 'qual o maior risco?', 'vejo dois caminhos', 'documentos legais para abrir empresa']) expect(asksForComputer(text)).toBe(false)
  })
})

describe('nomes', () => {
  const programs = ['Spotify', 'Google Chrome', 'Microsoft Edge', 'Visual Studio Code', 'Word', 'WordPad', 'Desinstalar Spotify', 'Bloco de Notas'].map((name) => ({ name, id: name }))
  const best = (said: string) => matchProgram(said, programs)

  test.each([
    ['spotify', 'Spotify'],
    ['ispotifai', 'Spotify'],
    ['crome', 'Google Chrome'],
    ['vs code', 'Visual Studio Code'],
    ['word', 'Word'],
    ['bloco de notas', 'Bloco de Notas'],
    ['edge', 'Microsoft Edge'],
    ['seu tifi', 'Spotify'],
  ])('%s é %s', (said, name) => {
    expect(best(said)?.program.name).toBe(name)
    expect(best(said)?.score).toBeGreaterThanOrEqual(SURE)
  })

  test('o que não existe não vira outro programa', () => {
    for (const said of ['photoshop', 'caixa', 'loja', 'contrato']) expect(best(said)?.score ?? 0).toBeLessThan(SURE)
    expect(best('desinstalar spotify')?.program.name).toBe('Desinstalar Spotify')
  })

  test('só o nome do assistente, escrito como o reconhecimento de fala ouve', () => {
    for (const said of ['Jarvis.', 'Jarvis?', 'Cheves.', 'Javis', 'Jervich.', 'Ei, Jarvis.', 'Fala, Jeffes.', 'Oi, Jarvis!']) expect([said, isJustName(said, 'JARVIS')]).toEqual([said, true])
    for (const said of ['Já fiz.', 'Já vi.', 'Travis é cantor', 'Jarvis, que horas são?', 'Já vou', 'sim', 'pode', 'Jaqueline', '']) expect([said, isJustName(said, 'JARVIS')]).toEqual([said, false])
    expect(isJustName('sexta-feira', 'Sexta-Feira')).toBe(true)
    expect(isJustName('sexta', 'Sexta-Feira')).toBe(false)
    expect(isJustName('mas', 'Max')).toBe(false)
    expect(isJustName('ei, max', 'Max')).toBe(true)
  })

  test('o reconhecimento de fala escreve de ouvido, e o nome ainda é achado', () => {
    for (const [said, name] of [['os potifi', 'Spotify'], ['os botifi', 'Spotify'], ['o wats ap', 'WhatsApp'], ['o êxel', 'Excel'], ['o uorde', 'Word'], ['a calculadura', 'Calculadora']] as const) {
      expect(misheard(said, name)).not.toBeNull()
    }
    for (const [said, name] of [['o teste', 'Audacity'], ['o contrato', 'Discord'], ['a pasta', 'OBS Studio'], ['o som', 'Zoom'], ['o relatório', 'Relógio']] as const) {
      expect(misheard(said, name)).toBeNull()
    }
  })

  test('tirar acento não muda as posições', () => {
    const said = 'Ação às 10h: “Pão de Açúcar”'
    expect(fold(said)).toHaveLength(said.length)
    expect(fold(said)).toBe('acao as 10h: “pao de acucar”')
    expect(likeness('pao de acucar', 'Pão de Açúcar')).toBe(100)
  })

  test('números falados', () => {
    const cases: [string, number | null][] = [['40%', 40], ['quarenta e cinco por cento', 45], ['metade', 50], ['máximo', 100], ['mínimo', 0], ['quinze', 15], ['300', 100], ['muito', null]]
    for (const [said, value] of cases) expect(percent(said)).toBe(value)
  })

  test('endereços: só http e https, e nada que engane', () => {
    expect(siteAddress('youtube.com')?.href).toBe('https://youtube.com/')
    expect(siteAddress('http://exemplo.com/a?b=1')?.href).toBe('http://exemplo.com/a?b=1')
    for (const bad of ['file:///C:/x', 'javascript:alert(1)', 'ms-settings:privacy', 'https://banco.com@outro.com', 'contrato.pdf', 'uma frase.com espaço', 'search-ms:query=x']) expect(siteAddress(bad)).toBeNull()
    expect(siteNamed('Mercado Livre')).toContain('mercadolivre')
    expect(searchAddress('a&b=c', 'google').search).toBe('?q=a%26b%3Dc')
  })

  test('teclas e atalhos', () => {
    expect(keyCombo('Control C')).toBe('ctrl+c')
    expect(keyCombo('ctrl + shift + t')).toBe('ctrl+shift+t')
    expect(keyCombo('seta para baixo')).toBe('baixo')
    expect(keyCombo('qualquer coisa')).toBeNull()
    expect(normalizeHotkey('alt+ctrl+j')).toBe('Ctrl+Alt+J')
    expect(normalizeHotkey('f9')).toBe('F9')
    for (const bad of ['j', 'shift+a', 'ctrl', 'ctrl+a+b', 'nada']) expect(normalizeHotkey(bad)).toBeNull()
  })
})
