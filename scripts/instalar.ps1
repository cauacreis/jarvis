# Instala o JARVIS neste computador e baixa tudo o que ele precisa.
# O JARVIS.cmd chama este script sozinho na primeira vez e depois de cada atualização
# do código. Também dá para rodar direto.
#   1. instala pelo winget o que faltar: Bun, Ollama e uv (o uv instala a voz)
#   2. liga no Ollama o flash attention e o cache de contexto em 8 bits (vale para todo o Ollama)
#   3. instala as dependências e monta a interface
#   4. instala a voz: programas, voz sintetizada e reconhecimento de fala (cerca de 1,1 GB)
#   5. cria o atalho JARVIS na área de trabalho
# Opções: -SemVoz pula a voz; -SemAtalho não cria o atalho; -ManterOllama não mexe nas
# variáveis do Ollama. As variáveis JARVIS_SEM_VOZ, JARVIS_SEM_ATALHO e JARVIS_MANTER_OLLAMA
# valendo 1 fazem o mesmo, inclusive quando o JARVIS.cmd chama o instalador.
param([switch]$SemVoz, [switch]$SemAtalho, [switch]$ManterOllama, [switch]$DoLancador)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'comum.ps1')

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

# 1. Programas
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

# 2. Ollama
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
# A marca diz ao JARVIS.cmd que esta versão do código já está instalada.
Set-Content -LiteralPath (Join-Path $raiz 'node_modules\.jarvis-instalacao') -Value (Get-AssinaturaInstalacao $raiz) -Encoding ASCII

# 4. Voz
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

# 5. Atalho
if (-not $SemAtalho) {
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
}

if ($DoLancador) {
  Write-Passo 'Pronto. Abrindo o JARVIS.'
  Start-Sleep -Seconds 2
} else {
  Write-Passo 'Pronto. Abra o JARVIS pelo atalho na área de trabalho ou pelo JARVIS.cmd.'
}
exit 0
