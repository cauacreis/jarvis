using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

/// <summary>
/// As mãos do JARVIS: o servidor pede uma ação por linha na entrada padrão e lê a resposta na
/// saída padrão. Não há porta aberta: só quem iniciou este processo fala com ele. O que é
/// permitido, e o que precisa de confirmação, quem decide é o servidor (server/desktop/).
/// </summary>
static class Hands {
  /// <summary>Um erro que vale a pena contar à pessoa, com as palavras certas.</summary>
  public class Refusal : Exception {
    public Refusal(string message) : base(message) { }
  }

  public static int Run() {
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
    string line;
    while ((line = input.ReadLine()) != null) {
      var request = Json.Parse(line);
      if (request == null) continue;
      var answer = Json.Object("id", Json.Int(request, "id"));
      try {
        answer["ok"] = true;
        answer["dados"] = Do(Json.Text(request, "acao"), request);
      } catch (Refusal refusal) {
        answer["ok"] = false;
        answer["erro"] = refusal.Message;
      } catch (Exception error) {
        Log.Write("ação " + Json.Text(request, "acao"), error);
        answer["ok"] = false;
        answer["erro"] = "O Windows não deixou.";
      }
      output.WriteLine(Json.Write(answer));
    }
    return 0;
  }

  static object Do(string action, Dictionary<string, object> r) {
    switch (action) {
      case "pastas": return Folders();
      case "texto-do-arquivo": return DocumentText.Read(Json.Text(r, "caminho"), Json.Int(r, "max", 60000));
      case "programas": return Apps.List();
      case "abrir-programa": return Apps.Open(Json.Text(r, "programa"), Json.Text(r, "nome"));
      case "abrir": return Apps.OpenItem(Json.Text(r, "alvo"));
      case "janelas": return Desk.List();
      case "janela": return Desk.Change((IntPtr)(long)(Json.Number(r, "janela") ?? 0), Json.Text(r, "fazer"));
      case "area-de-trabalho": Keys.Press("win+d"); return null;
      case "volume": return Volume.Change(Json.Number(r, "nivel"), Json.Number(r, "mudar"), r.ContainsKey("mudo") ? (bool?)Json.Bool(r, "mudo") : null);
      case "brilho": return Brightness.Change(Json.Number(r, "nivel"), Json.Number(r, "mudar"));
      case "midia": Keys.Media(Json.Text(r, "tecla")); return null;
      case "digitar": Desk.NotMe(Native.GetForegroundWindow()); Keys.Type(Json.Text(r, "texto")); return null;
      case "teclas": Desk.NotMe(Native.GetForegroundWindow()); Keys.Press(Json.Text(r, "teclas")); return null;
      case "tela": return Screenshot(Json.Text(r, "arquivo"));
      case "foto": return Camera.Photo(Json.Int(r, "lado", 1280), Json.Int(r, "menor", 512));
      case "gesto": return GestureGlance.See();
      case "texto-da-imagem": return Camera.ReadText(Json.Text(r, "imagem"));
      case "ler-janela": return Screen.Read((IntPtr)(long)(Json.Number(r, "janela") ?? 0), Json.Int(r, "max", 160));
      case "clicar": return Screen.Click(Json.Int(r, "elemento", -1));
      case "preencher": return Screen.Fill(Json.Int(r, "elemento", -1), Json.Text(r, "texto"));
      case "lixeira": return Recycle(Json.Texts(r, "caminhos"));
      case "copiar": Clipboard.SetDataObject(Json.Text(r, "texto"), true, 5, 100); return null;
      case "copiado": return Copied();
      case "pasta-aberta": return OpenFolder();
      case "energia": Power(Json.Text(r, "fazer")); return null;
      case "estado": return State();
      default: throw new Refusal("Não sei fazer isso.");
    }
  }

  /// <summary>As pastas da pessoa onde elas estão de verdade: o OneDrive costuma levar algumas para dentro dele.</summary>
  static object Folders() {
    return Json.Object(
      "usuario", Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
      "area-de-trabalho", Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
      "documentos", Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
      "downloads", KnownFolder("374DE290-123F-4565-9164-39C4925E467B"),
      "imagens", Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
      "videos", Environment.GetFolderPath(Environment.SpecialFolder.MyVideos),
      "musicas", Environment.GetFolderPath(Environment.SpecialFolder.MyMusic),
      "inicializar", Environment.GetFolderPath(Environment.SpecialFolder.Startup));
  }

  static string KnownFolder(string id) {
    IntPtr path;
    if (SHGetKnownFolderPath(new Guid(id), 0, IntPtr.Zero, out path) != 0) return "";
    try {
      return Marshal.PtrToStringUni(path);
    } finally {
      Marshal.FreeCoTaskMem(path);
    }
  }
  [DllImport("shell32.dll")]
  static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);

  static object Screenshot(string file) {
    var area = SystemInformation.VirtualScreen;
    using (var image = new Bitmap(area.Width, area.Height)) {
      using (var g = Graphics.FromImage(image)) g.CopyFromScreen(area.Location, Point.Empty, area.Size);
      Directory.CreateDirectory(Path.GetDirectoryName(file));
      image.Save(file, ImageFormat.Png);
    }
    return Json.Object("arquivo", file, "largura", area.Width, "altura", area.Height);
  }

  /// <summary>
  /// Sempre para a Lixeira. O que não cabe nela (rede, pendrive) o Windows apagaria de vez:
  /// aí ele mesmo pergunta à pessoa antes.
  /// </summary>
  static object Recycle(List<string> paths) {
    foreach (var path in paths) if (!File.Exists(path) && !Directory.Exists(path)) throw new Refusal("Não achei " + path + ".");
    if (paths.Count == 0) throw new Refusal("Não há o que apagar.");
    var operation = new FileOperation { Function = 3, From = string.Join("\0", paths.ToArray()) + "\0\0", Flags = 0x40 | 0x10 | 0x4 | 0x4000 };
    var result = SHFileOperation(ref operation);
    if (result != 0 || operation.Aborted) throw new Refusal("O Windows não conseguiu mandar para a Lixeira. O arquivo pode estar aberto em algum programa.");
    return paths.Count;
  }

  /// <summary>O texto copiado, menos o que um gerenciador de senhas marcou para ninguém guardar.</summary>
  static string Copied() {
    var data = Clipboard.GetDataObject();
    if (data == null) return "";
    if (data.GetDataPresent("ExcludeClipboardContentFromMonitorProcessing") || data.GetDataPresent("Clipboard Viewer Ignore") || Forbids(data, "CanIncludeInClipboardHistory"))
      throw new Refusal("O programa de onde isso foi copiado marcou como secreto. Aí eu não leio.");
    return data.GetData(DataFormats.UnicodeText) as string ?? "";
  }

  /// <summary>O aviso vem com um número: zero proíbe.</summary>
  static bool Forbids(IDataObject data, string format) {
    if (!data.GetDataPresent(format)) return false;
    var value = data.GetData(format) as Stream;
    return value == null || value.ReadByte() <= 0;
  }

  /// <summary>A pasta que está aberta no Explorador, a da janela mais à frente.</summary>
  static object OpenFolder() {
    var order = new List<IntPtr>();
    Native.EnumWindows((window, extra) => {
      order.Add(window);
      return true;
    }, IntPtr.Zero);
    dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
    string best = "";
    var place = int.MaxValue;
    foreach (dynamic window in shell.Windows()) {
      try {
        var at = order.IndexOf((IntPtr)(long)window.HWND);
        if (at < 0 || at >= place) continue;
        string path = window.Document.Folder.Self.Path;
        if (!Directory.Exists(path)) continue;
        best = path;
        place = at;
      } catch (Exception) {
        // janela que não é do Explorador, ou que fechou agora
      }
    }
    return best;
  }

  /// <summary>Bateria, memória e discos, em GB. Sem bateria, o campo vem vazio.</summary>
  static object State() {
    var power = SystemInformation.PowerStatus;
    var hasBattery = (power.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) == 0 && power.BatteryLifePercent <= 1;
    var memory = new MemoryStatus { Length = (uint)Marshal.SizeOf(typeof(MemoryStatus)) };
    GlobalMemoryStatusEx(ref memory);
    var disks = new List<object>();
    foreach (var disk in DriveInfo.GetDrives()) {
      // O Google Drive aparece como se fosse um disco daqui, com o tamanho do C.
      if (disk.DriveType != DriveType.Fixed || !disk.IsReady || disk.VolumeLabel == "Google Drive") continue;
      disks.Add(Json.Object("nome", disk.Name.TrimEnd('\\'), "livre", Gigabytes((ulong)disk.AvailableFreeSpace), "total", Gigabytes((ulong)disk.TotalSize)));
    }
    return Json.Object(
      "bateria", hasBattery ? Json.Object(
        "nivel", (int)Math.Round(power.BatteryLifePercent * 100),
        "tomada", power.PowerLineStatus == PowerLineStatus.Online,
        "carregando", (power.BatteryChargeStatus & BatteryChargeStatus.Charging) != 0,
        "minutos", power.BatteryLifeRemaining > 0 ? power.BatteryLifeRemaining / 60 : 0) : null,
      "memoria", Json.Object("livre", Gigabytes(memory.FreePhysical), "total", Gigabytes(memory.TotalPhysical)),
      "discos", disks);
  }

  static double Gigabytes(ulong bytes) {
    return Math.Round(bytes / 1073741824.0, 1);
  }

  static void Power(string what) {
    var shutdown = Path.Combine(Environment.SystemDirectory, "shutdown.exe");
    if (what == "bloquear") {
      if (!LockWorkStation()) throw new Refusal("O Windows não deixou bloquear.");
    } else if (what == "suspender") {
      System.Windows.Forms.Application.SetSuspendState(PowerState.Suspend, false, false);
    } else if (what == "desligar" || what == "reiniciar") {
      // Meio minuto para a pessoa salvar o que está aberto ou desistir.
      Process.Start(new ProcessStartInfo(shutdown, (what == "desligar" ? "/s" : "/r") + " /t 30") { UseShellExecute = false, CreateNoWindow = true });
    } else if (what == "cancelar") {
      Process.Start(new ProcessStartInfo(shutdown, "/a") { UseShellExecute = false, CreateNoWindow = true });
    } else {
      throw new Refusal("Não sei fazer isso.");
    }
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct FileOperation {
    public IntPtr Window;
    public uint Function;
    [MarshalAs(UnmanagedType.LPWStr)] public string From;
    [MarshalAs(UnmanagedType.LPWStr)] public string To;
    public ushort Flags;
    [MarshalAs(UnmanagedType.Bool)] public bool Aborted;
    public IntPtr Names;
    [MarshalAs(UnmanagedType.LPWStr)] public string Title;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHFileOperation(ref FileOperation operation);
  [DllImport("user32.dll")]
  static extern bool LockWorkStation();

  [StructLayout(LayoutKind.Sequential)]
  struct MemoryStatus {
    public uint Length;
    public uint Load;
    public ulong TotalPhysical;
    public ulong FreePhysical;
    public ulong TotalPage;
    public ulong FreePage;
    public ulong TotalVirtual;
    public ulong FreeVirtual;
    public ulong FreeExtended;
  }
  [DllImport("kernel32.dll")]
  static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
}

/// <summary>Os programas do menu Iniciar, inclusive os da loja.</summary>
static class Apps {
  const string Folder = "shell:AppsFolder";

  public static object List() {
    var list = new List<object>();
    dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
    foreach (dynamic item in shell.NameSpace(Folder).Items()) list.Add(Json.Object("nome", (string)item.Name, "programa", (string)item.Path));
    return list;
  }

  /// <summary>Abre e traz para a frente. Devolve se a janela apareceu, para não dizer "abri" sem ter aberto.</summary>
  public static object Open(string app, string name) {
    if (app.Length == 0) throw new Hands.Refusal("Não achei esse programa.");
    var before = Desk.Visible();
    var front = Native.GetForegroundWindow();
    Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), Folder + "\\" + app) { UseShellExecute = false });
    return Json.Object("apareceu", WaitForWindow(before, front, name));
  }

  /// <summary>Arquivo, pasta ou endereço, no programa padrão de cada um.</summary>
  public static object OpenItem(string target) {
    var before = Desk.Visible();
    var front = Native.GetForegroundWindow();
    try {
      using (Process.Start(new ProcessStartInfo(target) { UseShellExecute = true })) { }
    } catch (System.ComponentModel.Win32Exception) {
      throw new Hands.Refusal("O Windows não achou um programa para abrir isso.");
    }
    return Json.Object("apareceu", WaitForWindow(before, front, ""));
  }

  static bool WaitForWindow(HashSet<IntPtr> before, IntPtr front, string name) {
    for (var i = 0; i < 40; i++) {
      Thread.Sleep(150);
      var now = Native.GetForegroundWindow();
      // Já estava aberto e veio para a frente, ou abriu na frente.
      if (now != front && now != IntPtr.Zero && Desk.IsApp(now)) return true;
      foreach (var window in Desk.Visible()) {
        if (before.Contains(window)) continue;
        Native.BringToFront(window);
        return true;
      }
    }
    if (name.Length == 0) return false;
    foreach (var window in Desk.Visible()) {
      if (Native.Title(window).IndexOf(name, StringComparison.CurrentCultureIgnoreCase) < 0) continue;
      Native.BringToFront(window);
      return true;
    }
    return false;
  }
}

/// <summary>As janelas abertas, na ordem em que aparecem na tela.</summary>
static class Desk {
  [DllImport("dwmapi.dll")]
  static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
  [DllImport("user32.dll")]
  static extern bool PostMessage(IntPtr window, uint message, IntPtr wide, IntPtr extra);
  [DllImport("user32.dll")]
  static extern IntPtr GetWindow(IntPtr window, uint which);

  /// <summary>Uma janela de programa, como as que o Alt+Tab mostra.</summary>
  public static bool IsApp(IntPtr window) {
    if (!Native.IsWindowVisible(window) || Native.Title(window).Length == 0) return false;
    var style = Native.GetWindowLong(window, Native.GWL_EXSTYLE);
    if ((style & Native.WS_EX_TOOLWINDOW) != 0) return false;
    if (GetWindow(window, 4) != IntPtr.Zero && (style & Native.WS_EX_APPWINDOW) == 0) return false;
    int cloaked;
    if (DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0) return false;
    var name = Native.ClassName(window);
    return name != "Progman" && name != "WorkerW" && name != "Shell_TrayWnd";
  }

  /// <summary>
  /// Nas janelas do próprio JARVIS ninguém mexe por aqui: é nelas que a pessoa confirma as
  /// ações, e quem pede não pode responder por ela.
  /// </summary>
  public static void NotMe(IntPtr window) {
    if (Mine(window)) throw new Hands.Refusal("Na minha própria janela eu não mexo: ali quem decide é você.");
  }

  static bool Mine(IntPtr window) {
    return ProgramOf(window) == "JARVIS" || AppWindow.IsOurs(window);
  }

  public static HashSet<IntPtr> Visible() {
    var set = new HashSet<IntPtr>();
    Native.EnumWindows((window, extra) => {
      if (IsApp(window)) set.Add(window);
      return true;
    }, IntPtr.Zero);
    return set;
  }

  public static object List() {
    var list = new List<object>();
    var front = Native.GetForegroundWindow();
    Native.EnumWindows((window, extra) => {
      if (!IsApp(window)) return true;
      list.Add(Json.Object("janela", window.ToInt64(), "titulo", Native.Title(window), "programa", ProgramOf(window), "naFrente", window == front, "minimizada", Native.IsIconic(window), "minha", Mine(window)));
      return true;
    }, IntPtr.Zero);
    return list;
  }

  public static string ProgramOf(IntPtr window) {
    uint id;
    Native.GetWindowThreadProcessId(window, out id);
    try {
      using (var process = Process.GetProcessById((int)id)) return process.ProcessName;
    } catch (ArgumentException) {
      return "";
    }
  }

  public static object Change(IntPtr window, string what) {
    if (!Native.IsWindow(window)) throw new Hands.Refusal("Essa janela já não está aberta.");
    switch (what) {
      case "focar": Native.BringToFront(window); break;
      case "minimizar": Native.ShowWindow(window, Native.SW_MINIMIZE); break;
      case "maximizar": Native.BringToFront(window); Native.ShowWindow(window, Native.SW_MAXIMIZE); break;
      case "restaurar": Native.ShowWindow(window, Native.SW_RESTORE); break;
      case "fechar":
        // O pedido educado: se houver algo por salvar, o próprio programa pergunta.
        PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero);
        for (var i = 0; i < 20 && Native.IsWindow(window) && Native.IsWindowVisible(window); i++) Thread.Sleep(100);
        return Json.Object("fechou", !Native.IsWindow(window) || !Native.IsWindowVisible(window));
      default: throw new Hands.Refusal("Não sei fazer isso com a janela.");
    }
    return null;
  }
}

/// <summary>O volume geral do computador.</summary>
static class Volume {
  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int GetChannelCount(out uint count);
    [PreserveSig] int SetMasterVolumeLevel(float level, IntPtr context);
    [PreserveSig] int SetMasterVolumeLevelScalar(float level, IntPtr context);
    [PreserveSig] int GetMasterVolumeLevel(out float level);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
    [PreserveSig] int SetChannelVolumeLevel(uint channel, float level, IntPtr context);
    [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, IntPtr context);
    [PreserveSig] int GetChannelVolumeLevel(uint channel, out float level);
    [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, IntPtr context);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }

  /// <summary>Como está agora, sem mudar nada: "nivel" de 0 a 100, e "mudo".</summary>
  public static Dictionary<string, object> Read() {
    return Change(null, null, null);
  }

  public static Dictionary<string, object> Change(double? level, double? by, bool? mute) {
    var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    IMMDevice device;
    if (enumerator.GetDefaultAudioEndpoint(0, 1, out device) != 0) throw new Hands.Refusal("Não achei um alto-falante ligado.");
    object instance;
    var iid = typeof(IAudioEndpointVolume).GUID;
    Wasapi.Check(device.Activate(ref iid, 23, IntPtr.Zero, out instance));
    var volume = (IAudioEndpointVolume)instance;
    float now;
    Wasapi.Check(volume.GetMasterVolumeLevelScalar(out now));
    if (level.HasValue || by.HasValue) {
      var target = Math.Max(0, Math.Min(100, level ?? Math.Round(now * 100) + by.Value));
      Wasapi.Check(volume.SetMasterVolumeLevelScalar((float)(target / 100), IntPtr.Zero));
      if (!mute.HasValue && target > 0) volume.SetMute(false, IntPtr.Zero);
    }
    if (mute.HasValue) Wasapi.Check(volume.SetMute(mute.Value, IntPtr.Zero));
    bool muted;
    Wasapi.Check(volume.GetMasterVolumeLevelScalar(out now));
    Wasapi.Check(volume.GetMute(out muted));
    return Json.Object("nivel", (int)Math.Round(now * 100), "mudo", muted);
  }
}

/// <summary>O brilho da tela do notebook. Monitor externo não aceita por aqui.</summary>
static class Brightness {
  public static object Change(double? level, double? by) {
    try {
      dynamic service = Marshal.BindToMoniker(@"winmgmts:\\.\root\wmi");
      var now = 0;
      foreach (dynamic monitor in service.ExecQuery("SELECT * FROM WmiMonitorBrightness")) now = (int)monitor.CurrentBrightness;
      var target = (int)Math.Max(0, Math.Min(100, level ?? now + (by ?? 0)));
      if (level.HasValue || by.HasValue) foreach (dynamic monitor in service.ExecQuery("SELECT * FROM WmiMonitorBrightnessMethods")) monitor.WmiSetBrightness(1, (byte)target);
      return Json.Object("nivel", target);
    } catch (COMException) {
      throw new Hands.Refusal("Esta tela não deixa mudar o brilho por aqui.");
    }
  }
}

/// <summary>Teclado: escreve na janela da frente e aperta combinações.</summary>
static class Keys {
  [StructLayout(LayoutKind.Sequential)]
  struct KeyInput { public ushort Key, Scan; public uint Flags, Time; public IntPtr Extra; }
  // A união do Windows tem o tamanho do evento de mouse, o maior dos três.
  [StructLayout(LayoutKind.Explicit)]
  struct InputUnion {
    [FieldOffset(0)] public KeyInput Key;
    [FieldOffset(0)] public MouseInput Mouse;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct MouseInput { public int X, Y; public uint Data, Flags, Time; public IntPtr Extra; }
  [StructLayout(LayoutKind.Sequential)]
  struct Input { public uint Type; public InputUnion Data; }

  [DllImport("user32.dll", SetLastError = true)]
  static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("user32.dll")]
  static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")]
  static extern bool SetCursorPos(int x, int y);

  const uint Up = 2, Unicode = 4, Extended = 1;

  static Input Key(ushort key, ushort scan, uint flags) {
    return new Input { Type = 1, Data = new InputUnion { Key = new KeyInput { Key = key, Scan = scan, Flags = flags } } };
  }

  static void Send(List<Input> inputs) {
    if (inputs.Count == 0) return;
    var sent = SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(Input)));
    // O Windows não deixa um programa comum escrever na janela de um administrador.
    if (sent != inputs.Count) throw new Hands.Refusal("O Windows não deixou usar o teclado nessa janela.");
  }

  /// <summary>Ctrl ou Alt ainda apertados do atalho transformariam o texto em comandos.</summary>
  static void WaitForRelease() {
    for (var i = 0; i < 40; i++) {
      var held = false;
      foreach (var key in new[] { 0x10, 0x11, 0x12, 0x5B, 0x5C }) held |= (GetAsyncKeyState(key) & 0x8000) != 0;
      if (!held) return;
      Thread.Sleep(50);
    }
  }

  public static void Type(string text) {
    WaitForRelease();
    var inputs = new List<Input>();
    foreach (var c in text.Replace("\r\n", "\n")) {
      if (c == '\n') {
        inputs.Add(Key(0x0D, 0, 0));
        inputs.Add(Key(0x0D, 0, Up));
      } else {
        inputs.Add(Key(0, c, Unicode));
        inputs.Add(Key(0, c, Unicode | Up));
      }
      // Em blocos pequenos: alguns programas perdem letras quando chega tudo junto.
      if (inputs.Count < 40) continue;
      Send(inputs);
      inputs.Clear();
      Thread.Sleep(8);
    }
    Send(inputs);
  }

  public static void Press(string combination) {
    WaitForRelease();
    var down = new List<ushort>();
    foreach (var raw in combination.Split('+')) {
      var part = raw.Trim().ToLowerInvariant();
      var key = part == "ctrl" ? 0x11 : part == "alt" ? 0x12 : part == "shift" ? 0x10 : part == "win" ? 0x5B : Hotkey.Key(part);
      if (key == 0) throw new Hands.Refusal("Não conheço a tecla \"" + raw.Trim() + "\".");
      down.Add((ushort)key);
    }
    var inputs = new List<Input>();
    foreach (var key in down) inputs.Add(Key(key, 0, Flags(key)));
    down.Reverse();
    foreach (var key in down) inputs.Add(Key(key, 0, Flags(key) | Up));
    Send(inputs);
  }

  static uint Flags(ushort key) {
    return key >= 0x21 && key <= 0x2E || key == 0x5B ? Extended : 0;
  }

  public static void Media(string name) {
    var key = name == "tocar-pausar" ? 0xB3 : name == "proxima" ? 0xB0 : name == "anterior" ? 0xB1 : name == "parar" ? 0xB2 : 0;
    if (key == 0) throw new Hands.Refusal("Não conheço esse comando de música.");
    Send(new List<Input> { Key((ushort)key, 0, Extended), Key((ushort)key, 0, Extended | Up) });
  }

  public static void ClickAt(int x, int y) {
    SetCursorPos(x, y);
    Thread.Sleep(40);
    Send(new List<Input> {
      new Input { Type = 0, Data = new InputUnion { Mouse = new MouseInput { Flags = 2 } } },
      new Input { Type = 0, Data = new InputUnion { Mouse = new MouseInput { Flags = 4 } } },
    });
  }
}
