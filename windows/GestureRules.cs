using System;
using System.Collections.Generic;

/// <summary>
/// Que gesto a mão faz. Duas opiniões que não se conhecem precisam concordar: a dos dedos esticados
/// e dobrados, contada pelos pontos, e a do classificador. Cada uma erra em lugares diferentes, e
/// em 252 fotos as duas juntas só erraram uma vez.
/// </summary>
static class GestureRules {
  /// <summary>Os nomes do classificador, na ordem em que ele responde.</summary>
  static readonly string[] Names = (
    "hand_down,hand_right,hand_left,thumb_index,thumb_left,thumb_right,thumb_down,half_up,half_left,half_right,half_down,part_hand_heart,part_hand_heart2,fist_inverted,two_left,two_right,two_down," +
    "grabbing,grip,point,call,three3,little_finger,middle_finger,dislike,fist,four,like,mute,ok,one,palm,peace,peace_inverted,rock,stop,stop_inverted,three,three2,two_up,two_up_inverted,three_gun," +
    "one_left,one_right,one_down").Split(',');

  /// <summary>Como o classificador chama cada gesto daqui.</summary>
  static readonly Dictionary<string, int[]> Family = new Dictionary<string, int[]> {
    { "mao", Of("palm", "stop") }, { "joinha", Of("like") }, { "negativo", Of("dislike") }, { "paz", Of("peace", "peace_inverted") }, { "ok", Of("ok") }, { "rock", Of("rock") },
    { "ligar", Of("call") }, { "punho", Of("fist") }, { "um", Of("one", "point") }, { "dois", Of("two_up", "two_up_inverted") }, { "tres", Of("three", "three3", "three2", "three_gun") }, { "quatro", Of("four") },
    { "silencio", Of("mute") },
  };
  static readonly int[] OpenHand = Of("palm", "stop", "stop_inverted", "four");

  const float Agrees = 0.3f, VerySure = 0.8f;

  static int[] Of(params string[] names) {
    return Array.ConvertAll(names, n => Array.IndexOf(Names, n));
  }

  static float Weight(float[] names, int[] which) {
    float sum = 0;
    foreach (var i in which) sum += names[i];
    return sum;
  }

  public static void Read(Sight hand, float[] names) {
    hand.Shape = Shape(hand.At);
    hand.Open = Fingers(hand.At) >= 3 || Weight(names, OpenHand) > Agrees;
    // O dedo nos lábios tem a mesma forma do dedo em pé: quem vê a boca é o classificador.
    if (OnlyIndex(hand.At) && Weight(names, Family["silencio"]) > VerySure) hand.Gesture = hand.Shape = "silencio";
    else hand.Gesture = hand.Shape.Length > 0 && Weight(names, Family[hand.Shape]) > Agrees ? hand.Shape : "";
  }

  /// <summary>Quantos dedos estão esticados, sem contar o polegar.</summary>
  static int Fingers(Spot[] p) {
    var open = 0;
    foreach (var first in new[] { 5, 9, 13, 17 }) if (Straight(p, first)) open++;
    return open;
  }

  /// <summary>
  /// Quantos dedos estão levantados, com o polegar. Em 219 mãos, só pelos pontos, a conta saiu errada em
  /// 38: quando há um gesto reconhecido, é por ele que se deve contar.
  /// </summary>
  public static int Raised(Sight hand) {
    var p = hand.At;
    var thumb = (p[4] - p[17]).Length > 0.9 * hand.Palm && Spot.Between(p[3] - p[2], p[4] - p[3]) < 50;
    return Fingers(p) + (thumb ? 1 : 0);
  }

  static bool OnlyIndex(Spot[] p) {
    return Straight(p, 5) && Folded(p, 9) && Folded(p, 13) && Folded(p, 17);
  }

  /// <summary>O dedo quase não dobra, e a ponta fica bem mais longe do pulso que a junta do meio.</summary>
  static bool Straight(Spot[] p, int first) {
    return Spot.Between(p[first + 1] - p[first], p[first + 3] - p[first + 1]) < 40 && Reach(p, first) > 1.15;
  }

  /// <summary>A ponta voltou para perto da palma.</summary>
  static bool Folded(Spot[] p, int first) {
    return Reach(p, first) < 1.05;
  }

  static double Reach(Spot[] p, int first) {
    return (p[first + 3] - p[0]).Length / Math.Max(1e-3, (p[first + 1] - p[0]).Length);
  }

  /// <summary>O gesto só pela posição dos dedos.</summary>
  static string Shape(Spot[] p) {
    var palm = ((p[5] - p[0]).Length + (p[9] - p[0]).Length + (p[17] - p[0]).Length) / 3;
    if (palm < 1e-3) return "";
    bool index = Straight(p, 5), middle = Straight(p, 9), ring = Straight(p, 13), little = Straight(p, 17);
    bool noIndex = Folded(p, 5), noMiddle = Folded(p, 9), noRing = Folded(p, 13), noLittle = Folded(p, 17);
    var up = new Spot { Y = -1 };
    // O polegar solto fica longe da base do dedo do meio; a direção dele é que separa o sim do não.
    double thumb = (p[4] - p[9]).Length / palm, thumbTurn = Spot.Between((p[4] - p[2]).Flat, up), turn = Spot.Between((p[9] - p[0]).Flat, up);
    if (noIndex && noMiddle && noRing) {
      if (noLittle) return thumb > 0.85 && thumbTurn < 40 ? "joinha" : thumb > 0.85 && thumbTurn > 130 ? "negativo" : thumb < 0.7 && turn < 45 ? "punho" : "";
      if (little) return thumb > 0.65 ? "ligar" : "";
    }
    // Daqui para baixo a mão está de pé.
    if (turn > 50) return "";
    if (middle && ring && little && !index && (p[4] - p[8]).Length / palm < 0.35) return "ok";
    if (index && middle && ring && little) return thumb < 0.6 && Spot.Between((p[8] - p[5]).Flat, (p[20] - p[17]).Flat) > 20 ? "quatro" : "mao";
    if (index && little && noMiddle && noRing) return "rock";
    if (index && middle && noRing && noLittle) return thumb > 0.8 ? "tres" : Spot.Between((p[8] - p[5]).Flat, (p[12] - p[9]).Flat) > 10 ? "paz" : "dois";
    if (index && middle && ring && noLittle) return "tres";
    if (index && noMiddle && noRing && noLittle && thumb < 0.75) return "um";
    return "";
  }
}
