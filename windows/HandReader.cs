using System;
using System.Collections.Generic;
using System.IO;

/// <summary>Uma imagem com quatro bytes por ponto: azul, verde, vermelho e um que não conta.</summary>
class Pixels {
  public byte[] Bytes = new byte[0];
  public int Width, Height;

  /// <summary>A média de luz, de 0 a 255, de uns pontos espalhados pela imagem.</summary>
  public double Light() {
    double sum = 0;
    int count = 0, size = Width * Height * 4;
    for (var i = 1; i < size; i += 4 * 97, count++) sum += Bytes[i];
    return count == 0 ? 0 : sum / count;
  }

  public void Resize(int width, int height) {
    if (Bytes.Length != width * height * 4) Bytes = new byte[width * height * 4];
    Width = width;
    Height = height;
  }

  /// <summary>
  /// Recorta, gira e muda de tamanho numa conta só: o ponto (x, y) da saída vem de (ax - by + c, bx + ay + d),
  /// com o passo da vertical multiplicado por "tall". Encolhendo, tira a média dos pontos do caminho.
  /// O que cai fora da imagem é preto.
  /// </summary>
  public void Sample(float a, float b, float c, float d, float tall, int width, int height, float less, float over, bool planes, float[] into) {
    var step = Math.Sqrt(a * a + b * b);
    int across = Steps(step), down = Steps(step * tall), area = width * height;
    var share = 1f / (across * down);
    int right = Width - 1, bottom = Height - 1, stride = Width * 4;
    var bytes = Bytes;
    for (int y = 0, at = 0; y < height; y++) {
      for (var x = 0; x < width; x++, at++) {
        float blue = 0, green = 0, red = 0;
        for (var j = 0; j < down; j++) {
          var v = (y + (j + 0.5f) / down) * tall;
          for (var i = 0; i < across; i++) {
            var u = x + (i + 0.5f) / across;
            float px = a * u - b * v + c, py = b * u + a * v + d;
            if (px < 0 || py < 0 || px >= Width || py >= Height) continue;
            if (across > 1 || down > 1) {
              var near = (int)py * stride + (int)px * 4;
              blue += bytes[near];
              green += bytes[near + 1];
              red += bytes[near + 2];
              continue;
            }
            px = Math.Max(0, px - 0.5f);
            py = Math.Max(0, py - 0.5f);
            int left = (int)px, top = (int)py;
            float fx = px - left, fy = py - top, e = (1 - fx) * (1 - fy), f = fx * (1 - fy), g = (1 - fx) * fy, h = fx * fy;
            int p = top * stride + left * 4, q = left < right ? p + 4 : p, r = top < bottom ? p + stride : p, s = r + q - p;
            blue += bytes[p] * e + bytes[q] * f + bytes[r] * g + bytes[s] * h;
            green += bytes[p + 1] * e + bytes[q + 1] * f + bytes[r + 1] * g + bytes[s + 1] * h;
            red += bytes[p + 2] * e + bytes[q + 2] * f + bytes[r + 2] * g + bytes[s + 2] * h;
          }
        }
        var to = planes ? at : at * 3;
        var next = planes ? area : 1;
        into[to] = (red * share - less) * over;
        into[to + next] = (green * share - less) * over;
        into[to + 2 * next] = (blue * share - less) * over;
      }
    }
  }

  static int Steps(double scale) {
    return Math.Max(1, Math.Min(6, (int)Math.Round(scale)));
  }
}

/// <summary>Um lugar na imagem. A profundidade usa a mesma medida e só vale de um ponto da mão para outro.</summary>
struct Spot {
  public float X, Y, Z;

  public static Spot operator -(Spot a, Spot b) {
    return new Spot { X = a.X - b.X, Y = a.Y - b.Y, Z = a.Z - b.Z };
  }

  public double Length { get { return Math.Sqrt(X * X + Y * Y + Z * Z); } }
  /// <summary>Como se vê na imagem, sem a profundidade.</summary>
  public Spot Flat { get { return new Spot { X = X, Y = Y }; } }

  /// <summary>O ângulo entre duas direções, de 0 a 180 graus.</summary>
  public static double Between(Spot a, Spot b) {
    var lengths = a.Length * b.Length;
    return lengths < 1e-6 ? 0 : Math.Acos(Math.Max(-1, Math.Min(1, (a.X * b.X + a.Y * b.Y + a.Z * b.Z) / lengths))) * 180 / Math.PI;
  }
}

struct Box {
  public float Left, Top, Right, Bottom;
  public float Width { get { return Right - Left; } }
  public float Height { get { return Bottom - Top; } }
  public float Side { get { return Math.Max(Width, Height); } }

  public static Box Around(Spot[] spots) {
    var box = new Box { Left = float.MaxValue, Top = float.MaxValue, Right = float.MinValue, Bottom = float.MinValue };
    foreach (var s in spots) {
      box.Left = Math.Min(box.Left, s.X);
      box.Right = Math.Max(box.Right, s.X);
      box.Top = Math.Min(box.Top, s.Y);
      box.Bottom = Math.Max(box.Bottom, s.Y);
    }
    return box;
  }

  /// <summary>As duas marcam a mesma mão?</summary>
  public bool Meets(Box other) {
    float w = Math.Min(Right, other.Right) - Math.Max(Left, other.Left), h = Math.Min(Bottom, other.Bottom) - Math.Max(Top, other.Top);
    return w > 0 && h > 0 && w * h > 0.3f * Math.Min(Width * Height, other.Width * other.Height);
  }
}

/// <summary>O que se leu de uma mão numa imagem.</summary>
class Sight {
  /// <summary>
  /// Os 21 pontos: 0 é o pulso; o polegar vai de 1 a 4, e cada dedo seguinte tem mais quatro, da
  /// palma até a ponta.
  /// </summary>
  public Spot[] At;
  /// <summary>De 0 a 1: há mesmo uma mão ali?</summary>
  public float Present;
  public Box Box;
  /// <summary>O gesto em que os pontos e o classificador concordam. Vazio: nenhum.</summary>
  public string Gesture = "";
  /// <summary>O gesto só pelos pontos: continua um que já começou, mas não começa nenhum.</summary>
  public string Shape = "";
  /// <summary>Três dedos esticados ou mais, para o aceno, que sai borrado.</summary>
  public bool Open;
  /// <summary>Da última vez que o detector também viu uma mão ali.</summary>
  public long Confirmed;

  public double Palm { get { return ((At[5] - At[0]).Length + (At[9] - At[0]).Length + (At[17] - At[0]).Length) / 3; } }
}

/// <summary>
/// Acha as mãos numa imagem e diz que gesto cada uma faz. São três reconhecedores pequenos: um acha,
/// um marca os 21 pontos e um dá nome ao gesto. As contas de tamanho e cor são as que cada um espera.
/// </summary>
class HandReader : IDisposable {
  /// <summary>Mão menor que isto na altura da imagem é de alguém longe, ou engano.</summary>
  const float Smallest = 0.07f;
  const float Found = 0.5f, Real = 0.6f;
  /// <summary>Quanto o recorte do classificador passa da mão marcada pelos pontos. Das folgas medidas, a que mais acertou.</summary>
  const float Margin = 0.2f;
  const int FindEvery = 500, Forget = 1600, Most = 2;

  readonly Network finder, marker, namer;
  readonly float[] small = new float[3 * 320 * 240], square = new float[3 * 224 * 224], crop = new float[3 * 128 * 128];
  List<Sight> hands = new List<Sight>();
  readonly List<Box> blurs = new List<Box>();
  long found;

  /// <summary>Os reconhecedores vêm junto com o programa.</summary>
  public static string Folder { get { return Path.Combine(Program.Root, "windows", "gestos"); } }

  public HandReader(string folder) {
    finder = new Network(Path.Combine(folder, "hand_detector.onnx"), 1, 3, 240, 320);
    marker = new Network(Path.Combine(folder, "handpose_estimation_mediapipe_2023feb.onnx"), 1, 224, 224, 3);
    namer = new Network(Path.Combine(folder, "crops_classifier.onnx"), 1, 3, 128, 128);
  }

  /// <summary>Esquece as mãos que vinha seguindo.</summary>
  public void Reset() {
    hands.Clear();
    found = long.MinValue / 2;
  }

  /// <summary>Mãos que o detector viu nesta imagem, mas borradas demais para marcar os pontos.</summary>
  public List<Box> Blurs { get { return blurs; } }

  /// <summary>As mãos desta imagem, da maior para a menor. "now" em milissegundos.</summary>
  public List<Sight> Look(Pixels image, long now) {
    var kept = new List<Sight>();
    blurs.Clear();
    foreach (var before in hands) {
      var hand = Follow(image, before.At);
      if (hand.Present < Real || now - before.Confirmed > Forget) continue;
      hand.Confirmed = before.Confirmed;
      kept.Add(hand);
    }
    if (kept.Count == 0 || now - found >= FindEvery) {
      found = now;
      foreach (var box in Find(image)) {
        var known = kept.Find(h => h.Box.Meets(box));
        if (known != null) {
          known.Confirmed = now;
          continue;
        }
        if (kept.Count >= Most) continue;
        var hand = Start(image, box);
        if (hand.Present < Real) {
          if (box.Side >= Smallest * image.Height) blurs.Add(box);
          continue;
        }
        hand.Confirmed = now;
        kept.Add(hand);
      }
    }
    kept.RemoveAll(h => h.Box.Side < Smallest * image.Height);
    kept.Sort((a, b) => b.Box.Side.CompareTo(a.Box.Side));
    foreach (var hand in kept) GestureRules.Read(hand, Name(image, hand.Box));
    return hands = kept;
  }

  /// <summary>As mãos que o detector vê, da maior para a menor. Ele foi treinado com a imagem esticada até 320x240.</summary>
  List<Box> Find(Pixels image) {
    float sx = image.Width / 320f, sy = image.Height / 240f;
    image.Sample(sx, 0, 0, 0, sy / sx, 320, 240, 127, 1 / 128f, true, small);
    var got = finder.Run(small, "boxes", "scores");
    var boxes = new List<Box>();
    for (var i = 0; i < got[1].Length; i++) {
      if (got[1][i] < Found) continue;
      boxes.Add(new Box { Left = got[0][i * 4] * image.Width, Top = got[0][i * 4 + 1] * image.Height, Right = got[0][i * 4 + 2] * image.Width, Bottom = got[0][i * 4 + 3] * image.Height });
    }
    boxes.Sort((a, b) => b.Side.CompareTo(a.Side));
    return boxes;
  }

  /// <summary>A probabilidade de cada nome que o classificador conhece.</summary>
  float[] Name(Pixels image, Box box) {
    var side = box.Side * (1 + Margin);
    image.Sample(side / 128, 0, (box.Left + box.Right - side) / 2, (box.Top + box.Bottom - side) / 2, 1, 128, 128, 127, 1 / 128f, true, crop);
    var values = namer.Run(crop, "labels")[0];
    float most = float.MinValue, sum = 0;
    foreach (var v in values) most = Math.Max(most, v);
    for (var i = 0; i < values.Length; i++) sum += values[i] = (float)Math.Exp(values[i] - most);
    for (var i = 0; i < values.Length; i++) values[i] /= sum;
    return values;
  }

  /// <summary>Os pontos da mão num quadrado girado: "angle" é para onde ela aponta, zero para cima.</summary>
  Sight Mark(Pixels image, float x, float y, float side, float angle) {
    float step = side / 224, cos = (float)Math.Cos(angle) * step, sin = (float)Math.Sin(angle) * step;
    float c = x - (cos - sin) * 112, f = y - (sin + cos) * 112;
    image.Sample(cos, sin, c, f, 1, 224, 224, 0, 1 / 255f, false, square);
    var got = marker.Run(square, "Identity", "Identity_1");
    var spots = new Spot[21];
    for (var i = 0; i < 21; i++) {
      float u = got[0][i * 3], v = got[0][i * 3 + 1];
      spots[i] = new Spot { X = cos * u - sin * v + c, Y = sin * u + cos * v + f, Z = got[0][i * 3 + 2] * step };
    }
    return new Sight { At = spots, Present = got[1][0], Box = Box.Around(spots) };
  }

  /// <summary>
  /// Sem saber para onde a mão aponta, tenta de pé, deitada para os dois lados e de cabeça para baixo.
  /// A segunda leitura, já com a mão endireitada, acerta melhor os dedos.
  /// </summary>
  Sight Start(Pixels image, Box box) {
    float x = (box.Left + box.Right) / 2, y = (box.Top + box.Bottom) / 2;
    Sight best = null;
    foreach (var turn in new[] { 0, 1, -1, 2 }) {
      var hand = Mark(image, x, y, box.Side * 1.5f, (float)(turn * Math.PI / 2));
      if (best == null || hand.Present > best.Present) best = hand;
      if (best.Present > 0.9f) break;
    }
    return best.Present < Real ? best : Follow(image, best.At);
  }

  /// <summary>Com os pontos de antes, o recorte certo para agora: a mão de pé e com folga.</summary>
  Sight Follow(Pixels image, Spot[] p) {
    float mx = (p[5].X + p[9].X * 2 + p[13].X) / 4, my = (p[5].Y + p[9].Y * 2 + p[13].Y) / 4;
    var angle = (float)Math.Atan2(mx - p[0].X, p[0].Y - my);
    float cos = (float)Math.Cos(-angle), sin = (float)Math.Sin(-angle);
    // Só a palma e as juntas de baixo contam: dedo esticado não muda o recorte.
    var straight = new List<Spot>();
    foreach (var i in new[] { 0, 1, 2, 3, 5, 6, 9, 10, 13, 14, 17, 18 }) straight.Add(new Spot { X = p[i].X * cos - p[i].Y * sin, Y = p[i].X * sin + p[i].Y * cos });
    var box = Box.Around(straight.ToArray());
    float x = (box.Left + box.Right) / 2, y = (box.Top + box.Bottom) / 2 - 0.1f * box.Height;
    cos = (float)Math.Cos(angle);
    sin = (float)Math.Sin(angle);
    return Mark(image, x * cos - y * sin, x * sin + y * cos, box.Side * 2, angle);
  }

  public void Dispose() {
    finder.Dispose();
    marker.Dispose();
    namer.Dispose();
  }
}
