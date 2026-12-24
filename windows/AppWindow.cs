using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

/// <summary>
/// A janela do JARVIS: o Edge sem abas. Se já houver uma aberta, ela vem para a frente. A
/// identidade JARVIS.Local é a mesma do atalho (scripts\atalhos.ps1): com ela, a janela
/// fica no ícone do JARVIS na barra de tarefas, e fixá-la reabre o JARVIS, e não o Edge.
/// </summary>
static class AppWindow {
  const string Identity = "JARVIS.Local";
  const uint Relaunch = 2, RelaunchIcon = 3, RelaunchName = 4, Id = 5;

  /// <summary>
  /// "path" é a tela, como "/lembretes". Numa janela já aberta quem troca de tela é a página, que
  /// recebe o mesmo pedido do servidor. A tela vai depois do "?" porque o Edge guarda o lugar e o
  /// tamanho da janela pelo endereço sem ele: em outro endereço, ela abriria em outro tamanho.
  /// </summary>
  public static void Open(string assistantName, string path = "") {
    var open = Find();
    if (open != IntPtr.Zero) {
      Native.BringToFront(open);
      return;
    }
    var address = path.Length < 2 ? Program.Address : Program.Address + "/?tela=" + Uri.EscapeDataString(path);
    var edge = Edge();
    if (edge == null) {
      Process.Start(new ProcessStartInfo(address) { UseShellExecute = true });
      return;
    }
    Process.Start(new ProcessStartInfo(edge, "--app=" + address) { UseShellExecute = false });
    var titles = new List<string> { "JARVIS", assistantName };
    ThreadPool.QueueUserWorkItem(state => {
      for (var i = 0; i < 75; i++) {
        if (Stamp(titles)) return;
        Thread.Sleep(400);
      }
    });
  }

  static string Edge() {
    foreach (var folder in new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles }) {
      var file = Path.Combine(Environment.GetFolderPath(folder), @"Microsoft\Edge\Application\msedge.exe");
      if (File.Exists(file)) return file;
    }
    return null;
  }

  static IntPtr Find() {
    var found = IntPtr.Zero;
    Native.EnumWindows((window, extra) => {
      if (!Native.IsWindowVisible(window) || ReadIdentity(window) != Identity) return true;
      found = window;
      return false;
    }, IntPtr.Zero);
    return found;
  }

  /// <summary>É uma janela do JARVIS, já identificada ou recém-aberta?</summary>
  public static bool IsOurs(IntPtr window) {
    var identity = ReadIdentity(window);
    return identity == Identity || identity.IndexOf(".127.0.0.1_/", StringComparison.Ordinal) >= 0;
  }

  static string ReadIdentity(IntPtr window) {
    IPropertyStore store;
    var iid = typeof(IPropertyStore).GUID;
    if (SHGetPropertyStoreForWindow(window, ref iid, out store) != 0) return "";
    try {
      return Read(store, Id);
    } catch (COMException) {
      return "";
    } finally {
      Marshal.ReleaseComObject(store);
    }
  }

  /// <summary>O Edge chama a janela de "MSEdge.127.0.0.1_/", sem a porta: o título separa o JARVIS de outro app local.</summary>
  static bool Stamp(List<string> titles) {
    var shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
    var script = Path.Combine(Program.Root, @"scripts\jarvis.ps1");
    var command = "\"" + shell + "\" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + script + "\"";
    var stamped = false;
    Native.EnumWindows((window, extra) => {
      if (!Native.IsWindowVisible(window) || !titles.Contains(Native.Title(window))) return true;
      IPropertyStore store;
      var iid = typeof(IPropertyStore).GUID;
      if (SHGetPropertyStoreForWindow(window, ref iid, out store) != 0) return true;
      try {
        if (Read(store, Id).IndexOf(".127.0.0.1_/", StringComparison.Ordinal) < 0) return true;
        Write(store, Relaunch, command);
        Write(store, RelaunchName, "JARVIS");
        Write(store, RelaunchIcon, Path.Combine(Program.Root, @"public\icone.ico") + ",0");
        Write(store, Id, Identity);
        store.Commit();
        stamped = true;
      } catch (COMException) {
        // a janela fechou no meio do caminho
      } finally {
        Marshal.ReleaseComObject(store);
      }
      return true;
    }, IntPtr.Zero);
    return stamped;
  }

  static Key Property(uint id) {
    return new Key { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = id };
  }

  static string Read(IPropertyStore store, uint id) {
    var key = Property(id);
    Value value;
    store.GetValue(ref key, out value);
    var text = value.Type == 31 ? Marshal.PtrToStringUni(value.Pointer) : "";
    PropVariantClear(ref value);
    return text;
  }

  static void Write(IPropertyStore store, uint id, string text) {
    var key = Property(id);
    var value = new Value { Type = 31, Pointer = Marshal.StringToCoTaskMemUni(text) };
    try {
      store.SetValue(ref key, ref value);
    } finally {
      PropVariantClear(ref value);
    }
  }

  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  struct Key { public Guid Format; public uint Id; }
  [StructLayout(LayoutKind.Sequential)]
  struct Value { public ushort Type, R1, R2, R3; public IntPtr Pointer, Extra; }

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    void GetCount(out uint count);
    void GetAt(uint index, out Key key);
    void GetValue(ref Key key, out Value value);
    void SetValue(ref Key key, ref Value value);
    void Commit();
  }

  [DllImport("shell32.dll")]
  static extern int SHGetPropertyStoreForWindow(IntPtr window, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore store);
  [DllImport("ole32.dll")]
  static extern int PropVariantClear(ref Value value);
}
