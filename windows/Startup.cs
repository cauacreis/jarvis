using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32;

/// <summary>
/// Ligar junto com o Windows: um atalho na pasta Inicializar. A pessoa o vê e o desliga
/// também pelo Gerenciador de Tarefas, sem depender do JARVIS. O Windows só abre essa pasta
/// depois de todos os outros programas de início, o que pode levar minutos; por isso uma tarefa
/// do Agendador chama logo na entrada. Quem decide se liga é sempre o atalho.
/// </summary>
static class Startup {
  /// <summary>Como o atalho e a tarefa chamam o programa. O segundo que chegar não faz nada.</summary>
  public const string Argument = "--com-windows";
  /// <summary>Onde o Gerenciador de Tarefas guarda o que a pessoa desligou por lá.</summary>
  const string Approved = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder";
  const string FileName = "JARVIS.lnk";
  public const int ExitOn = 0;
  public const int ExitOff = 3;

  /// <summary>JARVIS_PASTA_INICIO serve para teste: o atalho vai para lá, e não para o Windows de quem testa.</summary>
  static string TestFolder { get { return Environment.GetEnvironmentVariable("JARVIS_PASTA_INICIO"); } }

  static string Shortcut {
    get {
      var folder = string.IsNullOrEmpty(TestFolder) ? Environment.GetFolderPath(Environment.SpecialFolder.Startup) : TestFolder;
      return Path.Combine(folder, FileName);
    }
  }

  public static bool On { get { return File.Exists(Shortcut) && !TurnedOffInWindows(); } }

  /// <summary>Quem saiu pelo menu não quer o JARVIS de volta quando o Windows chegar ao atalho. Some ao sair da conta.</summary>
  static string Farewell { get { return "JARVIS-" + Program.Port + "-saiu"; } }
  public static void Goodbye() { GlobalAddAtom(Farewell); }
  public static bool Wanted { get { return On && GlobalFindAtom(Farewell) == 0; } }

  /// <summary>--inicio-com-windows ver|sim|nao. A resposta vai no código de saída.</summary>
  public static int Command(string wanted) {
    try {
      if (wanted == "sim") Set(true);
      if (wanted == "nao") Set(false);
      return On ? ExitOn : ExitOff;
    } catch (Exception error) {
      Log.Write("não deu para mudar o início com o Windows", error);
      return 1;
    }
  }

  public static void Set(bool on) {
    Hurry(on);
    if (!on) {
      File.Delete(Shortcut);
      return;
    }
    Directory.CreateDirectory(Path.GetDirectoryName(Shortcut));
    var exe = System.Reflection.Assembly.GetExecutingAssembly().Location;
    var link = (IShellLinkW)new ShellLink();
    try {
      link.SetPath(exe);
      link.SetArguments(Argument);
      link.SetWorkingDirectory(Program.Root);
      link.SetDescription("JARVIS em segundo plano");
      link.SetIconLocation(exe, 0);
      ((IPersistFile)link).Save(Shortcut, true);
    } finally {
      Marshal.ReleaseComObject(link);
    }
    if (string.IsNullOrEmpty(TestFolder)) {
      // Desligado antes pelo Gerenciador de Tarefas: ligar por aqui desfaz.
      using (var key = Registry.CurrentUser.OpenSubKey(Approved, true)) if (key != null) key.DeleteValue(FileName, false);
    }
  }

  /// <summary>A tarefa que chama logo na entrada desta pessoa. Sem ela o atalho continua valendo, só que mais tarde.</summary>
  static void Hurry(bool on) {
    if (!string.IsNullOrEmpty(TestFolder)) return;
    var name = "JARVIS (" + Environment.UserName + ")";
    try {
      dynamic scheduler = Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service"));
      scheduler.Connect();
      var folder = scheduler.GetFolder("\\");
      const int createOrUpdate = 6, onlyWhileLoggedOn = 3;
      if (on) folder.RegisterTask(name, TaskXml(), createOrUpdate, null, null, onlyWhileLoggedOn, null);
      else folder.DeleteTask(name, 0);
    } catch (FileNotFoundException) {
      // não havia tarefa para apagar
    } catch (Exception error) {
      Log.Write("o início rápido com o Windows não mudou", error);
    }
  }

  /// <summary>Na bateria também, sem prazo para terminar e com a prioridade de um programa comum: o padrão do Agendador é abaixo dela.</summary>
  static string TaskXml() {
    var person = WindowsIdentity.GetCurrent().User.Value;
    var exe = SecurityElement.Escape(System.Reflection.Assembly.GetExecutingAssembly().Location);
    return "<Task version=\"1.2\" xmlns=\"http://schemas.microsoft.com/windows/2004/02/mit/task\">"
      + "<RegistrationInfo><Description>Liga o JARVIS assim que você entra no Windows. Para desligar, use Ajustes &gt; Chamar sem abrir, no JARVIS.</Description></RegistrationInfo>"
      + "<Triggers><LogonTrigger><UserId>" + person + "</UserId></LogonTrigger></Triggers>"
      + "<Principals><Principal id=\"dono\"><UserId>" + person + "</UserId><LogonType>InteractiveToken</LogonType></Principal></Principals>"
      + "<Settings><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>"
      + "<IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd></IdleSettings><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>5</Priority></Settings>"
      + "<Actions Context=\"dono\"><Exec><Command>" + exe + "</Command><Arguments>" + Argument + "</Arguments>"
      + "<WorkingDirectory>" + SecurityElement.Escape(Program.Root) + "</WorkingDirectory></Exec></Actions></Task>";
  }

  static bool TurnedOffInWindows() {
    if (!string.IsNullOrEmpty(TestFolder)) return false;
    using (var key = Registry.CurrentUser.OpenSubKey(Approved)) {
      var value = key == null ? null : key.GetValue(FileName) as byte[];
      return value != null && value.Length > 0 && (value[0] & 1) == 1;
    }
  }

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern ushort GlobalAddAtom(string name);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern ushort GlobalFindAtom(string name);

  [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
  class ShellLink { }

  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
  interface IShellLinkW {
    void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int max, IntPtr data, uint flags);
    void GetIDList(out IntPtr list);
    void SetIDList(IntPtr list);
    void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder text, int max);
    void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string text);
    void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder dir, int max);
    void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string dir);
    void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int max);
    void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
    void GetHotkey(out short key);
    void SetHotkey(short key);
    void GetShowCmd(out int show);
    void SetShowCmd(int show);
    void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int max, out int index);
    void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
    void Resolve(IntPtr window, uint flags);
    void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
  }
}
