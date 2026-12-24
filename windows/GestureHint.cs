using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;

/// <summary>
/// O retorno de um gesto: a mão como a câmera a vê, o que vai acontecer e quanto falta segurar. Só
/// aparece enquanto o gesto está em curso, acima dos outros cartões, e nunca recebe clique.
/// </summary>
class GestureHint : CornerWindow {
  const double Wide = 288;
  static readonly TimeSpan Step = TimeSpan.FromMilliseconds(140), StaysFor = TimeSpan.FromMilliseconds(1600);

  readonly HandDrawing hand = new HandDrawing { Width = 48, Height = 48 };
  readonly TextBlock what = Text(15, Ink), help = Text(13, Ink3);
  readonly Border line = new Border { Height = 2, CornerRadius = new CornerRadius(1), Background = Accent, HorizontalAlignment = HorizontalAlignment.Stretch, RenderTransformOrigin = new Point(0, 0.5) };
  readonly ScaleTransform share = new ScaleTransform(0, 1);
  readonly DispatcherTimer leaving;
  /// <summary>O gesto já valeu, e na tela está o resultado: some sozinho.</summary>
  bool done;
  string current = "";

  public GestureHint() : base(Wide) {
    IsHitTestVisible = false;
    what.FontWeight = FontWeights.Medium;
    what.TextWrapping = help.TextWrapping = TextWrapping.NoWrap;
    what.TextTrimming = help.TextTrimming = TextTrimming.CharacterEllipsis;
    help.Margin = new Thickness(0, 4, 0, 0);
    line.RenderTransform = share;
    var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(16, 0, 4, 0) };
    words.Children.Add(what);
    words.Children.Add(help);
    var top = new DockPanel();
    DockPanel.SetDock(hand, Dock.Left);
    top.Children.Add(hand);
    top.Children.Add(words);
    var track = new Grid { Margin = new Thickness(0, 12, 4, 0) };
    track.Children.Add(new Border { Height = 2, CornerRadius = new CornerRadius(1), Background = Line });
    track.Children.Add(line);
    var all = new StackPanel();
    all.Children.Add(top);
    all.Children.Add(track);
    frame.Child = all;
    leaving = new DispatcherTimer(StaysFor, DispatcherPriority.Background, (s, e) => {
      leaving.Stop();
      Vanish();
    }, Dispatcher);
    leaving.Stop();
  }

  /// <summary>O gesto em curso. Nulo: a pessoa soltou antes da hora, ou já valeu.</summary>
  public void Update(GestureView view) {
    if (view == null) {
      if (!done) Vanish();
      return;
    }
    leaving.Stop();
    done = false;
    if (view.Text != current || !visible) {
      current = view.Text;
      share.BeginAnimation(ScaleTransform.ScaleXProperty, null);
      share.ScaleX = 0;
    }
    what.Text = view.Text;
    help.Text = view.Help;
    if (view.Hand != null) hand.Show(view.Hand);
    share.BeginAnimation(ScaleTransform.ScaleXProperty, new DoubleAnimation(view.Share, Step));
    Appear();
  }

  /// <summary>O gesto valeu: diz o que aconteceu, por um instante.</summary>
  public void Done(string text) {
    if (!visible && text.Length == 0) return;
    done = true;
    current = "";
    if (text.Length > 0) what.Text = text;
    help.Text = "Pronto";
    share.BeginAnimation(ScaleTransform.ScaleXProperty, new DoubleAnimation(1, Step));
    Appear();
    leaving.Stop();
    leaving.Start();
  }

  /// <summary>
  /// A mão da pessoa em contorno, como num espelho: a direita dela fica à direita. É feita de traços
  /// grossos com um mais fino por dentro, então as partes que se tocam viram uma forma só.
  /// </summary>
  class HandDrawing : FrameworkElement {
    const double Edge = 1.6, Room = 1;
    static readonly int[] Palm = { 0, 1, 5, 9, 13, 17 };
    Spot[] spots;

    public void Show(Spot[] at) {
      spots = at;
      InvalidateVisual();
    }

    protected override void OnRender(DrawingContext to) {
      if (spots == null) return;
      var box = Box.Around(spots);
      // Um dedo tem uns três décimos da largura da palma, e a mão inteira cabe no quadro com ele.
      var finger = Far(5, 17) * 0.3;
      var scale = (Math.Min(Width, Height) - Room * 2) / Math.Max(1, box.Side + finger);
      double left = (Width - box.Width * scale) / 2, top = (Height - box.Height * scale) / 2;
      Func<int, Point> place = i => new Point(Width - left - (spots[i].X - box.Left) * scale, top + (spots[i].Y - box.Top) * scale);
      Pen outer = Round(Accent, Math.Max(5, finger * scale)), inner = Round(Surface, outer.Thickness - Edge * 2);

      var under = new List<Geometry> { Lines(place, Palm, true) };
      var over = new List<Geometry>();
      // Os dobrados ficam por cima da palma, do nó do meio até a ponta.
      for (var knuckle = 5; knuckle <= 17; knuckle += 4) {
        var open = Far(knuckle + 3, 0) > Far(knuckle + 1, 0);
        (open ? under : over).Add(Lines(place, open ? new[] { knuckle, knuckle + 1, knuckle + 2, knuckle + 3 } : new[] { knuckle + 1, knuckle + 2, knuckle + 3 }, false));
      }
      var thumb = Lines(place, new[] { 1, 2, 3, 4 }, false);
      if (Far(4, 17) > Far(2, 17)) under.Add(thumb);
      else over.Add(thumb);

      foreach (var part in under) to.DrawGeometry(null, outer, part);
      foreach (var part in under) to.DrawGeometry(part == under[0] ? Surface : null, inner, part);
      foreach (var part in over) {
        to.DrawGeometry(null, outer, part);
        to.DrawGeometry(null, inner, part);
      }
    }

    double Far(int a, int b) {
      return Math.Sqrt(Math.Pow(spots[a].X - spots[b].X, 2) + Math.Pow(spots[a].Y - spots[b].Y, 2));
    }

    static Pen Round(Brush color, double width) {
      var pen = new Pen(color, width) { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round, LineJoin = PenLineJoin.Round };
      pen.Freeze();
      return pen;
    }

    static Geometry Lines(Func<int, Point> place, int[] through, bool closed) {
      var shape = new StreamGeometry();
      using (var draw = shape.Open()) {
        draw.BeginFigure(place(through[0]), closed, closed);
        for (var i = 1; i < through.Length; i++) draw.LineTo(place(through[i]), true, true);
      }
      shape.Freeze();
      return shape;
    }
  }
}
