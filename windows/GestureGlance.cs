using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;

/// <summary>
/// "Que gesto é esse?", "quantos dedos eu tô mostrando?": a câmera abre, ele olha as mãos por um
/// instante e ela fecha. A imagem não sai daqui: a resposta é o nome do gesto e a conta dos dedos.
/// </summary>
static class GestureGlance {
  /// <summary>Quanto espera uma mão aparecer e quanto olha para ela. A aberta pode ser o começo de um aceno, que leva mais tempo.</summary>
  const int PatienceMs = 4500, LookMs = 1000, OpenMs = 1700, WaveMs = 2800;
  /// <summary>Com o gesto visto em menos que esta parte das imagens, ele pode ser engano.</summary>
  const double Often = 0.4;

  public static object See() {
    if (Native.ScreenLocked()) throw new Hands.Refusal(Camera.Locked);
    return Camera.Away(Take);
  }

  static object Take() {
    var clock = Stopwatch.StartNew();
    var image = new Pixels();
    var mind = new GestureMind();
    var wave = new[] { new Meaning { Gesture = GestureMind.Wave, Key = GestureMind.Wave } };
    var looks = new List<Sight[]>();
    long first = 0;
    using (var reader = new HandReader(HandReader.Folder))
    using (var eyes = new CameraEyes()) {
      while (true) {
        var now = clock.ElapsedMilliseconds;
        if (looks.Count == 0 ? now > PatienceMs : now - first > (mind.Seeing == GestureMind.Wave ? WaveMs : looks[looks.Count - 1].Any(h => h.Open) ? OpenMs : LookMs)) break;
        if (!eyes.Next(image)) {
          Thread.Sleep(15);
          continue;
        }
        var hands = reader.Look(image, now);
        if (mind.Step(now, hands, reader.Blurs, wave) != null) return Json.Object("maos", new[] { One(GestureMind.Wave, 5) });
        if (hands.Count == 0) continue;
        if (looks.Count == 0) first = now;
        looks.Add(hands.OrderBy(h => h.At[9].X).ToArray());
      }
    }
    if (looks.Count == 0 && image.Bytes.Length > 0 && image.Light() < Camera.Dark) throw new Hands.Refusal(Camera.Black);
    var count = Usual(looks.Select(l => l.Length));
    looks.RemoveAll(l => l.Length != count);
    return Json.Object("maos", Enumerable.Range(0, count).Select(i => {
      var gesture = Usual(looks.Select(l => l[i].Gesture).Where(g => g.Length > 0));
      if (looks.Count(l => l[i].Gesture == gesture) < looks.Count * Often) gesture = null;
      return One(gesture ?? "", Usual(looks.Select(l => GestureRules.Raised(l[i]))));
    }).ToArray());
  }

  static object One(string gesture, int fingers) {
    return Json.Object("gesto", gesture, "dedos", fingers);
  }

  /// <summary>O que mais se repetiu. Sem nada, o vazio do tipo.</summary>
  static T Usual<T>(IEnumerable<T> all) {
    return all.GroupBy(x => x).OrderByDescending(g => g.Count()).Select(g => g.Key).FirstOrDefault();
  }
}
