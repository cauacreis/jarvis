# Onde o JARVIS aparece no Windows: área de trabalho, menu Iniciar e barra de tarefas.

# A mesma identidade no atalho, na janela e no pedido de fixar. É por ela que o Windows
# sabe que são o mesmo programa e junta tudo num ícone só na barra de tarefas.
$IdentidadeJarvis = 'JARVIS.Local'

function Import-Barra {
  if ('JarvisBarra' -as [type]) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class JarvisBarra {
  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  struct Chave { public Guid Formato; public uint Id; }
  [StructLayout(LayoutKind.Sequential)]
  struct Valor { public ushort Tipo; public ushort R1, R2, R3; public IntPtr P; public IntPtr Q; }

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    void GetCount(out uint n);
    void GetAt(uint i, out Chave k);
    void GetValue(ref Chave k, out Valor v);
    void SetValue(ref Chave k, ref Valor v);
    void Commit();
  }

  [DllImport("shell32.dll")]
  static extern int SHGetPropertyStoreForWindow(IntPtr janela, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore s);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHGetPropertyStoreFromParsingName(string caminho, IntPtr contexto, uint modo, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore s);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SetCurrentProcessExplicitAppUserModelID(string id);
  [DllImport("ole32.dll")]
  static extern int PropVariantClear(ref Valor v);
  delegate bool Visita(IntPtr janela, IntPtr extra);
  [DllImport("user32.dll")]
  static extern bool EnumWindows(Visita visita, IntPtr extra);
  [DllImport("user32.dll")]
  static extern bool IsWindowVisible(IntPtr janela);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetWindowText(IntPtr janela, StringBuilder texto, int max);
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  // Propriedades System.AppUserModel.*
  const uint Reabrir = 2, Icone = 3, Nome = 4, Identidade = 5;
  static Chave Prop(uint id) { return new Chave { Formato = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = id }; }

  static string Ler(IPropertyStore s, uint id) {
    var k = Prop(id);
    Valor v;
    s.GetValue(ref k, out v);
    var texto = v.Tipo == 31 ? Marshal.PtrToStringUni(v.P) : "";
    PropVariantClear(ref v);
    return texto;
  }

  static void Gravar(IPropertyStore s, uint id, string texto) {
    var k = Prop(id);
    var v = new Valor { Tipo = 31, P = Marshal.StringToCoTaskMemUni(texto) };
    try { s.SetValue(ref k, ref v); } finally { PropVariantClear(ref v); }
  }

  public static void IdentificarProcesso(string id) {
    Marshal.ThrowExceptionForHR(SetCurrentProcessExplicitAppUserModelID(id));
  }

  public static void IdentificarAtalho(string caminho, string id) {
    var iid = typeof(IPropertyStore).GUID;
    IPropertyStore s;
    Marshal.ThrowExceptionForHR(SHGetPropertyStoreFromParsingName(caminho, IntPtr.Zero, 2, ref iid, out s));
    try { Gravar(s, Identidade, id); s.Commit(); } finally { Marshal.ReleaseComObject(s); }
  }

  public static string IdDoAtalho(string caminho) {
    var iid = typeof(IPropertyStore).GUID;
    IPropertyStore s;
    Marshal.ThrowExceptionForHR(SHGetPropertyStoreFromParsingName(caminho, IntPtr.Zero, 0, ref iid, out s));
    try { return Ler(s, Identidade); } finally { Marshal.ReleaseComObject(s); }
  }

  // O Edge chama a janela do app de "MSEdge.127.0.0.1_/", sem a porta. O título separa o
  // JARVIS de outro programa local aberto do mesmo jeito. Só conta a janela que ainda está
  // com o nome do Edge: com outra do JARVIS já aberta, é preciso esperar a nova aparecer.
  public static int IdentificarJanelas(string[] titulos, string id, string reabrir, string icone, string nome) {
    var achadas = 0;
    EnumWindows((janela, extra) => {
      if (!IsWindowVisible(janela)) return true;
      var titulo = new StringBuilder(256);
      GetWindowText(janela, titulo, titulo.Capacity);
      if (Array.IndexOf(titulos, titulo.ToString()) < 0) return true;
      var iid = typeof(IPropertyStore).GUID;
      IPropertyStore s;
      if (SHGetPropertyStoreForWindow(janela, ref iid, out s) != 0) return true;
      try {
        var atual = Ler(s, Identidade);
        if (atual.IndexOf(".127.0.0.1_/", StringComparison.Ordinal) < 0) return true;
        Gravar(s, Reabrir, reabrir);
        Gravar(s, Nome, nome);
        Gravar(s, Icone, icone);
        Gravar(s, Identidade, id);
        s.Commit();
        achadas++;
      } catch (COMException) {
      } finally {
        Marshal.ReleaseComObject(s);
      }
      return true;
    }, IntPtr.Zero);
    return achadas;
  }
}
'@
}

# O que a pessoa respondeu na instalação, para não perguntar de novo a cada atualização.
function Read-Escolhas([string]$dados) {
  $arquivo = Join-Path $dados 'instalacao.json'
  if (-not (Test-Path -LiteralPath $arquivo)) { return $null }
  try { return Get-Content -LiteralPath $arquivo -Raw | ConvertFrom-Json } catch { return $null }
}

function Save-Escolhas([string]$dados, $escolhas) {
  New-Item -ItemType Directory -Force -Path $dados | Out-Null
  $escolhas | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dados 'instalacao.json') -Encoding ASCII
}

function Get-ComandoJarvis([string]$raiz) {
  @{
    Programa   = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    Argumentos = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $raiz 'scripts\jarvis.ps1')`""
    Icone      = "$(Join-Path $raiz 'public\icone.ico'),0"
  }
}

# JARVIS_PASTA_ATALHOS serve para teste: os atalhos vão para lá, e não para o Windows de quem testa.
function Get-PastaAtalhos([ValidateSet('AreaDeTrabalho', 'MenuIniciar')][string]$lugar) {
  if ($env:JARVIS_PASTA_ATALHOS) { return Join-Path $env:JARVIS_PASTA_ATALHOS $lugar }
  if ($lugar -eq 'AreaDeTrabalho') { return [Environment]::GetFolderPath('Desktop') }
  return [Environment]::GetFolderPath('Programs')
}

function New-AtalhoJarvis([string]$lugar, [string]$raiz) {
  $pasta = Get-PastaAtalhos $lugar
  New-Item -ItemType Directory -Force -Path $pasta | Out-Null
  $caminho = Join-Path $pasta 'JARVIS.lnk'
  $comando = Get-ComandoJarvis $raiz
  $atalho = (New-Object -ComObject WScript.Shell).CreateShortcut($caminho)
  $atalho.TargetPath = $comando.Programa
  $atalho.Arguments = $comando.Argumentos
  $atalho.WorkingDirectory = $raiz
  $atalho.IconLocation = $comando.Icone
  $atalho.Description = 'Abre o JARVIS'
  $atalho.WindowStyle = 7
  $atalho.Save()
  Import-Barra
  [JarvisBarra]::IdentificarAtalho($caminho, $IdentidadeJarvis)
}

# Só conta como nosso o atalho que abre o jarvis.ps1; um JARVIS.lnk de outra coisa fica em paz.
function Test-AtalhoJarvis([string]$lugar) {
  $caminho = Join-Path (Get-PastaAtalhos $lugar) 'JARVIS.lnk'
  if (-not (Test-Path -LiteralPath $caminho)) { return $false }
  return (New-Object -ComObject WScript.Shell).CreateShortcut($caminho).Arguments -like '*\scripts\jarvis.ps1*'
}

function Remove-AtalhoJarvis([string]$lugar) {
  if (Test-AtalhoJarvis $lugar) { Remove-Item -LiteralPath (Join-Path (Get-PastaAtalhos $lugar) 'JARVIS.lnk') }
}

# A janela do JARVIS é do Edge. Sem isto, fixar pelo ícone dela abriria o Edge comum, e não o JARVIS.
function Set-IdentidadeDaJanela([string]$raiz, [string[]]$titulos, [int]$segundos = 30) {
  Import-Barra
  $comando = Get-ComandoJarvis $raiz
  $limite = (Get-Date).AddSeconds($segundos)
  do {
    $achadas = [JarvisBarra]::IdentificarJanelas($titulos, $IdentidadeJarvis, "`"$($comando.Programa)`" $($comando.Argumentos)", $comando.Icone, 'JARVIS')
    if ($achadas) { return $true }
    Start-Sleep -Milliseconds 400
  } while ((Get-Date) -lt $limite)
  return $false
}

# O Windows leva alguns segundos para enxergar um atalho novo; antes disso, nega o pedido de fixar.
function Wait-ListaDeAplicativos([int]$segundos = 20) {
  $limite = (Get-Date).AddSeconds($segundos)
  do {
    $app = (New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items() |
      Where-Object { $_.Path -eq $IdentidadeJarvis } | Select-Object -First 1
    if ($app) { return $true }
    Start-Sleep -Milliseconds 700
  } while ((Get-Date) -lt $limite)
  return $false
}

function Wait-RespostaDoWindows($operacao) {
  $converter = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  $tarefa = $converter.MakeGenericMethod([bool]).Invoke($null, @($operacao))
  # Espera sem travar a janela, que precisa continuar em primeiro plano.
  while (-not $tarefa.IsCompleted) {
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 50
  }
  return $tarefa.Result
}

# Pede ao Windows para fixar o JARVIS; quem confirma é a pessoa, no aviso do próprio Windows.
# O pedido só vale com o atalho no menu Iniciar e uma janela nossa em primeiro plano.
# Devolve 'fixado', 'recusado' ou 'indisponivel' (Windows que ainda não aceita o pedido).
function Request-FixarNaBarra([string]$raiz, [switch]$SoConferir) {
  $janela = $null
  try {
    if (-not (Wait-ListaDeAplicativos)) { return 'indisponivel' }
    Import-Barra
    [JarvisBarra]::IdentificarProcesso($IdentidadeJarvis)
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Runtime.WindowsRuntime
    [void][Windows.UI.Shell.TaskbarManager, Windows.UI.Shell, ContentType = WindowsRuntime]
    [System.Windows.Forms.Application]::EnableVisualStyles()

    $janela = New-Object System.Windows.Forms.Form
    $janela.Text = 'JARVIS'
    $janela.Icon = New-Object System.Drawing.Icon (Join-Path $raiz 'public\icone.ico')
    $janela.Font = New-Object System.Drawing.Font 'Segoe UI', 10
    $janela.AutoScaleMode = 'Dpi'
    $janela.ClientSize = New-Object System.Drawing.Size 420, 96
    $janela.FormBorderStyle = 'FixedDialog'
    $janela.MaximizeBox = $false
    $janela.MinimizeBox = $false
    $janela.StartPosition = 'CenterScreen'
    $janela.TopMost = $true
    $texto = New-Object System.Windows.Forms.Label
    $texto.Text = 'O Windows vai pedir a sua confirmação para fixar o JARVIS na barra de tarefas.'
    $texto.Dock = 'Fill'
    $texto.Padding = New-Object System.Windows.Forms.Padding 20
    $texto.TextAlign = 'MiddleLeft'
    $janela.Controls.Add($texto)
    $janela.Show()
    $janela.Activate()
    foreach ($i in 1..20) {
      [System.Windows.Forms.Application]::DoEvents()
      if ([JarvisBarra]::GetForegroundWindow() -eq $janela.Handle) { break }
      Start-Sleep -Milliseconds 100
    }

    $barra = [Windows.UI.Shell.TaskbarManager]::GetDefault()
    if ($SoConferir) {
      return "suportado=$($barra.IsSupported) permitido=$($barra.IsPinningAllowed) fixado=$(Wait-RespostaDoWindows $barra.IsCurrentAppPinnedAsync()) primeiroPlano=$([JarvisBarra]::GetForegroundWindow() -eq $janela.Handle)"
    }
    if (Wait-RespostaDoWindows $barra.IsCurrentAppPinnedAsync()) { return 'fixado' }
    if (-not $barra.IsPinningAllowed) { return 'indisponivel' }
    if (Wait-RespostaDoWindows $barra.RequestPinCurrentAppAsync()) { return 'fixado' }
    return 'recusado'
  } catch {
    if ($SoConferir) { return "erro: $($_.Exception.Message)" }
    return 'indisponivel'
  } finally {
    if ($janela) { $janela.Dispose() }
  }
}
