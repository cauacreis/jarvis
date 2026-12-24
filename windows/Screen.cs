using System;
using System.Collections.Generic;
using System.Threading;
using System.Windows.Automation;

/// <summary>
/// O que está escrito numa janela e o que dá para clicar nela, pela mesma porta que os
/// leitores de tela usam. Os números valem até a próxima leitura.
/// </summary>
static class Screen {
  const int TimeoutMs = 8000;
  static readonly List<AutomationElement> Known = new List<AutomationElement>();

  static readonly Dictionary<ControlType, string> Kinds = new Dictionary<ControlType, string> {
    { ControlType.Button, "botão" }, { ControlType.Hyperlink, "link" }, { ControlType.Edit, "campo" }, { ControlType.Document, "documento" },
    { ControlType.CheckBox, "caixa" }, { ControlType.RadioButton, "opção" }, { ControlType.ComboBox, "lista" }, { ControlType.ListItem, "item" },
    { ControlType.MenuItem, "menu" }, { ControlType.TabItem, "aba" }, { ControlType.TreeItem, "item" }, { ControlType.Text, "texto" },
    { ControlType.SplitButton, "botão" }, { ControlType.DataItem, "linha" }, { ControlType.Slider, "controle" },
  };

  /// <summary>Um programa travado não pode travar o JARVIS: cada pedido tem um tempo máximo.</summary>
  static T Within<T>(Func<T> work) {
    var result = default(T);
    Exception failure = null;
    var thread = new Thread(() => {
      try {
        result = work();
      } catch (Exception error) {
        failure = error;
      }
    }) { IsBackground = true };
    thread.SetApartmentState(ApartmentState.MTA);
    thread.Start();
    if (!thread.Join(TimeoutMs)) throw new Hands.Refusal("Essa janela não respondeu.");
    if (failure is Hands.Refusal) throw failure;
    if (failure is ElementNotAvailableException) throw new Hands.Refusal("Isso não está mais na tela.");
    if (failure is ElementNotEnabledException) throw new Hands.Refusal("Isso está desativado na tela.");
    if (failure != null) throw new InvalidOperationException("tela", failure);
    return result;
  }

  public static object Read(IntPtr window, int max) {
    if (window == IntPtr.Zero) window = Native.GetForegroundWindow();
    if (!Native.IsWindow(window)) throw new Hands.Refusal("Essa janela já não está aberta.");
    Desk.NotMe(window);
    return Within<object>(() => {
      var root = AutomationElement.FromHandle(window);
      var request = new CacheRequest { TreeScope = TreeScope.Element | TreeScope.Descendants, TreeFilter = Automation.ControlViewCondition };
      foreach (var property in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.IsEnabledProperty, AutomationElement.IsOffscreenProperty, AutomationElement.IsPasswordProperty, ValuePattern.ValueProperty }) request.Add(property);
      request.Add(ValuePattern.Pattern);
      var items = new List<object>();
      lock (Known) {
        Known.Clear();
        Walk(root.GetUpdatedCache(request), items, max);
      }
      return Json.Object("janela", window.ToInt64(), "titulo", Native.Title(window), "programa", Desk.ProgramOf(window), "elementos", items);
    });
  }

  static void Walk(AutomationElement element, List<object> items, int max) {
    foreach (AutomationElement child in element.CachedChildren) {
      if (items.Count >= max) return;
      var about = child.Cached;
      string kind;
      if (!about.IsOffscreen && Kinds.TryGetValue(about.ControlType, out kind)) {
        var name = Clean(about.Name, 160);
        object pattern;
        // O conteúdo de um campo de senha nunca é lido.
        var value = !about.IsPassword && child.TryGetCachedPattern(ValuePattern.Pattern, out pattern) ? Clean(((ValuePattern)pattern).Cached.Value, 300) : "";
        if (value == name) value = "";
        if (name.Length > 0 || value.Length > 0 || kind == "campo") {
          items.Add(Json.Object("n", Known.Count, "tipo", about.IsPassword ? "campo de senha" : kind, "nome", name, "valor", value, "ativo", about.IsEnabled));
          Known.Add(child);
        }
      }
      Walk(child, items, max);
    }
  }

  static string Clean(string text, int max) {
    if (text == null) return "";
    var one = string.Join(" ", text.Split((char[])null, StringSplitOptions.RemoveEmptyEntries));
    return one.Length > max ? one.Substring(0, max - 1) + "…" : one;
  }

  static AutomationElement Get(int number) {
    lock (Known) {
      if (number < 0 || number >= Known.Count) throw new Hands.Refusal("Não achei isso na tela. Leia a janela de novo.");
      return Known[number];
    }
  }

  public static object Click(int number) {
    return Within<object>(() => {
      var element = Get(number);
      object pattern;
      if (element.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) ((InvokePattern)pattern).Invoke();
      else if (element.TryGetCurrentPattern(TogglePattern.Pattern, out pattern)) ((TogglePattern)pattern).Toggle();
      else if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) ((SelectionItemPattern)pattern).Select();
      else if (element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pattern)) {
        var fold = (ExpandCollapsePattern)pattern;
        if (fold.Current.ExpandCollapseState == ExpandCollapseState.Expanded) fold.Collapse();
        else fold.Expand();
      } else {
        System.Windows.Point point;
        if (!element.TryGetClickablePoint(out point)) throw new Hands.Refusal("Não dá para clicar nisso.");
        Keys.ClickAt((int)point.X, (int)point.Y);
      }
      return null;
    });
  }

  public static object Fill(int number, string text) {
    return Within<object>(() => {
      var element = Get(number);
      if (element.Current.IsPassword) throw new Hands.Refusal("Senha quem escreve é você.");
      object pattern;
      if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern) && !((ValuePattern)pattern).Current.IsReadOnly) {
        ((ValuePattern)pattern).SetValue(text);
        return null;
      }
      element.SetFocus();
      Thread.Sleep(80);
      Keys.Press("ctrl+a");
      Keys.Type(text);
      return null;
    });
  }
}
