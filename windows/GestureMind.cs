using System;
using System.Collections.Generic;

/// <summary>O que um gesto faz agora. Quem diz é o servidor, que sabe o que está acontecendo.</summary>
class Meaning {
  public string Gesture = "", Key = "", Text = "";
  /// <summary>Só vale com uma música tocando. Com ela em pausa, vale se houver este outro texto.</summary>
  public bool Music;
  public string Paused = "";
  /// <summary>Quanto tempo segurar, em ms. No aceno, não conta.</summary>
  public int Hold;
  /// <summary>Continuando a segurar, faz de novo.</summary>
  public bool Repeats;

  public static Meaning From(Dictionary<string, object> o) {
    return new Meaning {
      Gesture = Json.Text(o, "gesto"), Key = Json.Text(o, "vale"), Text = Json.Text(o, "texto"), Hold = Json.Int(o, "segura", 800),
      Music = Json.Bool(o, "musica"), Paused = Json.Text(o, "pausada"), Repeats = Json.Bool(o, "repete"),
    };
  }
}

/// <summary>
/// Separa o gesto de propósito do resto. Quem coça o rosto ou apoia o queixo passa por vários sem
/// querer: um gesto só vale com a mão parada, segurado por um instante, e precisa ser desfeito antes
/// de valer outra vez.
/// </summary>
class GestureMind {
  public const string Wave = "acenar";
  const string Palm = "mao";
  /// <summary>Some por menos que isto e volta: é o mesmo gesto. Uma imagem ruim não zera a conta.</summary>
  const int Blink = 280;
  /// <summary>Um gesto visto em menos imagens que isto pode ser engano.</summary>
  const int Fewest = 3;
  const int Again = 600, ShowAfter = 120;
  /// <summary>Mais rápido que isto, em palmas por segundo, a mão está de passagem.</summary>
  const double Passing = 2;
  /// <summary>Quem acena continua com a mão aberta no ar por um tempo: até ela sumir por isto, ainda é o mesmo aceno.</summary>
  const int Goodbye = 1000;

  readonly WaveCounter wave = new WaveCounter();
  string current = "", next = "";
  /// <summary>O que o gesto em curso fazia quando começou: se mudar, precisa ser refeito.</summary>
  string key = "";
  long since, seen, nextSince, movedAt, waving = long.MinValue / 2;
  int frames;
  bool spent;
  Sight last;
  long lastAt;

  /// <summary>O que vai acontecer se a pessoa continuar, e quanto já segurou, de 0 a 1. Nulo: nada.</summary>
  public Meaning Held { get; private set; }
  public double Share { get; private set; }
  /// <summary>A mão que faz o gesto, para desenhar.</summary>
  public Sight Hand { get; private set; }
  /// <summary>O gesto que a mão faz, valendo ou não.</summary>
  public string Seeing { get { return wave.Turns >= WaveCounter.Showing ? Wave : current; } }

  public void Reset() {
    wave.Reset();
    current = next = key = "";
    waving = long.MinValue / 2;
    spent = false;
    Held = null;
    Hand = null;
    last = null;
  }

  /// <summary>Uma imagem a mais. Devolve o que acabou de valer, ou nulo.</summary>
  public Meaning Step(long now, List<Sight> hands, List<Box> blurs, Meaning[] table) {
    Held = null;
    Hand = null;
    var still = now - waving < Goodbye;
    if (still) wave.Reset();
    if (still && (blurs.Count > 0 || hands.Exists(h => h.Open))) waving = now;
    var waved = !still && wave.Step(now, hands, blurs);
    var calling = Array.Find(table, m => m.Gesture == Wave);
    if (calling != null && wave.Turns >= WaveCounter.Showing) {
      Held = calling;
      Share = Math.Min(1, wave.Turns / (double)WaveCounter.Enough);
      Hand = wave.Hand;
      if (!waved) return null;
      wave.Reset();
      waving = now;
      spent = true;
      return calling;
    }

    string gesture;
    var hand = Choose(hands, table, out gesture);
    if (gesture != next) {
      next = gesture;
      nextSince = now;
    }
    if (hand != null && Moves(hand, now)) movedAt = now;
    if (gesture == current) {
      seen = now;
      frames++;
    } else if (current.Length == 0 || now - seen > Blink) {
      current = gesture;
      since = nextSince;
      seen = now;
      frames = 1;
      spent = false;
      key = KeyOf(table, current);
    }
    if (current.Length == 0) return null;
    if (still && current == Palm) spent = true;

    var meaning = Array.Find(table, m => m.Gesture == current);
    if ((meaning == null ? "" : meaning.Key) != key) spent = true;
    if (meaning == null || spent || gesture != current) return null;
    var held = now - Math.Max(since, movedAt);
    if (held < ShowAfter) return null;
    Held = meaning;
    Hand = hand;
    Share = Math.Min(1, held / (double)Math.Max(1, meaning.Hold));
    if (held < meaning.Hold || frames < Fewest) return null;
    if (meaning.Repeats) since = movedAt = now - meaning.Hold + Again;
    else spent = true;
    return meaning;
  }

  static string KeyOf(Meaning[] table, string gesture) {
    var meaning = Array.Find(table, m => m.Gesture == gesture);
    return meaning == null ? "" : meaning.Key;
  }

  /// <summary>Primeiro a mão que continua o gesto em curso, depois uma cujo gesto faz algo, depois a maior.</summary>
  Sight Choose(List<Sight> hands, Meaning[] table, out string gesture) {
    Sight best = null;
    var most = -1;
    gesture = "";
    foreach (var hand in hands) {
      var name = hand.Gesture.Length > 0 ? hand.Gesture : hand.Shape == current ? current : "";
      if (name.Length == 0) continue;
      var rank = name == current ? 2 : KeyOf(table, name).Length > 0 ? 1 : 0;
      if (rank <= most) continue;
      most = rank;
      best = hand;
      gesture = name;
    }
    return best;
  }

  bool Moves(Sight hand, long now) {
    var before = last;
    var took = now - lastAt;
    last = hand;
    lastAt = now;
    if (before == null || took > Blink * 2 || !before.Box.Meets(hand.Box)) return false;
    return (hand.At[9] - before.At[9]).Flat.Length / Math.Max(1, hand.Palm) * 1000 / Math.Max(1, took) > Passing;
  }
}

/// <summary>
/// Um aceno: a mão aberta que vai e volta para os lados. Com pouca luz ela sai borrada no caminho e só
/// aparece nas pontas, onde para por um instante. É nas pontas que se contam as voltas.
/// </summary>
class WaveCounter {
  /// <summary>Com quantas voltas o aviso aparece, e com quantas o aceno vale.</summary>
  public const int Showing = 2, Enough = 3;
  /// <summary>De uma volta para outra, e o aceno inteiro. Mais devagar que isto não é aceno; mais curto é um esbarrão.</summary>
  const int Between = 900, Shortest = 900;
  /// <summary>Quanto a mão anda para cada lado e quanto pode subir ou descer, em tamanhos dela mesma.</summary>
  const double Swing = 0.3, Drift = 0.7;

  int turns, direction, open, all;
  float extreme;
  double middle, side;
  long begun, lastTurn, lastAt = long.MinValue / 2;

  public int Turns { get { return turns; } }
  /// <summary>A última vez que a mão saiu nítida.</summary>
  public Sight Hand { get; private set; }

  public void Reset() {
    turns = direction = open = all = 0;
    Hand = null;
    lastAt = long.MinValue / 2;
  }

  /// <summary>Uma imagem a mais. Verdadeiro quando o aceno acabou de se completar.</summary>
  public bool Step(long now, List<Sight> hands, List<Box> blurs) {
    if (now - Math.Max(lastAt, lastTurn) > Between && turns > 0) Reset();
    var hand = hands.Find(h => h.Open) ?? (hands.Count > 0 ? hands[0] : null);
    if (hand == null && blurs.Count == 0) return false;
    var box = hand == null ? blurs[0] : hand.Box;
    float x = (box.Left + box.Right) / 2, y = (box.Top + box.Bottom) / 2;
    if (now - lastAt > Between || Math.Abs(y - middle) > side * Drift) {
      Reset();
      begun = lastTurn = now;
      extreme = x;
      middle = y;
      side = box.Side;
    }
    lastAt = now;
    all++;
    if (hand != null) {
      Hand = hand;
      if (hand.Open) open++;
      side += (box.Side - side) * 0.3;
    }
    middle += (y - middle) * 0.3;
    if (direction == 0 || (x - extreme) * direction < 0) {
      if (Math.Abs(x - extreme) < Swing * side) return false;
      if (direction != 0) turns++;
      direction = Math.Sign(x - extreme);
      extreme = x;
      lastTurn = now;
      return turns >= Enough && now - begun >= Shortest && open >= 2 && open * 3 >= all;
    }
    if ((x - extreme) * direction > 0) extreme = x;
    return false;
  }
}
