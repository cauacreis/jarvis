using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;

/// <summary>O que o aviso na tela mostra de um gesto em curso.</summary>
class GestureView {
  public string Text = "", Help = "";
  /// <summary>Quanto já segurou, de 0 a 1.</summary>
  public double Share;
  /// <summary>Os pontos da mão, para desenhar.</summary>
  public Spot[] Hand;
}

/// <summary>
/// Vê os gestos pela câmera, numa linha só sua. Cada imagem fica nesta memória até a seguinte chegar:
/// nada é gravado nem mandado a ninguém, e o que sai daqui é o nome do gesto. A câmera só fica aberta
/// enquanto o servidor pede, e fecha com a tela bloqueada ou apagada e quando outro programa a usa.
/// </summary>
sealed class GestureWatcher {
  /// <summary>De quanto em quanto tempo olha, em ms: sem mão nenhuma, com uma mão, e com uma mão parada à toa.</summary>
  const int Quiet = 230, Busy = 60, Resting = 230;
  /// <summary>Sem nada se mexer, procura uma mão mesmo assim depois disto.</summary>
  const int LookAnyway = 1200;
  /// <summary>A mão sumiu ou descansa há tanto tempo: volta ao passo lento.</summary>
  const int Linger = 1500, RestAfter = 2500;
  const int Stalled = 5000, AfterOthers = 1500, DarkAfter = 4000, LockEvery = 2000;
  static readonly int[] Retry = { 3000, 15000, 60000 };
  /// <summary>Quanto tempo a mão aberta continua a música que ela mesma pausou.</summary>
  const int ResumeWithin = 30 * 60 * 1000, MusicEvery = 700;
  const double Dark = 9;

  readonly string folder;
  readonly AutoResetEvent wake = new AutoResetEvent(false);
  readonly Stopwatch clock = Stopwatch.StartNew();
  readonly Pixels image = new Pixels();
  readonly Stir stir = new Stir();
  readonly GestureMind mind = new GestureMind();
  Thread thread;
  CameraUsers users;
  CameraEyes eyes;
  HandReader reader;

  // Escritos por quem manda, lidos pela linha da câmera.
  volatile Meaning[] table = new Meaning[0];
  volatile bool wanted, away, dimmed, taken, stopping;

  long takenUntil, lockAt, frameAt, lookedAt, handAt, restAt, lightAt, musicAt = -MusicEvery, pausedAt = -ResumeWithin;
  Spot restSpot;
  bool playing, paused;
  string told = "";
  bool showing;

  /// <summary>Um gesto que valeu: o nome e o que ele fazia, como o servidor mandou.</summary>
  public event Action<string, string> Made;
  /// <summary>Como está a câmera ("aberta", "fechada", "ocupada" ou "falhou") e o que dizer disso.</summary>
  public event Action<string, string> Changed;
  /// <summary>O gesto em curso, ou nulo quando não há mais nada a mostrar.</summary>
  public event Action<GestureView> Shown;

  public GestureWatcher(string folder) {
    this.folder = folder;
  }

  /// <summary>O que o servidor quer agora: a câmera aberta ou não, e o que cada gesto faz.</summary>
  public void Use(bool camera, Meaning[] meanings) {
    table = meanings;
    wanted = camera;
    if (camera && thread == null) {
      thread = new Thread(Work) { IsBackground = true, Name = "Gestos", Priority = ThreadPriority.BelowNormal };
      thread.Start();
    }
    wake.Set();
  }

  /// <summary>A tela foi bloqueada: quem está na frente pode não ser o dono.</summary>
  public void Lock(bool on) {
    away = on;
    wake.Set();
  }

  /// <summary>A tela apagou: não tem ninguém olhando.</summary>
  public void Dim(bool on) {
    dimmed = on;
    wake.Set();
  }

  public void Stop() {
    stopping = true;
    wake.Set();
    if (thread != null) thread.Join(4000);
  }

  void Work() {
    var failures = 0;
    try {
      users = new CameraUsers(others => {
        if (!others && taken) Interlocked.Exchange(ref takenUntil, clock.ElapsedMilliseconds + AfterOthers);
        taken = others;
        wake.Set();
      });
    } catch (Exception error) {
      // Sem saber quando sair da frente dos outros, melhor não ficar com a câmera.
      Log.Write("o Windows não avisa quem usa a câmera", error);
      Tell("falhou", "Este Windows não avisa quando outro programa usa a câmera, e sem isso eu não a deixo aberta.");
      return;
    }
    while (!stopping) {
      try {
        if (!wanted || away || dimmed || Locked()) {
          Close();
          Tell("fechada", "");
          wake.WaitOne(away || dimmed || !wanted ? Timeout.Infinite : 2000);
          continue;
        }
        var wait = Interlocked.Read(ref takenUntil) - clock.ElapsedMilliseconds;
        if (taken || wait > 0) {
          Close();
          Tell("ocupada", "");
          wake.WaitOne(taken ? Timeout.Infinite : (int)wait);
          continue;
        }
        if (eyes == null) Open();
        wake.WaitOne(Pace());
        var now = clock.ElapsedMilliseconds;
        if (!eyes.Next(image)) {
          if (now - frameAt > Stalled) throw new TimeoutException("a câmera parou de mandar imagens");
          continue;
        }
        frameAt = now;
        failures = 0;
        Read(now);
      } catch (Exception error) {
        Close();
        var known = error as Hands.Refusal;
        if (known == null) Log.Write("a câmera dos gestos falhou", error);
        // Uma falha solta não vira aviso: abrir de novo costuma resolver.
        if (known != null || failures > 0) Tell("falhou", known != null ? known.Message : "A câmera não está respondendo.");
        wake.WaitOne(Retry[Math.Min(failures++, Retry.Length - 1)]);
      }
    }
    Close();
    users.Stop();
    if (reader != null) reader.Dispose();
  }

  /// <summary>Se o aviso de tela bloqueada se perder, isto ainda fecha a câmera.</summary>
  bool Locked() {
    var now = clock.ElapsedMilliseconds;
    if (eyes != null && now - lockAt < LockEvery) return false;
    lockAt = now;
    return Native.ScreenLocked();
  }

  void Open() {
    if (reader == null) reader = new HandReader(folder);
    eyes = new CameraEyes();
    var now = clock.ElapsedMilliseconds;
    frameAt = lightAt = now;
    handAt = lookedAt = now - LookAnyway;
    reader.Reset();
    mind.Reset();
    stir.Reset();
    Tell("aberta", "");
  }

  void Close() {
    if (eyes == null) return;
    eyes.Dispose();
    eyes = null;
    Show(null);
  }

  int Pace() {
    var now = clock.ElapsedMilliseconds;
    if (now - handAt > Linger) return Quiet;
    return now - restAt > RestAfter ? Resting : Busy;
  }

  void Read(long now) {
    var moved = stir.Moved(image);
    if (stir.Light >= Dark) lightAt = now;
    Tell("aberta", now - lightAt > DarkAfter ? "Está escuro demais para ver os seus gestos." : "");

    var near = now - handAt <= Linger;
    if (!near && !moved && now - lookedAt < LookAnyway) return;
    lookedAt = now;
    stir.Remember();
    var hands = reader.Look(image, now);
    if (hands.Count > 0 || reader.Blurs.Count > 0) {
      if (!near) restAt = now;
      handAt = now;
    }
    if (reader.Blurs.Count > 0 || hands.Exists(h => h.Shape.Length > 0) || (hands.Count > 0 && Wanders(hands[0]))) restAt = now;

    var meanings = Now(now, hands.Count > 0);
    var made = mind.Step(now, hands, reader.Blurs, meanings);
    var held = mind.Held;
    if (held != null) {
      var waving = held.Gesture == GestureMind.Wave;
      Show(new GestureView { Text = held.Text, Help = waving ? "Continue acenando" : "Segure a mão parada", Share = mind.Share, Hand = mind.Hand == null ? null : mind.Hand.At });
    } else if (made == null) {
      Show(null);
    }
    if (made == null) return;
    if (made.Music) {
      // A mesma mão que pausa também continua, por um tempo. Música parada por outro motivo ela não liga.
      pausedAt = playing ? now : -ResumeWithin;
      musicAt = now - MusicEvery;
    }
    var tell = Made;
    if (tell != null) tell(made.Gesture, made.Key);
  }

  /// <summary>A mão saiu de onde descansava?</summary>
  bool Wanders(Sight hand) {
    var here = hand.At[9];
    if ((here - restSpot).Flat.Length < hand.Box.Side * 0.4) return false;
    restSpot = here;
    return true;
  }

  /// <summary>O que vale agora: os gestos da música dependem de ela estar tocando.</summary>
  Meaning[] Now(long now, bool hand) {
    var all = table;
    if (!Array.Exists(all, m => m.Music)) return all;
    if (hand && now - musicAt >= MusicEvery) {
      musicAt = now;
      playing = Music.Playing;
      paused = !playing && now - pausedAt < ResumeWithin && Music.Paused;
    }
    var some = new List<Meaning>();
    foreach (var m in all) {
      if (!m.Music || playing) some.Add(m);
      else if (paused && m.Paused.Length > 0) some.Add(new Meaning { Gesture = m.Gesture, Key = m.Key, Text = m.Paused, Hold = m.Hold, Music = true, Paused = m.Paused });
    }
    return some.ToArray();
  }

  void Show(GestureView view) {
    if (view == null && !showing) return;
    showing = view != null;
    var shown = Shown;
    if (shown != null) shown(view);
  }

  void Tell(string state, string message) {
    var now = state + "\n" + message;
    if (now == told) return;
    told = now;
    var changed = Changed;
    if (changed != null) changed(state, message);
  }

  /// <summary>
  /// Algo mudou na frente da câmera desde a última procura? A imagem vira uma grade grossa: uma mão que
  /// aparece muda vários quadrados, e a luz que varia muda todos por igual, o que não conta.
  /// </summary>
  sealed class Stir {
    const int Across = 48, Down = 27, Points = 4, Enough = 3;
    const float Difference = 8;

    readonly float[] now = new float[Across * Down], before = new float[Across * Down];
    float thenLight;
    bool fresh = true;

    public float Light { get; private set; }

    public void Reset() {
      fresh = true;
    }

    public void Remember() {
      Array.Copy(now, before, now.Length);
      thenLight = Light;
      fresh = false;
    }

    public bool Moved(Pixels image) {
      float wide = image.Width / (float)Across, tall = image.Height / (float)Down, sum = 0;
      for (int y = 0, at = 0; y < Down; y++) {
        for (var x = 0; x < Across; x++, at++) {
          float cell = 0;
          for (var j = 0; j < Points; j++) {
            var row = (int)((y + (j + 0.5f) / Points) * tall) * image.Width;
            for (var i = 0; i < Points; i++) cell += image.Bytes[(row + (int)((x + (i + 0.5f) / Points) * wide)) * 4 + 1];
          }
          sum += now[at] = cell / (Points * Points);
        }
      }
      Light = sum / now.Length;
      if (fresh) return true;
      var changed = 0;
      for (var i = 0; i < now.Length; i++) if (Math.Abs(now[i] - Light - before[i] + thenLight) > Difference) changed++;
      return changed >= Enough;
    }
  }
}
