# Funções que o lançador (jarvis.ps1) e o instalador (instalar.ps1) usam.

# Programa instalado agora pelo winget só entra no PATH de processos novos.
# Junta ao PATH desta janela o que está registrado para a máquina e para o usuário.
function Update-Caminho {
  $partes = @($env:Path -split ';') +
    @([Environment]::GetEnvironmentVariable('Path', 'Machine') -split ';') +
    @([Environment]::GetEnvironmentVariable('Path', 'User') -split ';')
  $env:Path = (@($partes | Where-Object { $_ } | Select-Object -Unique) -join ';')
}

# O primeiro que existe: o que está no PATH ou um dos lugares onde os instaladores costumam pôr o programa.
function Find-Programa([string]$nome, [string[]]$lugares) {
  $noCaminho = @(Get-Command "$nome.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
  foreach ($caminho in ($noCaminho + $lugares)) {
    if ($caminho -and (Test-Path -LiteralPath $caminho)) { return $caminho }
  }
  return $null
}

# O Bun instalado pelo npm deixa no PATH só atalhos (bun.cmd, bun.ps1); o servidor
# precisa do bun.exe de verdade para rodar escondido.
function Find-Bun {
  Find-Programa 'bun' @(
    (Join-Path $env:USERPROFILE '.bun\bin\bun.exe'),
    (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\bun.exe'),
    (Join-Path $env:APPDATA 'npm\node_modules\bun\bin\bun.exe')
  )
}

function Find-Ollama {
  Find-Programa 'ollama' @(
    (Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'),
    (Join-Path $env:ProgramFiles 'Ollama\ollama.exe')
  )
}

# Liga o Ollama: o app da bandeja quando existe, senão o servidor dele, escondido.
function Start-Ollama {
  $app = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe'
  if (Test-Path -LiteralPath $app) {
    Start-Process -FilePath $app
    return
  }
  $exe = Find-Ollama
  if ($exe) { Start-Process -FilePath $exe -ArgumentList 'serve' -WindowStyle Hidden }
}

# O uv instala a voz. Os mesmos lugares que o servidor confere (server/voz/instalar.ts).
function Find-Uv {
  $lugares = @(
    (Join-Path $env:USERPROFILE '.local\bin\uv.exe'),
    (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\uv.exe'),
    (Join-Path $env:USERPROFILE '.cargo\bin\uv.exe')
  )
  foreach ($base in @((Join-Path $env:LOCALAPPDATA 'Programs\Python'), (Join-Path $env:APPDATA 'Python'))) {
    if (Test-Path -LiteralPath $base) {
      $lugares += @(Get-ChildItem -LiteralPath $base -Directory -ErrorAction SilentlyContinue |
        ForEach-Object { Join-Path $_.FullName 'Scripts\uv.exe' })
    }
  }
  Find-Programa 'uv' $lugares
}

# O programa que fica na bandeja do Windows (código em windows\).
function Get-ProgramaJarvis([string]$raiz) {
  Join-Path $raiz 'programa\JARVIS.exe'
}

# Monta o programa da bandeja com o compilador que já vem no Windows. Devolve se deu certo:
# sem ele, o JARVIS abre só na janela, como antes.
function New-ProgramaJarvis([string]$raiz) {
  $net = [Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
  $csc = Join-Path $net 'csc.exe'
  if (-not (Test-Path -LiteralPath $csc)) { return $false }
  $exe = Get-ProgramaJarvis $raiz
  $novo = Join-Path $raiz 'programa\JARVIS.novo.exe'
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $exe) | Out-Null
  $partes = 'System', 'System.Core', 'System.Drawing', 'System.Windows.Forms', 'System.Web.Extensions', 'System.Xaml', 'System.Xml', 'System.IO.Compression', 'Microsoft.CSharp',
    'PresentationCore', 'PresentationFramework', 'WindowsBase', 'UIAutomationClient', 'UIAutomationTypes',
    'System.Runtime'
  $opcoes = @('/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', "/out:$novo",
    "/win32icon:$(Join-Path $raiz 'public\icone.ico')", "/win32manifest:$(Join-Path $raiz 'windows\JARVIS.manifest')",
    "/lib:$($net.TrimEnd('\')),$(Join-Path $net 'WPF')")
  $opcoes += $partes | ForEach-Object { "/r:$_.dll" }
  # A câmera, a leitura de texto em imagens e quem roda os reconhecedores de gestos são do próprio Windows (10 em diante).
  $opcoes += 'Foundation', 'AI', 'Media', 'Graphics', 'Storage', 'Globalization', 'Devices' | ForEach-Object { "/r:$(Join-Path $env:SystemRoot "System32\WinMetadata\Windows.$_.winmd")" }
  $opcoes += Get-ChildItem -LiteralPath (Join-Path $raiz 'windows') -Filter '*.cs' | ForEach-Object { $_.FullName }
  & $csc $opcoes | Out-Host
  if ($LASTEXITCODE -ne 0) { return $false }
  # Quem chama já fechou o programa: o Windows não deixa trocar um exe em uso.
  Move-Item -LiteralPath $novo -Destination $exe -Force
  return $true
}

# Fecha o programa da bandeja, que desliga o servidor junto. Devolve se ele estava aberto.
function Stop-ProgramaJarvis([string]$raiz) {
  $exe = Get-ProgramaJarvis $raiz
  if (-not (Test-Path -LiteralPath $exe)) { return $false }
  $aberto = { @(Get-Process -Name 'JARVIS' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) }
  if ((& $aberto).Count -eq 0) { return $false }
  Start-Process -FilePath $exe -ArgumentList '--sair' -Wait
  for ($i = 0; $i -lt 60 -and (& $aberto).Count -gt 0; $i++) { Start-Sleep -Milliseconds 300 }
  & $aberto | Stop-Process -Force -ErrorAction SilentlyContinue
  return $true
}

# Muda quando mudam as dependências, a voz ou o código. Aí o JARVIS.cmd instala de novo.
function Get-AssinaturaInstalacao([string]$raiz) {
  $travas = @('package.json', 'bun.lock', 'voz\pyproject.toml', 'voz\uv.lock') |
    ForEach-Object { Join-Path $raiz $_ } | Where-Object { Test-Path -LiteralPath $_ } |
    ForEach-Object { (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash }
  $codigo = @(@('server', 'shared', 'src', 'public', 'scripts', 'windows') |
    ForEach-Object { Join-Path $raiz $_ } | Where-Object { Test-Path -LiteralPath $_ } |
    ForEach-Object { Get-ChildItem -LiteralPath $_ -Recurse -File })
  $codigo += @(@('index.html', 'vite.config.ts', 'voz\servico.py') |
    ForEach-Object { Join-Path $raiz $_ } | Where-Object { Test-Path -LiteralPath $_ } |
    ForEach-Object { Get-Item -LiteralPath $_ })
  $ultimo = ($codigo | ForEach-Object { $_.LastWriteTimeUtc.Ticks } | Measure-Object -Maximum).Maximum
  return (@($travas) + @($codigo.Count, $ultimo)) -join '|'
}

# O JARVIS.cmd instala quando falta programa, dependência ou interface, ou quando o código mudou.
function Test-PrecisaInstalar([string]$raiz) {
  if (-not (Find-Bun) -or -not (Find-Ollama)) { return $true }
  if (-not (Test-Path -LiteralPath (Join-Path $raiz 'dist\index.html'))) { return $true }
  $marca = Join-Path $raiz 'node_modules\.jarvis-instalacao'
  if (-not (Test-Path -LiteralPath $marca)) { return $true }
  return (Get-Content -LiteralPath $marca -Raw).Trim() -ne (Get-AssinaturaInstalacao $raiz)
}
