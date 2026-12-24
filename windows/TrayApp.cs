using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using System.Windows.Interop;
using System.Windows.Threading;

/// <summary>
/// O JARVIS na bandeja do Windows. Quem pensa e decide é o servidor; aqui ficam o ícone, o
/// atalho de teclado, o microfone, a voz e o cartão, que precisam existir sem navegador.
/// </summary>
class TrayApp {
  const int HotkeyId = 1, HotkeyMessage = 0x0312;
  /// <summary>A pergunta de sair, feita e respondida aqui mesmo, sem o servidor.</summary>
  const string LeaveQuestion = "sair";

  readonly ServerKeeper keeper = new ServerKeeper();
  System.Windows.Application app;
  Dispatcher ui;
  Link link;
  Card card;
  ReminderCard reminder;
  GestureHint hint;
  GestureWatcher gestures;
  NotifyIcon icon;
  ToolStripMenuItem openItem, talkItem, listenItem, gestureItem, startupItem;
  HwndSource messages;
  Speaker speaker;
  Ringer ringer;
  /// <summary>Quantos lembretes, alarmes e timers ainda vão avisar.</summary>
  int marked;
  Microphone microphone;
  /// <summary>O microfone cujo som vai para o servidor. Na troca, o antigo vale até o novo abrir.</summary>
  volatile Microphone heard;
  string microphoneMode = "fechado";
  volatile float microphoneLevel;
  volatile bool connected;
  /// <summary>A câmera está aberta agora, esperando um gesto.</summary>
  bool watching;
  /// <summary>Aberto já com o pedido de falar: atende assim que o servidor responder.</summary>
  bool callOnConnect;
  bool quitting;
  /// <summary>Com a tela bloqueada o microfone fica fechado: quem fala pode não ser o dono.</summary>
  bool locked;
  string assistant = "JARVIS", hotkey = "", registered = "";
  bool voiceInstalled;

  public int Run(string command) {
    app = new System.Windows.Application { ShutdownMode = System.Windows.ShutdownMode.OnExplicitShutdown };
    ui = app.Dispatcher;
    app.DispatcherUnhandledException += (s, e) => {
      Log.Write("erro na tela do programa", e.Exception);
      e.Handled = true;
    };
    AppDomain.CurrentDomain.UnhandledException += (s, e) => Log.Write("erro sem tratamento", e.ExceptionObject as Exception);
    app.SessionEnding += (s, e) => Leave(false);
    Microsoft.Win32.SystemEvents.SessionSwitch += (s, e) => {
      if (e.Reason == Microsoft.Win32.SessionSwitchReason.SessionLock || e.Reason == Microsoft.Win32.SessionSwitchReason.ConsoleDisconnect) OnUi(() => OnLocked(true));
      if (e.Reason == Microsoft.Win32.SessionSwitchReason.SessionUnlock) OnUi(() => OnLocked(false));
    };

    messages = new HwndSource(new HwndSourceParameters("JARVIS") { Width = 0, Height = 0, WindowStyle = 0, ParentWindow = new IntPtr(-3) });
    messages.AddHook(OnWindowMessage);
    Native.WatchDisplay(messages.Handle);
    card = new Card();
    card.Typed += text => link.Send("type", "texto", "texto", text);
    card.Answered += (id, yes) => {
      if (id != LeaveQuestion) link.Send("type", "confirmar", "id", id, "sim", yes);
      else if (yes) Leave(true);
      else card.Update(Json.Object("estado", "oculto"), null);
    };
    card.Dismissed += () => link.Send("type", "fechar");
    speaker = new Speaker(
      id => { if (id >= 0) link.Send("type", "tocando", "id", id); },
      id => { if (id >= 0) link.Send("type", "tocou", "id", id); });
    speaker.Start();
    ringer = new Ringer(() => speaker.Busy);
    ringer.Start();
    reminder = new ReminderCard { Below = () => card.Taken };
    card.Moved += reminder.Place;
    reminder.Answered += (id, answer) => {
      ringer.Ring("");
      link.Send("type", "lembrete", "id", id, "fazer", answer);
    };
    hint = new GestureHint { Below = () => card.Taken + reminder.Taken };
    card.Moved += hint.Place;
    reminder.Moved += hint.Place;
    gestures = new GestureWatcher(HandReader.Folder);
    gestures.Shown += view => OnUi(() => hint.Update(view));
    gestures.Made += (gesture, means) => OnUi(() => {
      hint.Done("");
      link.Send("type", "gesto", "gesto", gesture, "vale", means);
    });
    gestures.Changed += (state, why) => OnUi(() => {
      watching = state == "aberta";
      camera = Json.Object("type", "camera", "estado", state, "mensagem", why);
      TellCamera();
      Refresh();
    });
    BuildIcon();
    UseHotkey("Ctrl+Alt+J");

    keeper.Changed += up => OnUi(Refresh);
    keeper.GaveUp += () => OnUi(() => Balloon("O JARVIS não ligou", "Abra pelo ícone para ver o que houve. O motivo fica em data\\jarvis-erros.log."));
    link = new Link(() => keeper.Up);
    link.Connected += on => OnUi(() => OnConnected(on));
    link.Received += message => OnUi(() => OnMessage(message));
    link.Voice += (id, pcm) => speaker.Add(id, pcm);
    Signals.Listen(name => OnUi(() => OnSignal(name)));

    keeper.Start();
    link.Start();
    if (command == "--abrir") OpenWhenReady();
    callOnConnect = command == "--falar";
    if (command == "--primeira-vez") Balloon("O JARVIS agora fica aqui", "Ele liga junto com o computador. Aperte " + hotkey + " para chamar de qualquer lugar.");
    app.Run();
    return 0;
  }

  void OnUi(Action action) {
    ui.BeginInvoke(action);
  }

  // Recados

  void OnSignal(string name) {
    if (name == "sair") Leave(true);
    if (name == "abrir") OpenWhenReady();
    if (name == "falar") Call("menu");
  }

  void OnLocked(bool on) {
    locked = on;
    if (on) UseMicrophone("fechado");
    gestures.Lock(on);
    link.Send("type", "tela", "bloqueada", on);
  }

  void OnConnected(bool on) {
    connected = on;
    if (on) {
      if (locked) link.Send("type", "tela", "bloqueada", true);
      link.Send("type", "ola", "versao", 1, "portatil", (SystemInformation.PowerStatus.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) == 0);
      TellHotkey();
      TellStartup();
      TellCamera();
      if (callOnConnect) Call("menu");
      callOnConnect = false;
    } else {
      UseMicrophone("fechado");
      speaker.Hush();
      ringer.Ring("");
      card.Update(Json.Object("estado", "oculto"), null);
      reminder.Update(Json.Object("id", ""), null);
      // Sem o servidor, um gesto não tem quem o atenda.
      gestures.Use(false, new Meaning[0]);
      keeper.CheckNow();
    }
    Refresh();
  }

  void OnMessage(Dictionary<string, object> message) {
    switch (Json.Text(message, "type")) {
      case "config":
        assistant = Json.Text(message, "nome", "JARVIS");
        voiceInstalled = Json.Bool(message, "vozInstalada");
        card.Hears = voiceInstalled;
        listenItem.Checked = Json.Bool(message, "atenderPeloNome");
        gestureItem.Checked = Json.Bool(message, "verGestos");
        UseHotkey(Json.Text(message, "atalho"));
        Refresh();
        break;
      case "cartao":
        var speaking = Json.Text(message, "estado") == "falando";
        card.Update(message, () => speaking ? speaker.Level : microphoneLevel);
        break;
      case "foto":
        card.UsePhoto(Json.Text(message, "imagem"));
        break;
      case "microfone":
        UseMicrophone(Json.Text(message, "modo", "fechado"));
        break;
      case "fala-fim":
        speaker.Complete(Json.Int(message, "id"));
        break;
      case "pausar":
        speaker.Pause(true);
        break;
      case "continuar":
        speaker.Pause(false);
        break;
      case "calar":
        speaker.Hush();
        break;
      case "som":
        speaker.Chime();
        break;
      case "aviso":
        Balloon(Json.Text(message, "titulo"), Json.Text(message, "texto"));
        break;
      case "abrir":
        AppWindow.Open(assistant, Json.Text(message, "caminho"));
        break;
      case "lembrete":
        reminder.Update(message, () => ringer.Level);
        ringer.Ring(Json.Text(message, "toca"));
        break;
      case "toque":
        ringer.Chime();
        break;
      case "marcados":
        marked = Json.Int(message, "total");
        Native.KeepAwake(Json.Bool(message, "acordado"));
        break;
      case "inicio":
        UseStartup(Json.Bool(message, "on"));
        break;
      case "gestos":
        gestures.Use(Json.Bool(message, "camera"), Json.Children(message, "valem").ConvertAll(Meaning.From).ToArray());
        break;
      case "gesto-fez":
        hint.Done(Json.Text(message, "texto"));
        break;
    }
  }

  // Microfone

  void UseMicrophone(string mode) {
    if (mode == microphoneMode) return;
    microphoneMode = mode;
    var old = microphone;
    if (mode == "fechado") {
      microphone = null;
      heard = null;
      microphoneLevel = 0;
      if (old != null) old.Stop();
      Refresh();
      return;
    }
    // O novo abre antes de o antigo fechar: nenhuma sílaba se perde na troca.
    Microphone fresh = null;
    fresh = new Microphone(mode == "conversa", frame => {
      if (heard != fresh) return;
      microphoneLevel = Speaker.Loudness(frame, frame.Length);
      link.SendSound(frame);
    });
    fresh.Opened += () => {
      if (microphone == fresh) heard = fresh;
      if (old != null) old.Stop();
      OnUi(() => link.Send("type", "microfone", "ok", true, "mensagem", ""));
    };
    fresh.Failed += why => OnUi(() => {
      if (old != null) old.Stop();
      if (microphone == fresh) link.Send("type", "microfone", "ok", false, "mensagem", why);
    });
    microphone = fresh;
    fresh.Start();
    Refresh();
  }

  // Atalho de teclado

  IntPtr OnWindowMessage(IntPtr window, int message, IntPtr wide, IntPtr extra, ref bool handled) {
    var off = Native.DisplayOff(message, wide, extra);
    if (off.HasValue && gestures != null) gestures.Dim(off.Value);
    if (message != HotkeyMessage || wide.ToInt32() != HotkeyId) return IntPtr.Zero;
    handled = true;
    Call("atalho");
    return IntPtr.Zero;
  }

  void UseHotkey(string wanted) {
    if (wanted == hotkey && registered == wanted) return;
    if (registered.Length > 0) Native.UnregisterHotKey(messages.Handle, HotkeyId);
    hotkey = wanted;
    registered = "";
    uint modifiers, key;
    if (Hotkey.Parse(wanted, out modifiers, out key) && Native.RegisterHotKey(messages.Handle, HotkeyId, modifiers | Hotkey.NoRepeat, key)) registered = wanted;
    if (connected) TellHotkey();
    Refresh();
  }

  void TellHotkey() {
    link.Send("type", "atalho", "ok", hotkey.Length == 0 || registered == hotkey);
  }

  // A câmera dos gestos

  Dictionary<string, object> camera = Json.Object("type", "camera", "estado", "fechada", "mensagem", "");

  void TellCamera() {
    if (connected) link.Send(camera);
  }

  // Ligar junto com o Windows

  void TellStartup() {
    link.Send("type", "inicio", "on", Startup.On);
  }

  void UseStartup(bool on) {
    try {
      Startup.Set(on);
    } catch (Exception error) {
      Log.Write("não deu para mudar o início com o Windows", error);
      Balloon("Não deu para mudar", "O Windows não deixou mexer na pasta Inicializar.");
    }
    if (connected) TellStartup();
  }

  void Call(string from) {
    if (connected) {
      link.Send("type", "chamar", "por", from);
      return;
    }
    keeper.CheckNow();
    card.Update(Json.Object("estado", "pensando", "titulo", "Ligando", "texto", "O " + assistant + " está ligando. Chame de novo em alguns segundos.", "some", 5), null);
  }

  // Janela, bandeja e saída

  void OpenWhenReady() {
    if (keeper.Up) {
      AppWindow.Open(assistant);
      return;
    }
    Action<bool> once = null;
    once = up => {
      if (!up) return;
      keeper.Changed -= once;
      OnUi(() => AppWindow.Open(assistant));
    };
    keeper.Changed += once;
    keeper.CheckNow();
  }

  /// <summary>Fechado, ele não avisa ninguém: com algo marcado, confere antes.</summary>
  void AskToLeave() {
    if (marked == 0) {
      Leave(true);
      return;
    }
    var text = marked == 1 ? "Com ele fechado, o lembrete marcado não avisa." : "Com ele fechado, os " + marked + " lembretes marcados não avisam.";
    card.Update(Json.Object("estado", "confirmando", "titulo", "Sair", "texto", text, "confirmar", Json.Object("id", LeaveQuestion, "pergunta", "Fechar o " + assistant + "?", "sim", "Fechar", "nao", "Cancelar")), null);
  }

  void Leave(bool stopServer) {
    if (quitting) return;
    quitting = true;
    keeper.Stop();
    link.Stop();
    if (microphone != null) microphone.Stop();
    speaker.Stop();
    ringer.Stop();
    gestures.Stop();
    icon.Visible = false;
    if (stopServer) {
      Startup.Goodbye();
      using (var process = ServerKeeper.Script("parar.ps1", "-SoServidor")) process.WaitForExit(15000);
    }
    app.Shutdown();
  }

  void Balloon(string title, string text) {
    icon.ShowBalloonTip(8000, title, text, ToolTipIcon.None);
  }

  void BuildIcon() {
    openItem = new ToolStripMenuItem("", null, (s, e) => OpenWhenReady());
    talkItem = new ToolStripMenuItem("Falar agora", null, (s, e) => Call("menu"));
    listenItem = new ToolStripMenuItem("", null, (s, e) => link.Send("type", "opcao", "nome", "atenderPeloNome", "on", !listenItem.Checked));
    gestureItem = new ToolStripMenuItem("Ver gestos pela câmera", null, (s, e) => link.Send("type", "opcao", "nome", "verGestos", "on", !gestureItem.Checked));
    startupItem = new ToolStripMenuItem("Ligar junto com o Windows", null, (s, e) => UseStartup(!Startup.On));
    var menu = new ContextMenuStrip { Renderer = new NightRenderer(), ShowImageMargin = false, ShowCheckMargin = true, Font = new Font("Segoe UI", 9.5f), Padding = new Padding(2, 6, 2, 6) };
    menu.Items.AddRange(new ToolStripItem[] {
      openItem, talkItem, new ToolStripSeparator(), listenItem, gestureItem, startupItem, new ToolStripSeparator(),
      new ToolStripMenuItem("Sair", null, (s, e) => AskToLeave()),
    });
    foreach (ToolStripItem item in menu.Items) if (item is ToolStripMenuItem) item.Padding = new Padding(0, 4, 0, 4);
    menu.Opening += (s, e) => {
      startupItem.Checked = Startup.On;
      Refresh();
    };
    menu.HandleCreated += (s, e) => {
      var round = 2;
      DwmSetWindowAttribute(menu.Handle, 33, ref round, 4);
    };
    icon = new NotifyIcon { ContextMenuStrip = menu, Visible = true };
    icon.MouseClick += (s, e) => {
      if (e.Button == MouseButtons.Left) OpenWhenReady();
    };
    Refresh();
  }

  void Refresh() {
    if (icon == null || quitting) return;
    openItem.Text = "Abrir o " + assistant;
    talkItem.Text = voiceInstalled ? "Falar agora" : "Fazer um pedido";
    talkItem.ShortcutKeyDisplayString = registered;
    listenItem.Text = voiceInstalled ? "Atender quando eu disser \"" + assistant + "\"" : "Atender pelo nome (instale a voz em Ajustes)";
    listenItem.Enabled = connected && voiceInstalled;
    gestureItem.Enabled = connected;
    var listening = microphoneMode != "fechado";
    var status = !keeper.Up ? "ligando" : microphoneMode == "espera" ? "esperando o nome" : listening ? "ouvindo" : "ligado";
    var text = assistant + ": " + status + (watching ? ", câmera aberta" : "");
    icon.Text = text.Length > 63 ? text.Substring(0, 63) : text;
    var old = icon.Icon;
    icon.Icon = Draw(keeper.Up, listening);
    if (old != null) {
      Native.DestroyIcon(old.Handle);
      old.Dispose();
    }
  }

  /// <summary>O mesmo desenho de public\icone.svg; o anel diz que o microfone está aberto.</summary>
  static Icon Draw(bool up, bool listening) {
    var side = SystemInformation.SmallIconSize.Width * 2;
    using (var bitmap = new Bitmap(side, side))
    using (var g = Graphics.FromImage(bitmap)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      var unit = side / 32f;
      using (var shape = new GraphicsPath())
      using (var back = new SolidBrush(ColorTranslator.FromHtml("#232325")))
      using (var amber = new SolidBrush(ColorTranslator.FromHtml(up ? "#e8a33d" : "#85858b"))) {
        var r = 16 * unit;
        shape.AddArc(0, 0, r, r, 180, 90);
        shape.AddArc(side - r - 1, 0, r, r, 270, 90);
        shape.AddArc(side - r - 1, side - r - 1, r, r, 0, 90);
        shape.AddArc(0, side - r - 1, r, r, 90, 90);
        shape.CloseFigure();
        g.FillPath(back, shape);
        var radius = (listening ? 4.5f : 6f) * unit;
        g.FillEllipse(amber, side / 2f - radius, side / 2f - radius, radius * 2, radius * 2);
        if (listening) {
          using (var ring = new Pen(amber.Color, 2.5f * unit)) g.DrawEllipse(ring, side / 2f - 9 * unit, side / 2f - 9 * unit, 18 * unit, 18 * unit);
        }
      }
      return Icon.FromHandle(bitmap.GetHicon());
    }
  }

  [DllImport("dwmapi.dll")]
  static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
}

/// <summary>"Ctrl+Alt+J" no formato que o Windows pede.</summary>
static class Hotkey {
  public const uint NoRepeat = 0x4000;

  public static bool Parse(string text, out uint modifiers, out uint key) {
    modifiers = 0;
    key = 0;
    foreach (var raw in text.Split('+')) {
      var part = raw.Trim().ToLowerInvariant();
      if (part == "ctrl") modifiers |= 2;
      else if (part == "alt") modifiers |= 1;
      else if (part == "shift") modifiers |= 4;
      else if (part == "win") modifiers |= 8;
      else key = Key(part);
    }
    return key != 0;
  }

  public static uint Key(string part) {
    int number;
    if (part.Length == 1 && (char.IsDigit(part[0]) || (part[0] >= 'a' && part[0] <= 'z'))) return char.ToUpperInvariant(part[0]);
    if (part.Length > 1 && part[0] == 'f' && int.TryParse(part.Substring(1), out number) && number >= 1 && number <= 24) return (uint)(0x6F + number);
    switch (part) {
      case "espaço": case "espaco": return 0x20;
      case "enter": return 0x0D;
      case "tab": return 0x09;
      case "esc": return 0x1B;
      case "backspace": return 0x08;
      case "delete": return 0x2E;
      case "insert": return 0x2D;
      case "home": return 0x24;
      case "end": return 0x23;
      case "pageup": return 0x21;
      case "pagedown": return 0x22;
      case "esquerda": return 0x25;
      case "cima": return 0x26;
      case "direita": return 0x27;
      case "baixo": return 0x28;
      default: return 0;
    }
  }
}

/// <summary>O menu da bandeja nas cores da Mesa noturna.</summary>
class NightRenderer : ToolStripProfessionalRenderer {
  static readonly Color Surface = ColorTranslator.FromHtml("#19191b"), Raised = ColorTranslator.FromHtml("#2b2b2e"), Line = ColorTranslator.FromHtml("#303033");
  static readonly Color Ink = ColorTranslator.FromHtml("#ededed"), Muted = ColorTranslator.FromHtml("#85858b"), Accent = ColorTranslator.FromHtml("#e8a33d");

  public NightRenderer() : base(new Colors()) {
    RoundedEdges = false;
  }

  protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) { }

  protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
    using (var brush = new SolidBrush(e.Item.Selected && e.Item.Enabled ? Raised : Surface)) e.Graphics.FillRectangle(brush, new Rectangle(Point.Empty, e.Item.Size));
  }

  protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
    // O atalho de teclado vem depois do nome e fica apagado, como uma anotação.
    e.TextColor = !e.Item.Enabled || e.TextRectangle.X > e.Item.Width / 2 ? Muted : Ink;
    base.OnRenderItemText(e);
  }

  protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e) {
    using (var pen = new Pen(Line)) e.Graphics.DrawLine(pen, 8, e.Item.Height / 2, e.Item.Width - 8, e.Item.Height / 2);
  }

  protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e) {
    var box = e.ImageRectangle;
    var x = box.X + box.Width / 2f;
    var y = box.Y + box.Height / 2f;
    var unit = box.Height / 16f;
    e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
    using (var pen = new Pen(Accent, 1.8f * unit) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round }) {
      e.Graphics.DrawLines(pen, new[] { new PointF(x - 4.5f * unit, y), new PointF(x - 1.5f * unit, y + 3 * unit), new PointF(x + 4.5f * unit, y - 3.5f * unit) });
    }
  }

  class Colors : ProfessionalColorTable {
    public override Color ToolStripDropDownBackground { get { return Surface; } }
    public override Color ImageMarginGradientBegin { get { return Surface; } }
    public override Color ImageMarginGradientMiddle { get { return Surface; } }
    public override Color ImageMarginGradientEnd { get { return Surface; } }
    public override Color MenuBorder { get { return Line; } }
  }
}
