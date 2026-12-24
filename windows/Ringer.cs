using System;
using System.Collections.Generic;

/// <summary>
/// O som dos lembretes: um toque só, baixo, ou o do alarme e o do timer, que se repetem e crescem
/// até alguém responder. São feitos por conta, sem arquivo. Toda volta termina em silêncio, para
/// o microfone conseguir ouvir quem chama por cima.
/// </summary>
class Ringer : Player {
  /// <summary>Com o som do Windows mudo ou mais baixo do que isto, ninguém acordaria.</summary>
  const int LowestVolume = 40;
  /// <summary>Quanto leva para sumir quando alguém responde: na hora, mas sem estalo.</summary>
  const float FadeStep = 1f / (Rate * 0.04f);
  const int AfterVoice = Rate * 4 / 10;

  class Pattern {
    public float[] Wave;
    public bool Loops, Rouses;
    public double First, Step, Most;

    public float Gain(int turn) {
      return (float)Math.Min(Most, First + Step * turn);
    }
  }

  const double E5 = 659.26, Gs5 = 830.61, B5 = 987.77, E6 = 1318.51;
  static readonly Pattern Soft = new Pattern { Wave = Render(1.8, 0.32, 0, E5, 0.17, B5), First = 0.18, Most = 0.18 };
  static readonly Pattern Alarm = new Pattern { Wave = Render(3.2, 0.16, 0, E5, 0.13, Gs5, 0.26, B5, 0.39, E6, 0.78, E5, 0.91, Gs5, 1.04, B5, 1.17, E6), Loops = true, Rouses = true, First = 0.12, Step = 0.05, Most = 0.55 };
  static readonly Pattern Timer = new Pattern { Wave = Render(1.8, 0.06, 0, B5, 0.15, B5, 0.3, B5), Loops = true, First = 0.15, Step = 0.04, Most = 0.4 };

  readonly object gate = new object(), volumeGate = new object();
  /// <summary>Ele está falando: o toque espera.</summary>
  readonly Func<bool> talking;
  Pattern now, next;
  int at, turn;
  float level;
  bool leaving;
  bool rousing, raised;
  int volumeBefore;
  bool mutedBefore;

  public Ringer(Func<bool> talking) : base("o toque do lembrete", Wasapi.Alerts) {
    this.talking = talking;
  }

  public override bool Busy {
    get { lock (gate) return now != null; }
  }

  /// <summary>"alarme" ou "timer" tocam até chamar de novo com vazio.</summary>
  public void Ring(string kind) {
    var wanted = kind == "alarme" ? Alarm : kind == "timer" ? Timer : null;
    lock (gate) {
      if (now != null && now == wanted && !leaving) return;
      if (now != null && (now.Loops || wanted != null)) {
        next = wanted;
        leaving = true;
        return;
      }
      if (wanted == null || now != null) return;
      Begin(wanted);
    }
    Wake();
  }

  /// <summary>Um toque só.</summary>
  public void Chime() {
    lock (gate) {
      if (now != null) return;
      Begin(Soft);
    }
    Wake();
  }

  public override void Stop() {
    base.Stop();
    PutVolumeBack();
  }

  void Begin(Pattern pattern) {
    now = pattern;
    next = null;
    at = turn = 0;
    level = 1;
    leaving = false;
  }

  /// <summary>Sem alto-falante: o toque só passou; o alarme tenta de novo, no aparelho que aparecer.</summary>
  protected override void OnSilence() {
    lock (gate) if (now != null && (leaving || !now.Loops)) now = null;
  }

  protected override byte[] Next(int count) {
    var output = new byte[count];
    var waits = talking();
    lock (gate) {
      // Um toque só que ia começar espera a voz; o que já começou acaba de soar por baixo dela.
      var holds = waits && now != null && !now.Loops && at <= 0;
      if (holds) at = -AfterVoice;
      for (var i = 0; !holds && i + 1 < count && now != null; i += 2) {
        var open = !leaving && !(waits && now.Loops);
        level = open ? Math.Min(1, level + FadeStep) : Math.Max(0, level - FadeStep);
        if (!open && level <= 0) {
          if (leaving) {
            if (next == null) now = null;
            else Begin(next);
            continue;
          }
          // Recomeça do início, um instante depois da voz.
          at = -AfterVoice;
          break;
        }
        if (at >= 0) {
          var sample = (short)(now.Wave[at] * now.Gain(turn) * level * short.MaxValue);
          output[i] = (byte)sample;
          output[i + 1] = (byte)(sample >> 8);
        }
        if (++at < now.Wave.Length) continue;
        at = 0;
        turn++;
        if (!now.Loops) now = null;
      }
    }
    Level = Loudness(output, count);
    return output;
  }

  // O volume do Windows, só no alarme

  protected override void Tend() {
    bool rouses;
    lock (gate) rouses = now != null && now.Rouses;
    if (rouses == rousing) return;
    rousing = rouses;
    if (rouses) RaiseVolume();
    else PutVolumeBack();
  }

  void RaiseVolume() {
    lock (volumeGate) {
      try {
        var volume = Volume.Read();
        volumeBefore = Json.Int(volume, "nivel");
        mutedBefore = Json.Bool(volume, "mudo");
        if (volumeBefore >= LowestVolume && !mutedBefore) return;
        Volume.Change(Math.Max(LowestVolume, volumeBefore), null, false);
        raised = true;
      } catch (Exception error) {
        Log.Write("não deu para levantar o volume do alarme", error);
      }
    }
  }

  /// <summary>Volta como estava, a não ser que a pessoa tenha mexido enquanto tocava.</summary>
  void PutVolumeBack() {
    lock (volumeGate) {
      if (!raised) return;
      raised = false;
      try {
        var volume = Volume.Read();
        if (Json.Bool(volume, "mudo") || Json.Int(volume, "nivel") != Math.Max(LowestVolume, volumeBefore)) return;
        Volume.Change(volumeBefore, null, mutedBefore);
      } catch (Exception error) {
        Log.Write("não deu para voltar o volume de antes do alarme", error);
      }
    }
  }

  /// <summary>Uma volta do toque, com o pico em 1. As notas vêm em pares: quando começa e a frequência.</summary>
  static float[] Render(double seconds, double decay, params double[] notes) {
    var wave = new double[(int)(seconds * Rate)];
    for (var n = 0; n < notes.Length; n += 2) {
      var start = (int)(notes[n] * Rate);
      var turnsPerSample = 2 * Math.PI * notes[n + 1] / Rate;
      for (var i = start; i < wave.Length; i++) {
        var t = (i - start) / (double)Rate;
        var phase = turnsPerSample * (i - start);
        // Como um sino pequeno: os sons agudos somem antes.
        wave[i] += Math.Min(1, t / 0.006) * (Math.Sin(phase) * Math.Exp(-t / decay) + 0.28 * Math.Sin(2 * phase) * Math.Exp(-t / (decay * 0.5)) + 0.1 * Math.Sin(3 * phase) * Math.Exp(-t / (decay * 0.3)));
      }
    }
    var peak = 0.0;
    foreach (var sample in wave) peak = Math.Max(peak, Math.Abs(sample));
    var ending = Rate / 5;
    var pcm = new float[wave.Length];
    for (var i = 0; i < wave.Length; i++) pcm[i] = (float)(wave[i] / peak * Math.Min(1, (wave.Length - i) / (double)ending));
    return pcm;
  }
}
