using System;
using System.Runtime.InteropServices;
using System.Text;

/// <summary>As chamadas do Windows usadas em mais de um lugar.</summary>
static class Native {
  public delegate bool WindowVisitor(IntPtr window, IntPtr extra);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(WindowVisitor visitor, IntPtr extra);
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")]
  public static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetClassName(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr window, int how);
  [DllImport("user32.dll")]
  public static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll")]
  public static extern int SetWindowLong(IntPtr window, int index, int value);
  [DllImport("user32.dll")]
  public static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
  [DllImport("user32.dll")]
  public static extern bool UnregisterHotKey(IntPtr window, int id);
  [DllImport("user32.dll")]
  public static extern bool DestroyIcon(IntPtr icon);
  [DllImport("user32.dll")]
  static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")]
  static extern bool CloseDesktop(IntPtr desktop);

  /// <summary>Na tela de bloqueio, o teclado e o mouse são do Windows, e nenhum programa da pessoa chega até ela.</summary>
  public static bool ScreenLocked() {
    const uint ReadObjects = 1;
    var desktop = OpenInputDesktop(0, false, ReadObjects);
    if (desktop == IntPtr.Zero) return true;
    CloseDesktop(desktop);
    return false;
  }

  // A tela apagou ou acendeu

  const int PowerMessage = 0x0218, PowerSetting = 0x8013;
  static readonly Guid DisplayState = new Guid("6fe69556-704a-47a0-8f24-c28d936fda47");

  [DllImport("user32.dll")]
  static extern IntPtr RegisterPowerSettingNotification(IntPtr window, ref Guid setting, int flags);

  /// <summary>Pede que o Windows avise esta janela quando a tela apagar ou acender. O primeiro aviso vem logo, com o estado de agora.</summary>
  public static void WatchDisplay(IntPtr window) {
    var setting = DisplayState;
    RegisterPowerSettingNotification(window, ref setting, 0);
  }

  /// <summary>Se o recado é sobre a tela, diz se ela está apagada.</summary>
  public static bool? DisplayOff(int message, IntPtr wide, IntPtr extra) {
    if (message != PowerMessage || wide.ToInt32() != PowerSetting || extra == IntPtr.Zero) return null;
    // Um identificador, o tamanho e o valor: 0 apagada, 1 acesa, 2 com menos brilho.
    if ((Guid)Marshal.PtrToStructure(extra, typeof(Guid)) != DisplayState) return null;
    return Marshal.ReadInt32(extra, 20) == 0;
  }

  [DllImport("kernel32.dll")]
  static extern uint SetThreadExecutionState(uint state);

  /// <summary>
  /// O computador não dorme sozinho enquanto valer; a tela pode apagar. Fica preso a quem chama:
  /// sempre a linha da tela, que vive tanto quanto o programa.
  /// </summary>
  public static void KeepAwake(bool on) {
    const uint Continuous = 0x80000000, System = 1;
    SetThreadExecutionState(on ? Continuous | System : Continuous);
  }

  [DllImport("user32.dll")]
  static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);

  public const int SW_MAXIMIZE = 3, SW_MINIMIZE = 6, SW_RESTORE = 9;
  public const int GWL_EXSTYLE = -20, WS_EX_TOOLWINDOW = 0x80, WS_EX_NOACTIVATE = 0x08000000, WS_EX_APPWINDOW = 0x40000;

  [StructLayout(LayoutKind.Sequential)]
  struct Area { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")]
  static extern bool GetWindowRect(IntPtr window, out Area area);
  [DllImport("user32.dll")]
  static extern IntPtr GetWindow(IntPtr window, uint which);
  [DllImport("user32.dll")]
  static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  const int WS_EX_TRANSPARENT = 0x20;
  const uint GW_HWNDPREV = 3, SWP_NOSIZE = 1, SWP_NOMOVE = 2, SWP_NOACTIVATE = 0x10;

  /// <summary>
  /// Um enfeite que fica por cima de tudo e deixa passar o clique, como um bichinho na tela, está
  /// na frente desta janela? Menus e janelas de verdade não contam: esses a pessoa abriu.
  /// </summary>
  public static bool UnderOverlay(IntPtr window) {
    Area mine, other;
    if (!GetWindowRect(window, out mine)) return false;
    var above = GetWindow(window, GW_HWNDPREV);
    for (var i = 0; i < 500 && above != IntPtr.Zero; i++, above = GetWindow(above, GW_HWNDPREV)) {
      if (!IsWindowVisible(above) || (GetWindowLong(above, GWL_EXSTYLE) & WS_EX_TRANSPARENT) == 0 || !GetWindowRect(above, out other)) continue;
      if (other.Left < mine.Right && other.Right > mine.Left && other.Top < mine.Bottom && other.Bottom > mine.Top) return true;
    }
    return false;
  }

  /// <summary>Volta para cima das outras, sem tomar o teclado.</summary>
  public static void Raise(IntPtr window) {
    SetWindowPos(window, IntPtr.Zero, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
  }

  public static string Title(IntPtr window) {
    var text = new StringBuilder(512);
    GetWindowText(window, text, text.Capacity);
    return text.ToString();
  }

  public static string ClassName(IntPtr window) {
    var text = new StringBuilder(256);
    GetClassName(window, text, text.Capacity);
    return text.ToString();
  }

  /// <summary>
  /// O Windows só deixa trazer uma janela para a frente quem recebeu a última tecla ou clique.
  /// Um toque na tecla Alt conta como tecla, e o pedido passa.
  /// </summary>
  public static bool BringToFront(IntPtr window) {
    if (IsIconic(window)) ShowWindow(window, SW_RESTORE);
    if (SetForegroundWindow(window) && GetForegroundWindow() == window) return true;
    const byte alt = 0x12;
    keybd_event(alt, 0, 0, UIntPtr.Zero);
    keybd_event(alt, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(window);
    return GetForegroundWindow() == window;
  }
}
