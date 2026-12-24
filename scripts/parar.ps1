# Desliga o JARVIS: o programa da bandeja e o servidor. O Ollama continua rodando.
# Use antes de atualizar o código; o instalador já chama este script.
#   -SoServidor  deixa o programa da bandeja aberto; é ele que usa, ao sair
param([switch]$SoServidor)

$raiz = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'comum.ps1')
# Primeiro o programa: aberto, ele religaria o servidor em seguida.
if (-not $SoServidor -and (Stop-ProgramaJarvis $raiz)) { Write-Host 'Programa da bandeja fechado.' }

$porta = if ($env:JARVIS_PORT) { [int]$env:JARVIS_PORT } else { 7700 }
$donos = Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique

if (-not $donos) {
  Write-Host 'O JARVIS já estava desligado.'
  exit 0
}

foreach ($id in $donos) {
  $processo = Get-Process -Id $id -ErrorAction SilentlyContinue
  # Só desliga o próprio servidor: outro programa na mesma porta fica onde está.
  if ($processo -and $processo.ProcessName -eq 'bun') {
    Stop-Process -Id $id -Force
    Write-Host "JARVIS desligado (processo $id)."
  } elseif ($processo) {
    Write-Host "A porta $porta está com outro programa ($($processo.ProcessName)); não mexi nele."
  }
}
