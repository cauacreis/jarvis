using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Shapes;
using System.Windows.Threading;

/// <summary>
/// O que os cartões do canto da tela têm em comum: as cores da Mesa noturna (src/styles.css), a
/// moldura, e aparecer sem tomar o teclado de quem está escrevendo em outro programa.
/// </summary>
abstract class CornerWindow : Window {
  protected static readonly Brush Surface = Color("#19191b"), Raised = Color("#232325"), Hover = Color("#343436"), Line = Color("#14ededed"), LineStrong = Color("#29ededed");
  protected static readonly Brush Ink = Color("#ededed"), Ink2 = Color("#a1a1a6"), Ink3 = Color("#85858b"), Accent = Color("#e8a33d"), Bad = Color("#e5484d"), OnPrimary = Color("#141415"), White = Color("#ffffff");
  protected static readonly FontFamily Sans = new FontFamily("Segoe UI Variable Text, Segoe UI"), Mono = new FontFamily("Cascadia Mono, Consolas");
  const double CardWidth = 400, Edge = 16, ShadowRoom = 28, Between = 12;

  readonly double cardWidth;
  protected readonly Border frame;
  protected readonly Ellipse dot = Light(1), halo = Light(0.22);
  protected bool visible;
  /// <summary>O volume de agora, para a luz acompanhar o som. Nulo: parada.</summary>
  protected Func<float> level;
  readonly DispatcherTimer pulse;
  double shownLevel;
  int beats, raises;
  /// <summary>Quantas vezes ele disputa o alto com um enfeite antes de desistir.</summary>
  const int MostRaises = 30;

  /// <summary>Quanto do canto já está ocupado por outro cartão, embaixo deste.</summary>
  public Func<double> Below = () => 0;
  /// <summary>Apareceu, sumiu ou mudou de altura.</summary>
  public event Action Moved;

  protected CornerWindow(double width = CardWidth) {
    cardWidth = width;
    WindowStyle = WindowStyle.None;
    AllowsTransparency = true;
    Background = Brushes.Transparent;
    ShowInTaskbar = false;
    ShowActivated = false;
    Topmost = true;
    ResizeMode = ResizeMode.NoResize;
    SizeToContent = SizeToContent.Height;
    Width = width + ShadowRoom * 2;
    Title = "JARVIS";
    FontFamily = Sans;
    UseLayoutRounding = true;
    TextOptions.SetTextFormattingMode(this, TextFormattingMode.Display);
    frame = new Border {
      Background = Surface, BorderBrush = Line, BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(14),
      Padding = new Thickness(16, 12, 12, 16), Margin = new Thickness(ShadowRoom),
      RenderTransform = new TranslateTransform(),
      Effect = new DropShadowEffect { BlurRadius = 28, ShadowDepth = 8, Direction = 270, Opacity = 0.4, Color = Colors.Black },
    };
    Content = frame;
    SizeChanged += (s, e) => {
      Place();
      Tell();
    };
    SourceInitialized += (s, e) => LeaveKeyboardAlone();
    pulse = new DispatcherTimer(TimeSpan.FromMilliseconds(33), DispatcherPriority.Render, (s, e) => Beat(), Dispatcher);
    pulse.Stop();
  }

  void Beat() {
    var target = level == null ? 0 : level();
    shownLevel += (target - shownLevel) * (target > shownLevel ? 0.5 : 0.15);
    halo.RenderTransform = new ScaleTransform(1.4 + shownLevel * 1.4, 1.4 + shownLevel * 1.4);
    if (++beats % 30 == 0) StayAbove();
  }

  /// <summary>Um bichinho que passeia pela tela, por cima de tudo, tampava o botão de parar o alarme.</summary>
  void StayAbove() {
    var window = new WindowInteropHelper(this).Handle;
    if (raises >= MostRaises || !Native.UnderOverlay(window)) return;
    raises++;
    Native.Raise(window);
  }

  /// <summary>A altura que ele toma do canto, com o espaço até o próximo.</summary>
  public double Taken { get { return visible ? ActualHeight - ShadowRoom * 2 + Between : 0; } }

  protected void LeaveKeyboardAlone() {
    var window = new WindowInteropHelper(this).Handle;
    Native.SetWindowLong(window, Native.GWL_EXSTYLE, Native.GetWindowLong(window, Native.GWL_EXSTYLE) | Native.WS_EX_TOOLWINDOW | Native.WS_EX_NOACTIVATE);
  }

  protected virtual void OnVanish() { }
  /// <summary>Já sumiu da tela: hora de limpar o que mostrava.</summary>
  protected virtual void OnGone() { }

  protected void Appear() {
    if (visible) return;
    visible = true;
    raises = 0;
    Opacity = 0;
    Show();
    Place();
    Topmost = false;
    Topmost = true;
    var ease = new CubicEase { EasingMode = EasingMode.EaseOut };
    BeginAnimation(OpacityProperty, new DoubleAnimation(1, TimeSpan.FromMilliseconds(150)) { EasingFunction = ease });
    frame.RenderTransform.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(8, 0, TimeSpan.FromMilliseconds(200)) { EasingFunction = ease });
    pulse.Start();
    Tell();
  }

  protected void Vanish() {
    if (!visible) return;
    visible = false;
    pulse.Stop();
    level = null;
    OnVanish();
    var fade = new DoubleAnimation(0, TimeSpan.FromMilliseconds(120));
    fade.Completed += (s, e) => {
      if (visible) return;
      Hide();
      OnGone();
    };
    BeginAnimation(OpacityProperty, fade);
    Tell();
  }

  void Tell() {
    if (Moved != null) Moved();
  }

  /// <summary>No canto de baixo, à direita, acima da barra de tarefas.</summary>
  public void Place() {
    var area = SystemParameters.WorkArea;
    Left = area.Right - cardWidth - Edge - ShadowRoom;
    Top = area.Bottom - ActualHeight - Edge + ShadowRoom - Below();
  }

  protected static Brush Color(string hex) {
    var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
    brush.Freeze();
    return brush;
  }

  protected static TextBlock Text(double size, Brush ink) {
    return new TextBlock { FontSize = size, Foreground = ink, TextWrapping = TextWrapping.Wrap };
  }

  protected static void Fill(TextBlock block, string text) {
    block.Text = text;
    block.Visibility = text.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
  }

  /// <summary>A luz âmbar com o halo em volta: diz que ele está vivo, ouvindo ou tocando.</summary>
  static Ellipse Light(double opacity) {
    return new Ellipse { Width = 8, Height = 8, Fill = Accent, Opacity = opacity, RenderTransformOrigin = new Point(0.5, 0.5), VerticalAlignment = VerticalAlignment.Center };
  }

  protected DockPanel Header(TextBlock state, Action close) {
    var header = new DockPanel { LastChildFill = true };
    var cross = IconButton("M 4,4 L 12,12 M 12,4 L 4,12", "Fechar");
    cross.Click += (s, e) => close();
    DockPanel.SetDock(cross, Dock.Right);
    header.Children.Add(cross);
    var light = new Grid { Width = 16, Margin = new Thickness(0, 0, 8, 0) };
    light.Children.Add(halo);
    light.Children.Add(dot);
    DockPanel.SetDock(light, Dock.Left);
    header.Children.Add(light);
    state.VerticalAlignment = VerticalAlignment.Center;
    state.TextTrimming = TextTrimming.CharacterEllipsis;
    state.TextWrapping = TextWrapping.NoWrap;
    header.Children.Add(state);
    return header;
  }

  static Button Bare(object content, Brush back, Brush hover, double radius) {
    var border = new FrameworkElementFactory(typeof(Border), "fundo");
    border.SetValue(Border.CornerRadiusProperty, new CornerRadius(radius));
    border.SetValue(Border.BackgroundProperty, back);
    border.SetValue(Border.PaddingProperty, new TemplateBindingExtension(Control.PaddingProperty));
    var presenter = new FrameworkElementFactory(typeof(ContentPresenter));
    presenter.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
    presenter.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
    border.AppendChild(presenter);
    var template = new ControlTemplate(typeof(Button)) { VisualTree = border };
    var over = new Trigger { Property = IsMouseOverProperty, Value = true };
    if (hover != null) over.Setters.Add(new Setter(Border.BackgroundProperty, hover, "fundo"));
    else over.Setters.Add(new Setter(OpacityProperty, 0.88));
    template.Triggers.Add(over);
    return new Button { Content = content, Template = template, Cursor = Cursors.Hand, Focusable = false };
  }

  protected static Button PushButton(string label, Brush back, Brush ink, Brush hover) {
    var text = Text(13, ink);
    text.Text = label;
    text.FontWeight = FontWeights.Medium;
    var button = Bare(text, back, hover, 8);
    button.Height = 32;
    button.Padding = new Thickness(14, 0, 14, 0);
    return button;
  }

  static Button IconButton(string path, string name) {
    var icon = new Path { Data = Geometry.Parse(path), Stroke = Ink3, StrokeThickness = 1.5, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, Width = 16, Height = 16 };
    var button = Bare(icon, Brushes.Transparent, Hover, 6);
    button.Width = 28;
    button.Height = 28;
    System.Windows.Automation.AutomationProperties.SetName(button, name);
    return button;
  }
}
