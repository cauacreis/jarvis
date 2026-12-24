using System;
using System.IO;
using System.Reflection;
using System.Runtime.Versioning;
using System.Text;
using System.Threading;

[assembly: AssemblyTitle("JARVIS")]
[assembly: AssemblyProduct("JARVIS")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: TargetFramework(".NETFramework,Version=v4.8")]

// O JARVIS fora do navegador: fica na bandeja do Windows, mantém o servidor ligado,
// atende o atalho e o nome, e mostra o cartão. Com --maos, é o processo que o servidor
// usa para mexer no computador. Compilado na instalação pelo compilador que vem no
// Windows (C# 5), por isso não usa recursos mais novos da linguagem.
static class Program {
  /// <summary>A pasta do projeto: o exe mora em programa\.</summary>
  public static readonly string Root = Path.GetDirectoryName(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location));
  public static readonly string Port = Env("JARVIS_PORT", "7700");
  public static readonly string DataDir = Env("JARVIS_DATA_DIR", Path.Combine(Root, "data"));
  public static readonly string Address = "http://127.0.0.1:" + Port;

  static string Env(string name, string fallback) {
    var value = Environment.GetEnvironmentVariable(name);
    return string.IsNullOrEmpty(value) ? fallback : value;
  }

  [STAThread]
  static int Main(string[] args) {
    var command = args.Length > 0 ? args[0] : "";
    if (command == "--maos") return Hands.Run();
    if (command == "--inicio-com-windows") return Startup.Command(args.Length > 1 ? args[1] : "ver");
    if (command == Startup.Argument && !Startup.Wanted) return 0;

    bool first;
    using (var only = new Mutex(false, "Local\\JARVIS-" + Port, out first)) {
      // Um JARVIS por porta: quem chega depois só dá o recado ao que já está aberto.
      if (!first) {
        Signals.Send(command);
        return 0;
      }
      if (command == "--sair") return 0;
      try {
        return new TrayApp().Run(command);
      } catch (Exception error) {
        Log.Write("o programa parou", error);
        return 1;
      } finally {
        GC.KeepAlive(only);
      }
    }
  }
}

/// <summary>Recados entre uma cópia do programa e outra.</summary>
static class Signals {
  public static readonly string[] Names = { "sair", "falar", "abrir" };

  static EventWaitHandle Handle(string name) {
    return new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\JARVIS-" + Program.Port + "-" + name);
  }

  public static void Send(string command) {
    var name = command.TrimStart('-');
    if (Array.IndexOf(Names, name) < 0) return;
    using (var handle = Handle(name)) handle.Set();
  }

  public static void Listen(Action<string> received) {
    foreach (var each in Names) {
      var name = each;
      var handle = Handle(name);
      ThreadPool.RegisterWaitForSingleObject(handle, (state, timedOut) => received(name), null, -1, false);
    }
  }
}

/// <summary>Registro de erros do programa, sem nada do que a pessoa disse ou escreveu.</summary>
static class Log {
  static readonly object Gate = new object();

  public static void Write(string message, Exception error = null) {
    try {
      lock (Gate) {
        Directory.CreateDirectory(Program.DataDir);
        var file = Path.Combine(Program.DataDir, "jarvis-programa.log");
        var info = new FileInfo(file);
        if (info.Exists && info.Length > 512 * 1024) info.Delete();
        var line = DateTime.Now.ToString("dd/MM/yyyy HH:mm:ss") + "  " + message + (error == null ? "" : ": " + error);
        File.AppendAllText(file, line + Environment.NewLine, new UTF8Encoding(false));
      }
    } catch (IOException) {
      // sem onde escrever: segue
    } catch (UnauthorizedAccessException) {
      // idem
    }
  }
}
