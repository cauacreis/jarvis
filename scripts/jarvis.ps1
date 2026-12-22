# Abre o JARVIS: garante que o Ollama e o servidor estejam rodando e abre a janela.
# Na primeira vez, e depois de cada atualização do código, antes chama o instalador
# numa janela à vista. O JARVIS.cmd e o atalho da área de trabalho chamam este script.
#   -SoServidor  sobe tudo, mas não abre a janela
param([switch]$SoServidor)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'comum.ps1')
. (Join-Path $PSScriptRoot 'atalhos.ps1')
$porta = if ($env:JARVIS_PORT) { $env:JARVIS_PORT } else { '7700' }
$endereco = "http://127.0.0.1:$porta"
$dados = if ($env:JARVIS_DATA_DIR) { $env:JARVIS_DATA_DIR } else { Join-Path $raiz 'data' }

function Test-Endereco([string]$url) {
  try {
    Invoke-RestMethod -Uri $url -TimeoutSec 2 | Out-Null
    return $true
  } catch {
    return $false
  }
}

function Wait-Endereco([string]$url, [int]$segundos) {
  $limite = (Get-Date).AddSeconds($segundos)
  while ((Get-Date) -lt $limite) {
    if (Test-Endereco $url) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

# O script roda escondido: erro precisa aparecer numa janela.
function Show-Erro([string]$texto) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($texto, 'JARVIS', 'OK', 'Error') | Out-Null
  exit 1
}

# 0. Instalação, na primeira vez e quando o código mudou. O instalador mostra o
# próprio erro e espera um Enter; aqui só para.
Update-Caminho
if (Test-PrecisaInstalar $raiz) {
  $instalador = Join-Path $PSScriptRoot 'instalar.ps1'
  $processo = Start-Process -FilePath 'powershell.exe' -PassThru -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$instalador`"", '-DoLancador'
  )
  # Sem ler o Handle agora, o ExitCode volta vazio no fim.
  $null = $processo.Handle
  $processo.WaitForExit()
  if ($processo.ExitCode -ne 0) { exit 1 }
  Update-Caminho
}

$bun = Find-Bun
if (-not $bun) { Show-Erro 'Não achei o Bun neste computador. Abra o JARVIS.cmd de novo para instalar.' }

# 1. Ollama. Se não abrir, o JARVIS abre assim mesmo e avisa na tela.
if (-not (Test-Endereco 'http://127.0.0.1:11434/api/version')) {
  Start-Ollama
  Wait-Endereco 'http://127.0.0.1:11434/api/version' 20 | Out-Null
}

# 2. Servidor do JARVIS, se ainda não estiver no ar.
if (-not (Test-Endereco "$endereco/api/health")) {
  New-Item -ItemType Directory -Force -Path $dados | Out-Null
  Start-Process -FilePath $bun -ArgumentList 'server/main.ts' -WorkingDirectory $raiz -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $dados 'jarvis.log') -RedirectStandardError (Join-Path $dados 'jarvis-erros.log')
  if (-not (Wait-Endereco "$endereco/api/health" 30)) {
    Show-Erro "O JARVIS não abriu. O motivo deve estar em $(Join-Path $dados 'jarvis-erros.log')."
  }
}

if ($SoServidor) { exit 0 }

# 3. Janela própria no Edge, sem abas nem barra de endereço. Sem Edge, o navegador padrão.
$edge = @(
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) {
  Start-Process $endereco
  exit 0
}
Start-Process -FilePath $edge -ArgumentList "--app=$endereco"

# 4. Barra de tarefas. O JARVIS já abriu: daqui para a frente, um erro não atrapalha ninguém.
try {
  $nome = (Invoke-RestMethod -Uri "$endereco/api/settings" -TimeoutSec 5).assistantName
  $identificada = Set-IdentidadeDaJanela $raiz @('JARVIS', $nome)
  $escolhas = Read-Escolhas $dados
  if ($identificada -and $escolhas -and $escolhas.avisarBarra) {
    $escolhas.avisarBarra = $false
    Save-Escolhas $dados $escolhas
    $aviso = 'Para deixar o JARVIS na barra de tarefas, clique com o botão direito no ícone dele, lá embaixo, e escolha "Fixar na barra de tarefas".'
    # 64 é o ícone de informação; 262144 mantém o aviso na frente da janela do JARVIS.
    (New-Object -ComObject WScript.Shell).Popup($aviso, 0, 'JARVIS', 64 + 262144) | Out-Null
  }
} catch {}
