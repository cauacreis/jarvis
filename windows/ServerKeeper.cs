using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;

/// <summary>
/// Mantém o servidor no ar o tempo todo: liga quando falta e religa se ele cair. Quem sabe
/// ligar (Ollama, instalação depois de uma atualização, registros) é o scripts\jarvis.ps1.
/// </summary>
class ServerKeeper {
  /// <summary>Espera antes de cada nova tentativa seguida, para um erro que se repete não virar um laço.</summary>
  static readonly int[] RetrySeconds = { 0, 5, 20, 60, 300 };
  const int CheckMs = 5000;
  /// <summary>Com o computador ocupado, a resposta demora. Só depois de tantas consultas seguidas sem resposta o servidor conta como parado.</summary>
  const int LateChecks = 8;

  enum Answer { Ok, Late, Nobody }

  readonly ManualResetEvent stop = new ManualResetEvent(false);
  readonly AutoResetEvent check = new AutoResetEvent(false);
  Thread thread;
  int failures;

  public volatile bool Up;
  /// <summary>O servidor entrou no ar (true) ou saiu (false).</summary>
  public event Action<bool> Changed;
  /// <summary>Não ligou depois de algumas tentativas.</summary>
  public event Action GaveUp;

  public void Start() {
    thread = new Thread(Loop) { IsBackground = true, Name = "servidor" };
    thread.Start();
  }

  public void Stop() {
    stop.Set();
  }

  /// <summary>Confere agora, sem esperar a próxima volta.</summary>
  public void CheckNow() {
    check.Set();
  }

  void Loop() {
    var late = 0;
    while (!stop.WaitOne(0)) {
      var answer = Ask();
      late = answer == Answer.Late ? late + 1 : 0;
      var up = answer == Answer.Ok || (Up && answer == Answer.Late && late < LateChecks);
      if (up != Up) {
        Up = up;
        if (!up) Log.Write("o servidor saiu do ar");
        var changed = Changed;
        if (changed != null) changed(up);
      }
      if (up) {
        failures = 0;
        WaitHandle.WaitAny(new WaitHandle[] { stop, check }, CheckMs);
        continue;
      }
      if (WaitHandle.WaitAny(new WaitHandle[] { stop, check }, RetrySeconds[Math.Min(failures, RetrySeconds.Length - 1)] * 1000) == 0) return;
      if (Healthy()) continue;
      Launch();
      if (Healthy()) continue;
      failures++;
      Log.Write("o servidor não ligou (tentativa " + failures + ")");
      if (failures == 3) {
        var gaveUp = GaveUp;
        if (gaveUp != null) gaveUp();
      }
    }
  }

  public static bool Healthy() {
    return Ask() == Answer.Ok;
  }

  static Answer Ask() {
    try {
      var request = (HttpWebRequest)WebRequest.Create(Program.Address + "/api/health");
      request.Proxy = null;
      request.KeepAlive = false;
      request.Timeout = 3000;
      using (var response = (HttpWebResponse)request.GetResponse()) return response.StatusCode == HttpStatusCode.OK ? Answer.Ok : Answer.Nobody;
    } catch (WebException error) {
      // Porta fechada, ou com outro programa nela.
      return error.Status == WebExceptionStatus.ConnectFailure || error.Status == WebExceptionStatus.ProtocolError ? Answer.Nobody : Answer.Late;
    } catch (IOException) {
      return Answer.Late;
    }
  }

  void Launch() {
    using (var process = Script("jarvis.ps1", "-SoServidor")) {
      // Depois de uma atualização ele instala antes, e isso pode levar minutos.
      while (!process.WaitForExit(500)) if (stop.WaitOne(0)) return;
    }
  }

  /// <summary>Roda um script da pasta scripts, sem janela.</summary>
  public static Process Script(string name, string arguments = "") {
    var shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
    var file = Path.Combine(Path.Combine(Program.Root, "scripts"), name);
    return Process.Start(new ProcessStartInfo(shell, "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + file + "\" " + arguments) {
      UseShellExecute = false,
      CreateNoWindow = true,
      WorkingDirectory = Program.Root,
    });
  }
}
