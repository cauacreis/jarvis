# Prepara este computador para o JARVIS. Rode de novo sempre que atualizar o código.
#   1. confere o Bun e o Ollama, e avisa se falta o uv, que a voz usa
#   2. liga no Ollama o flash attention e o cache de contexto em 8 bits (vale para todo o Ollama)
#   3. instala as dependências e monta a interface
#   4. cria o atalho JARVIS na área de trabalho

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot

function Write-Passo([string]$texto) {
  Write-Host ''
  Write-Host $texto -ForegroundColor Yellow
}

function Stop-Instalacao([string]$texto) {
  Write-Host $texto -ForegroundColor Red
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

# 1. Pré-requisitos
Write-Passo 'Conferindo o Bun e o Ollama'
$bun = Find-Bun
if (-not $bun) { Stop-Instalacao 'Falta o Bun. Instale com "winget install Oven-sh.Bun", abra um terminal novo e rode este script de novo.' }

$ollamaApp = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe'
if (-not (Get-Command ollama -ErrorAction SilentlyContinue) -and -not (Test-Path $ollamaApp)) {
  Stop-Instalacao 'Falta o Ollama. Instale com "winget install Ollama.Ollama" e rode este script de novo.'
}
Write-Host "Bun $(& $bun --version)"

# O Ollama precisa ouvir só esta máquina: com OLLAMA_HOST aberto, outra máquina da rede conversaria com ele.
foreach ($escopo in 'User', 'Machine') {
  $hostOllama = [Environment]::GetEnvironmentVariable('OLLAMA_HOST', $escopo)
  if ($hostOllama -and $hostOllama -notmatch '^(https?://)?(127\.0\.0\.1|localhost)(:\d+)?/?$') {
    Write-Host "Atenção: OLLAMA_HOST está como '$hostOllama'. Isso deixa o Ollama aberto para a rede; o JARVIS espera 127.0.0.1." -ForegroundColor Red
  }
}

# A voz precisa do uv. Sem ele o resto funciona, então só avisa.
$uvLocais = @((Join-Path $HOME '.local\bin\uv.exe'), (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\uv.exe'))
$pythons = Join-Path $env:LOCALAPPDATA 'Programs\Python'
if (Test-Path $pythons) {
  $uvLocais += Get-ChildItem $pythons -Directory | ForEach-Object { Join-Path $_.FullName 'Scripts\uv.exe' }
}
if (-not (Get-Command uv -ErrorAction SilentlyContinue) -and -not ($uvLocais | Where-Object { Test-Path $_ })) {
  Write-Host 'Para conversar por voz falta o uv. Instale com "winget install astral-sh.uv" e depois instale a voz em Ajustes > Voz.' -ForegroundColor Yellow
}

# 2. Ajustes do Ollama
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
  if (Test-Path $ollamaApp) {
    Start-Process -FilePath $ollamaApp
  } else {
    Start-Process -FilePath 'ollama' -ArgumentList 'serve' -WindowStyle Hidden
  }
} else {
  Write-Host 'Já estava ajustado.'
}

# 3. Dependências e interface
Write-Passo 'Instalando as dependências e montando a interface'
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

# 4. Atalho
Write-Passo 'Criando o atalho JARVIS na área de trabalho'
$areaDeTrabalho = [Environment]::GetFolderPath('Desktop')
$shell = New-Object -ComObject WScript.Shell
$atalho = $shell.CreateShortcut((Join-Path $areaDeTrabalho 'JARVIS.lnk'))
$atalho.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$atalho.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $PSScriptRoot 'jarvis.ps1')`""
$atalho.WorkingDirectory = $raiz
$atalho.IconLocation = Join-Path $raiz 'public\icone.ico'
$atalho.Description = 'Abre o JARVIS'
$atalho.WindowStyle = 7
$atalho.Save()

Write-Passo 'Pronto. Abra o JARVIS pelo atalho na área de trabalho.'
