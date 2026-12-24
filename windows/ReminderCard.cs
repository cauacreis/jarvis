using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

/// <summary>
/// O aviso de um lembrete, alarme ou timer. Diferente do cartão da conversa, não some sozinho:
/// fica até alguém responder, acima do outro se os dois estiverem na tela.
/// </summary>
class ReminderCard : CornerWindow {
  readonly TextBlock kind = Text(13, Ink2);
  readonly TextBlock what = Text(20, Ink);
  readonly TextBlock detail = Text(13, Ink2);
  readonly StackPanel items = new StackPanel { Margin = new Thickness(0, 8, 4, 0) };
  readonly StackPanel buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 16, 0, 0) };
  string id = "";
  /// <summary>Um clique já a caminho quando o cartão muda era para o que estava ali antes.</summary>
  static readonly TimeSpan TooSoon = TimeSpan.FromMilliseconds(500);
  string shown = "";
  DateTime since;

  /// <summary>Qual lembrete, e "feito", "adiar", "abrir" ou "fechar".</summary>
  public event Action<string, string> Answered;

  public ReminderCard() {
    what.Margin = new Thickness(0, 12, 4, 0);
    what.FontWeight = FontWeights.Medium;
    detail.Margin = new Thickness(0, 4, 4, 0);
    var content = new StackPanel();
    foreach (var part in new UIElement[] { Header(kind, () => Answer("fechar")), what, detail, items, buttons }) content.Children.Add(part);
    frame.Child = content;
  }

  /// <summary>Mostra o aviso que o servidor mandou, ou some, se veio sem lembrete.</summary>
  public void Update(Dictionary<string, object> message, Func<float> sound) {
    id = Json.Text(message, "id");
    if (id != shown) {
      shown = id;
      since = DateTime.UtcNow;
    }
    if (id.Length == 0) {
      Vanish();
      return;
    }
    var rings = Json.Text(message, "toca").Length > 0;
    level = rings ? sound : null;
    halo.Visibility = rings ? Visibility.Visible : Visibility.Hidden;
    kind.Text = Json.Text(message, "titulo");
    var text = Json.Text(message, "texto");
    // A hora de um alarme é o que se lê de longe.
    what.FontSize = text.Length <= 6 ? 32 : text.Length <= 60 ? 20 : 16;
    Fill(what, text);
    Fill(detail, Json.Text(message, "detalhe"));
    items.Children.Clear();
    foreach (var line in Json.Texts(message, "itens")) {
      var item = Text(13, Ink2);
      item.Text = line;
      item.Margin = new Thickness(0, 4, 0, 0);
      items.Children.Add(item);
    }
    items.Visibility = items.Children.Count == 0 ? Visibility.Collapsed : Visibility.Visible;
    buttons.Children.Clear();
    AddButton(Json.Text(message, "abrir"), "abrir", Brushes.Transparent, Ink2, Raised);
    AddButton(Json.Text(message, "adiar"), "adiar", Raised, Ink, Hover);
    AddButton(Json.Text(message, "feito"), "feito", Ink, OnPrimary, null);
    Appear();
  }

  void AddButton(string label, string answer, Brush back, Brush ink, Brush hover) {
    if (label.Length == 0) return;
    var button = PushButton(label, back, ink, hover);
    button.Margin = new Thickness(buttons.Children.Count == 0 ? 0 : 8, 0, 0, 0);
    button.Click += (s, e) => Answer(answer);
    buttons.Children.Add(button);
  }

  /// <summary>Some na hora: esperar o servidor deixaria o clique sem resposta. Se houver outro aviso, ele manda.</summary>
  void Answer(string answer) {
    if (id.Length == 0 || DateTime.UtcNow - since < TooSoon) return;
    var which = id;
    id = shown = "";
    Vanish();
    if (Answered != null) Answered(which, answer);
  }
}
