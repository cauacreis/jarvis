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

# Muda quando mudam as dependências, a voz ou o código. Aí o JARVIS.cmd instala de novo.
function Get-AssinaturaInstalacao([string]$raiz) {
  $travas = @('package.json', 'bun.lock', 'voz\pyproject.toml', 'voz\uv.lock') |
    ForEach-Object { Join-Path $raiz $_ } | Where-Object { Test-Path -LiteralPath $_ } |
    ForEach-Object { (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash }
  $codigo = @(@('server', 'shared', 'src', 'public', 'scripts') |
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
