using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;

/// <summary>
/// O cartão no canto da tela: mostra que ele está ouvindo, o que entendeu e o que vai fazer,
/// e pede a confirmação do que não tem volta.
/// </summary>
class Card : CornerWindow {
  /// <summary>A foto ocupa a largura de dentro do cartão, deitada como a câmera a tira.</summary>
  const double PhotoHeight = 208;

  readonly TextBlock state = Text(13, Ink2);
  readonly TextBlock heard = Text(13, Ink2);
  readonly TextBlock title = Text(15, Ink);
  readonly TextBlock body = Text(14, Ink);
  readonly StackPanel items = new StackPanel { Margin = new Thickness(0, 8, 0, 0) };
  readonly ScrollViewer scroll;
  /// <summary>O que a câmera viu, para a pessoa saber do que ele está falando.</summary>
  readonly Border photo = new Border { Height = PhotoHeight, CornerRadius = new CornerRadius(8), Margin = new Thickness(0, 12, 4, 0), Visibility = Visibility.Collapsed };
  readonly WrapPanel buttons = new WrapPanel { HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 16, 0, 0) };
  readonly TextBox input;
  readonly TextBlock hint = Text(14, Ink3);
  readonly Border field;
  readonly DispatcherTimer closing;
  string pendingId;

  /// <summary>A voz está instalada: escrever é a segunda opção.</summary>
  public bool Hears;

  public event Action<string> Typed;
  public event Action<string, bool> Answered;
  public event Action Dismissed;

  public Card() {
    heard.Margin = new Thickness(0, 12, 0, 0);
    title.Margin = new Thickness(0, 12, 0, 0);
    title.FontWeight = FontWeights.Medium;
    body.Margin = new Thickness(0, 12, 0, 0);
    body.LineHeight = 21;

    var middle = new StackPanel();
    foreach (var part in new UIElement[] { heard, title, body, items }) middle.Children.Add(part);
    scroll = new ScrollViewer { Content = middle, MaxHeight = 320, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Focusable = false };

    input = new TextBox {
      Background = Brushes.Transparent, BorderThickness = new Thickness(0), Foreground = Ink, CaretBrush = Accent, SelectionBrush = Accent,
      FontSize = 14, Padding = new Thickness(10, 0, 10, 0), VerticalContentAlignment = VerticalAlignment.Center, MaxLength = 4000,
    };
    hint.Text = "ou escreva aqui";
    hint.IsHitTestVisible = false;
    hint.VerticalAlignment = VerticalAlignment.Center;
    hint.Margin = new Thickness(12, 0, 0, 0);
    var inside = new Grid();
    inside.Children.Add(hint);
    inside.Children.Add(input);
    field = new Border { Height = 36, CornerRadius = new CornerRadius(8), BorderThickness = new Thickness(1), BorderBrush = Line, Background = Raised, Child = inside, Margin = new Thickness(0, 14, 0, 0) };
    input.TextChanged += (s, e) => hint.Visibility = input.Text.Length > 0 ? Visibility.Collapsed : Visibility.Visible;
    input.GotKeyboardFocus += (s, e) => field.BorderBrush = LineStrong;
    input.LostKeyboardFocus += (s, e) => field.BorderBrush = Line;
    input.PreviewMouseDown += (s, e) => TakeFocus();
    input.PreviewKeyDown += (s, e) => {
      if (e.Key != Key.Enter) return;
      e.Handled = true;
      var text = input.Text.Trim();
      if (text.Length == 0) return;
      input.Clear();
      Raise(Typed, text);
    };

    var content = new StackPanel();
    System.Windows.Automation.AutomationProperties.SetName(photo, "A foto que a câmera tirou");
    foreach (var part in new UIElement[] { Header(state, Dismiss), photo, scroll, buttons, field }) content.Children.Add(part);
    frame.Child = content;

    PreviewKeyDown += (s, e) => {
      if (e.Key == Key.Escape) Dismiss();
    };
    closing = new DispatcherTimer { Interval = TimeSpan.FromSeconds(6) };
    closing.Tick += (s, e) => {
      // Lendo ou escrevendo nele: não some.
      if (IsMouseOver || input.IsKeyboardFocused) return;
      closing.Stop();
      Dismiss();
    };
  }

  /// <summary>
  /// Mostra um estado que o servidor mandou. "sound" é o volume de agora, para a luz acompanhar.
  /// </summary>
  public void Update(Dictionary<string, object> message, Func<float> sound) {
    var kind = Json.Text(message, "estado");
    if (kind == "oculto") {
      Vanish();
      return;
    }
    level = sound;
    state.Text = Json.Text(message, "titulo");
    photo.Visibility = Json.Bool(message, "foto") && photo.Background != null ? Visibility.Visible : Visibility.Collapsed;
    Fill(heard, Json.Text(message, "pedido"));
    var confirm = Json.Child(message, "confirmar");
    Fill(title, confirm == null ? "" : Json.Text(confirm, "pergunta"));
    Fill(body, Json.Text(message, "texto"));
    body.Foreground = confirm == null ? Ink : Ink2;
    FillItems(Json.Texts(message, "itens"));
    FillButtons(confirm);
    dot.Fill = kind == "erro" ? Bad : kind == "pensando" || kind == "fazendo" ? Ink3 : Accent;
    halo.Visibility = kind == "ouvindo" || kind == "falando" ? Visibility.Visible : Visibility.Hidden;
    field.Visibility = confirm == null ? Visibility.Visible : Visibility.Collapsed;
    hint.Text = kind == "ouvindo" && Hears ? "ou escreva aqui" : "Escreva aqui";
    closing.Stop();
    var seconds = Json.Number(message, "some");
    if (seconds.HasValue) {
      closing.Interval = TimeSpan.FromSeconds(Math.Max(1, seconds.Value));
      closing.Start();
    }
    Appear();
    if (Json.Bool(message, "foco")) TakeFocus();
  }

  /// <summary>Guarda a foto que acabou de ser tirada. Quem diz quando mostrar é o servidor.</summary>
  public void UsePhoto(string base64) {
    var picture = new BitmapImage();
    using (var stream = new System.IO.MemoryStream(Convert.FromBase64String(base64))) {
      picture.BeginInit();
      picture.CacheOption = BitmapCacheOption.OnLoad;
      picture.StreamSource = stream;
      picture.EndInit();
    }
    picture.Freeze();
    photo.Background = new ImageBrush(picture) { Stretch = Stretch.UniformToFill };
  }

  /// <summary>Confirmação que pede clique: o teclado vai para o cartão só quando a pessoa clica nele.</summary>
  void FillButtons(Dictionary<string, object> confirm) {
    buttons.Children.Clear();
    pendingId = confirm == null ? null : Json.Text(confirm, "id");
    buttons.Visibility = confirm == null ? Visibility.Collapsed : Visibility.Visible;
    if (confirm == null) return;
    var id = pendingId;
    var no = PushButton(Json.Text(confirm, "nao", "Cancelar"), Brushes.Transparent, Ink2, Raised);
    no.Click += (s, e) => Answer(id, false);
    var dangerous = Json.Bool(confirm, "perigo");
    var yes = PushButton(Json.Text(confirm, "sim", "Pode fazer"), dangerous ? Bad : Ink, dangerous ? White : OnPrimary, null);
    yes.Margin = new Thickness(8, 0, 0, 0);
    yes.Click += (s, e) => Answer(id, true);
    buttons.Children.Add(no);
    buttons.Children.Add(yes);
  }

  void Answer(string id, bool yes) {
    if (pendingId != id) return;
    pendingId = null;
    buttons.IsEnabled = false;
    var answered = Answered;
    if (answered != null) answered(id, yes);
    buttons.IsEnabled = true;
  }

  void FillItems(List<string> lines) {
    items.Children.Clear();
    items.Visibility = lines.Count == 0 ? Visibility.Collapsed : Visibility.Visible;
    foreach (var line in lines) {
      var text = Text(12, Ink2);
      text.FontFamily = Mono;
      text.Text = line;
      text.Margin = new Thickness(0, 3, 0, 0);
      items.Children.Add(text);
    }
  }

  static void Raise<T>(Action<T> handler, T value) {
    if (handler != null) handler(value);
  }

  void Dismiss() {
    Vanish();
    var dismissed = Dismissed;
    if (dismissed != null) dismissed();
  }

  void TakeFocus() {
    var window = new WindowInteropHelper(this).Handle;
    Native.SetWindowLong(window, Native.GWL_EXSTYLE, Native.GetWindowLong(window, Native.GWL_EXSTYLE) & ~Native.WS_EX_NOACTIVATE);
    Native.BringToFront(window);
    Activate();
    Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(() => {
      if (field.Visibility == Visibility.Visible) Keyboard.Focus(input);
    }));
  }

  protected override void OnVanish() {
    closing.Stop();
  }

  protected override void OnGone() {
    input.Clear();
    photo.Background = null;
    // Volta a não roubar o teclado de quem está escrevendo em outro programa.
    LeaveKeyboardAlone();
  }
}
