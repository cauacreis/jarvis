# Instala o JARVIS neste computador e baixa tudo o que ele precisa.
# O JARVIS.cmd chama este script sozinho na primeira vez e depois de cada atualização
# do código. Também dá para rodar direto.
#   1. pergunta se o JARVIS vai para a área de trabalho, para a barra de tarefas e se liga junto com o Windows
#   2. instala pelo winget o que faltar: Bun, Ollama e uv (o uv instala a voz)
#   3. liga no Ollama o flash attention e o cache de contexto em 8 bits (vale para todo o Ollama)
#   4. instala as dependências, monta a interface e o programa que fica na bandeja
#   5. instala a voz: programas, voz sintetizada e reconhecimento de fala (baixa cerca de 1,2 GB)
# Opções: -SemVoz pula a voz; -SemAtalho não pergunta nem cria atalhos; -ManterOllama não mexe
# nas variáveis do Ollama. As variáveis JARVIS_SEM_VOZ, JARVIS_SEM_ATALHO e JARVIS_MANTER_OLLAMA
# valendo 1 fazem o mesmo, inclusive quando o JARVIS.cmd chama o instalador.
param([switch]$SemVoz, [switch]$SemAtalho, [switch]$ManterOllama, [switch]$DoLancador)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'comum.ps1')
. (Join-Path $PSScriptRoot 'atalhos.ps1')
$dados = if ($env:JARVIS_DATA_DIR) { $env:JARVIS_DATA_DIR } else { Join-Path $raiz 'data' }

if ($env:JARVIS_SEM_VOZ -eq '1') { $SemVoz = $true }
if ($env:JARVIS_SEM_ATALHO -eq '1') { $SemAtalho = $true }
if ($env:JARVIS_MANTER_OLLAMA -eq '1') { $ManterOllama = $true }

function Write-Passo([string]$texto) {
  Write-Host ''
  Write-Host $texto -ForegroundColor Yellow
}

function Stop-Instalacao([string]$texto) {
  Write-Host ''
  Write-Host $texto -ForegroundColor Red
  # Aberta pelo JARVIS.cmd, a janela fecharia antes de dar para ler o erro.
  if ($DoLancador) { Read-Host 'Aperte Enter para fechar' | Out-Null }
  exit 1
}

trap {
  Stop-Instalacao "A instalação parou: $($_.Exception.Message)"
}

try {
  $Host.UI.RawUI.WindowTitle = 'Instalando o JARVIS'
  # Acentos certos no que o Bun e o uv escrevem nesta janela.
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {}

if ($DoLancador) {
  Write-Host 'Preparando o JARVIS neste computador. Na primeira vez leva alguns minutos; no fim ele abre sozinho.'
}

function Read-SimNao([string]$pergunta, [bool]$padrao) {
  $opcoes = if ($padrao) { 'S/n' } else { 's/N' }
  while ($true) {
    $resposta = "$(Read-Host "$pergunta ($opcoes)")".Trim().ToLowerInvariant()
    if (-not $resposta) { return $padrao }
    if ($resposta -in 's', 'sim') { return $true }
    if ($resposta -in 'n', 'nao', 'não') { return $false }
    Write-Host 'Responda S para sim ou N para não.'
  }
}

# 1. Onde pôr o JARVIS. Vem antes de tudo, para o resto seguir sem precisar de ninguém.
# Depois de uma atualização não pergunta de novo; rodando o instalador direto, pergunta.
$escolhas = Read-Escolhas $dados
# Fica vazio quando não é para mexer no que já está.
$ligarComWindows = $null
$perguntaInicio = 'Ligar junto com o Windows, para ele estar sempre à mão?'
# Quem pediu para não mexer no Ollama não é surpreendido por uma atualização.
if ($DoLancador -and $escolhas -and $escolhas.manterOllama) { $ManterOllama = $true }
if ($SemAtalho) {
  # Nada a fazer.
} elseif ([Console]::IsInputRedirected -or ($DoLancador -and $escolhas)) {
  # O atalho que ainda existe acompanha a pasta; o que a pessoa apagou não volta.
  foreach ($lugar in 'AreaDeTrabalho', 'MenuIniciar') {
    if (Test-AtalhoJarvis $lugar) { New-AtalhoJarvis $lugar $raiz }
  }
  # Quem instalou antes de o JARVIS ficar na bandeja responde só a pergunta nova.
  if (-not [Console]::IsInputRedirected -and $null -eq $escolhas.ligarComWindows) {
    Write-Passo 'O JARVIS agora pode ficar ligado em segundo plano. Aperte Enter para aceitar a letra maiúscula.'
    $ligarComWindows = Read-SimNao $perguntaInicio $true
    $escolhas | Add-Member -NotePropertyName ligarComWindows -NotePropertyValue $ligarComWindows -Force
    Save-Escolhas $dados $escolhas
  }
} else {
  Write-Passo 'Onde você quer o JARVIS? Aperte Enter para aceitar a letra maiúscula.'
  $naArea = Read-SimNao 'Colocar na área de trabalho?' (-not $escolhas -or $escolhas.areaDeTrabalho)
  $naBarra = Read-SimNao 'Colocar na barra de tarefas?' (-not $escolhas -or $escolhas.barraDeTarefas)
  $ligarComWindows = Read-SimNao $perguntaInicio (-not $escolhas -or $escolhas.ligarComWindows -ne $false)
  $avisarBarra = $false
  if ($naArea) {
    New-AtalhoJarvis 'AreaDeTrabalho' $raiz
    Write-Host 'Pronto na área de trabalho.'
  } else {
    Remove-AtalhoJarvis 'AreaDeTrabalho'
  }
  if ($naBarra) {
    # O Windows só fixa um programa que esteja no menu Iniciar.
    New-AtalhoJarvis 'MenuIniciar' $raiz
    Write-Host 'Pedindo ao Windows. Confirme no aviso que ele mostrar.'
    switch (Request-FixarNaBarra $raiz) {
      'fixado' { Write-Host 'Pronto na barra de tarefas.' }
      'recusado' {
        Write-Host 'Certo, fica fora da barra de tarefas.'
        $naBarra = $false
      }
      default {
        Write-Host 'Este Windows não deixa um programa se fixar sozinho. Quando o JARVIS abrir, eu mostro como fazer.'
        $avisarBarra = $true
      }
    }
  }
  if (-not $naBarra) { Remove-AtalhoJarvis 'MenuIniciar' }
  Save-Escolhas $dados ([pscustomobject]@{
      areaDeTrabalho = $naArea
      barraDeTarefas = $naBarra
      avisarBarra    = $avisarBarra
      ligarComWindows = $ligarComWindows
      manterOllama   = [bool]$ManterOllama
    })
}

# 2. Programas
Write-Passo 'Conferindo os programas que o JARVIS usa'
Update-Caminho
$programas = [ordered]@{
  'Bun'    = @{ Id = 'Oven-sh.Bun'; Achar = { Find-Bun } }
  'Ollama' = @{ Id = 'Ollama.Ollama'; Achar = { Find-Ollama } }
}
if (-not $SemVoz) { $programas['uv'] = @{ Id = 'astral-sh.uv'; Achar = { Find-Uv } } }
$faltam = @($programas.Keys | Where-Object { -not (& $programas[$_].Achar) })
foreach ($nome in $programas.Keys) {
  if ($faltam -notcontains $nome) { Write-Host "$nome já está instalado." }
}
if ($faltam.Count -gt 0) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Stop-Instalacao ("Falta instalar: $($faltam -join ', '). Este Windows não tem o winget para instalar sozinho. " +
      "Instale à mão e abra o JARVIS de novo:`n  Bun: https://bun.sh`n  Ollama: https://ollama.com/download`n  uv: https://docs.astral.sh/uv")
  }
  foreach ($nome in $faltam) {
    Write-Host "Instalando o $nome pelo winget."
    & winget install --id $programas[$nome].Id --exact --source winget --accept-package-agreements --accept-source-agreements
  }
  Update-Caminho
  $naoInstalados = @($faltam | Where-Object { -not (& $programas[$_].Achar) })
  $obrigatorios = @($naoInstalados | Where-Object { $_ -ne 'uv' })
  if ($obrigatorios.Count -gt 0) {
    Stop-Instalacao "Não consegui instalar: $($obrigatorios -join ', '). O erro do winget está acima. Instale à mão e abra o JARVIS de novo."
  }
  if ($naoInstalados -contains 'uv') {
    Write-Host 'Não consegui instalar o uv, então a voz fica para depois. O resto do JARVIS funciona.' -ForegroundColor Yellow
    $SemVoz = $true
  }
}
$bun = Find-Bun
Write-Host "Bun $(& $bun --version)"

# 3. Ollama
# O Ollama precisa ouvir só esta máquina: com OLLAMA_HOST aberto, outra máquina da rede conversaria com ele.
foreach ($escopo in 'User', 'Machine') {
  $hostOllama = [Environment]::GetEnvironmentVariable('OLLAMA_HOST', $escopo)
  if ($hostOllama -and $hostOllama -notmatch '^(https?://)?(127\.0\.0\.1|localhost)(:\d+)?/?$') {
    Write-Host "Atenção: OLLAMA_HOST está como '$hostOllama'. Isso deixa o Ollama aberto para a rede; o JARVIS espera 127.0.0.1." -ForegroundColor Red
  }
}
if ($ManterOllama) {
  Write-Passo 'Variáveis do Ollama mantidas como estavam'
} else {
  Write-Passo 'Ligando o flash attention e o cache de contexto em 8 bits no Ollama'
  $ajustes = @{ OLLAMA_FLASH_ATTENTION = '1'; OLLAMA_KV_CACHE_TYPE = 'q8_0' }
  $mudou = $false
  foreach ($nome in $ajustes.Keys) {
    if ([Environment]::GetEnvironmentVariable($nome, 'User') -ne $ajustes[$nome]) {
      [Environment]::SetEnvironmentVariable($nome, $ajustes[$nome], 'User')
      $mudou = $true
    }
    # O Ollama aberto daqui herda o ambiente deste processo.
    Set-Item -Path "Env:$nome" -Value $ajustes[$nome]
  }
  if ($mudou) {
    Write-Host 'Reiniciando o Ollama para valer o ajuste.'
    Get-Process -Name 'ollama app', 'ollama' -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Seconds 2
    Start-Ollama
  } else {
    Write-Host 'Já estava ajustado.'
  }
}

# 4. Dependências e interface
Write-Passo 'Instalando as dependências e montando a interface'
$estavaNaBandeja = Stop-ProgramaJarvis $raiz
& (Join-Path $PSScriptRoot 'parar.ps1')
Push-Location $raiz
try {
  & $bun install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) { Stop-Instalacao 'A instalação das dependências falhou. O erro está acima.' }
  & $bun run build
  if ($LASTEXITCODE -ne 0) { Stop-Instalacao 'A montagem da interface falhou. O erro está acima.' }
} finally {
  Pop-Location
}
$programa = Get-ProgramaJarvis $raiz
$montou = New-ProgramaJarvis $raiz
if (Test-Path -LiteralPath $programa) {
  if (-not $montou) { Write-Host 'Não consegui montar a versão nova do programa que fica na bandeja. A anterior continua valendo.' -ForegroundColor Yellow }
  if ($null -ne $ligarComWindows) {
    $resposta = if ($ligarComWindows) { 'sim' } else { 'nao' }
    Start-Process -FilePath $programa -ArgumentList '--inicio-com-windows', $resposta -Wait
  }
} else {
  Write-Host 'Não consegui montar o programa que fica na bandeja. O JARVIS abre assim mesmo, na janela.' -ForegroundColor Yellow
  $estavaNaBandeja = $false
}
# A marca diz ao JARVIS.cmd que esta versão do código já está instalada.
Set-Content -LiteralPath (Join-Path $raiz 'node_modules\.jarvis-instalacao') -Value (Get-AssinaturaInstalacao $raiz) -Encoding ASCII

# 5. Voz
if ($SemVoz) {
  Write-Passo 'Voz pulada. Dá para instalar depois, em Ajustes > Voz.'
} else {
  Write-Passo 'Instalando a voz: programas, voz sintetizada e reconhecimento de fala'
  Push-Location $raiz
  try {
    & $bun scripts/instalar-voz.ts
  } finally {
    Pop-Location
  }
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'O resto do JARVIS funciona sem a voz. Dá para tentar de novo em Ajustes > Voz.' -ForegroundColor Yellow
  }
}

# Estava na bandeja antes de atualizar: volta para lá, sem abrir janela.
if ($estavaNaBandeja) { Start-Process -FilePath $programa -ArgumentList '--segundo-plano' -WorkingDirectory $raiz }

if ($DoLancador) {
  Write-Passo 'Pronto. Abrindo o JARVIS.'
  Start-Sleep -Seconds 2
} else {
  Write-Passo 'Pronto. Para abrir, dê dois cliques no JARVIS.cmd ou use o atalho, se você criou um.'
}
exit 0
