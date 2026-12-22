# Abre o JARVIS: garante que o Ollama e o servidor estejam rodando e abre a janela.
# O atalho da área de trabalho chama este script; também dá para rodar direto.
#   -SoServidor  sobe tudo, mas não abre a janela
param([switch]$SoServidor)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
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

# O Bun instalado pelo npm deixa no PATH só atalhos (bun.cmd, bun.ps1); o servidor
# precisa do bun.exe de verdade para rodar escondido.
function Find-Bun {
  $candidatos = @(
    (Get-Command bun.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source),
    (Join-Path $env:USERPROFILE '.bun\bin\bun.exe'),
    (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\bun.exe'),
    (Join-Path $env:APPDATA 'npm\node_modules\bun\bin\bun.exe')
  )
  foreach ($caminho in $candidatos) {
    if ($caminho -and (Test-Path $caminho)) { return $caminho }
  }
  return $null
}

$bun = Find-Bun
if (-not $bun) { Show-Erro "Não achei o Bun neste computador. Rode scripts\instalar.ps1 na pasta do JARVIS." }

# 1. Ollama. Se não abrir, o JARVIS abre assim mesmo e avisa na tela.
if (-not (Test-Endereco 'http://127.0.0.1:11434/api/version')) {
  $app = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe'
  if (Test-Path $app) {
    Start-Process -FilePath $app
  } elseif (Get-Command ollama -ErrorAction SilentlyContinue) {
    Start-Process -FilePath 'ollama' -ArgumentList 'serve' -WindowStyle Hidden
  }
  Wait-Endereco 'http://127.0.0.1:11434/api/version' 20 | Out-Null
}

# 2. Servidor do JARVIS, se ainda não estiver no ar.
if (-not (Test-Endereco "$endereco/api/health")) {
  if (-not (Test-Path (Join-Path $raiz 'dist\index.html'))) {
    Push-Location $raiz
    try {
      & $bun run build | Out-Null
      if ($LASTEXITCODE -ne 0) { Show-Erro 'Não consegui montar a interface. Rode scripts\instalar.ps1 para ver o erro.' }
    } finally {
      Pop-Location
    }
  }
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
if ($edge) {
  Start-Process -FilePath $edge -ArgumentList "--app=$endereco"
} else {
  Start-Process $endereco
}
