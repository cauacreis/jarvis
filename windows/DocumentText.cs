using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

/// <summary>
/// O texto de PDF, RTF, páginas e outros, pelos filtros que a busca do Windows já usa. Assim o
/// JARVIS lê documentos sem levar um leitor de cada formato. Os do Office vão por Office.cs.
/// </summary>
static class DocumentText {
  [ComImport, Guid("89BCB740-6119-101A-BCB7-00DD010655AF"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFilter {
    [PreserveSig] int Init(uint flags, uint count, IntPtr attributes, out uint found);
    [PreserveSig] int GetChunk(out Chunk chunk);
    [PreserveSig] int GetText(ref uint size, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 0)] char[] buffer);
    [PreserveSig] int GetValue(out IntPtr value);
    [PreserveSig] int BindRegion();
  }

  [StructLayout(LayoutKind.Sequential)]
  struct Chunk {
    public uint Id;
    public uint Break;
    public uint Kind;
    public uint Locale;
    public Guid Set;
    public IntPtr PropertyKind, Property;
    public uint Source, Start, Length;
  }

  [ComImport, Guid("B824B49D-22AC-4161-AC8A-9916E8FA3F7F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IInitializeWithStream {
    [PreserveSig] int Initialize(IStream stream, uint mode);
  }

  [ComImport, Guid("00000109-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPersistStream {
    void GetClassID(out Guid id);
    [PreserveSig] int IsDirty();
    [PreserveSig] int Load(IStream stream);
    [PreserveSig] int Save(IStream stream, bool clear);
    [PreserveSig] int GetSizeMax(out long size);
  }

  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
  static extern int SHCreateStreamOnFileEx(string path, uint mode, uint attributes, bool create, IStream template, out IStream stream);

  /// <summary>O filtro registrado para a extensão, já com o arquivo aberto só para leitura.</summary>
  static IFilter Load(string path) {
    var handler = Default(Path.GetExtension(path) + @"\PersistentHandler");
    if (handler == null) {
      // Alguns tipos registram o filtro no nome do tipo, e não na extensão.
      var type = Default(Path.GetExtension(path));
      handler = type == null ? null : Default(@"CLSID\" + Default(type + @"\CLSID") + @"\PersistentHandler");
    }
    var id = handler == null ? null : Default(@"CLSID\" + handler + @"\PersistentAddinsRegistered\{89BCB740-6119-101A-BCB7-00DD010655AF}");
    if (id == null) return null;
    var loaded = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid(id)));
    IStream stream;
    // Leitura, sem travar o arquivo para quem estiver com ele aberto.
    if (SHCreateStreamOnFileEx(path, 0x40, 0, false, null, out stream) != 0) throw new Hands.Refusal("Não consegui abrir esse arquivo.");
    var withStream = loaded as IInitializeWithStream;
    var persistStream = loaded as IPersistStream;
    var persistFile = loaded as IPersistFile;
    var opened = withStream != null && withStream.Initialize(stream, 0) == 0 || persistStream != null && persistStream.Load(stream) == 0;
    if (!opened && persistFile != null) {
      persistFile.Load(path, 0);
      opened = true;
    }
    return opened ? loaded as IFilter : null;
  }

  static string Default(string key) {
    using (var entry = Microsoft.Win32.Registry.ClassesRoot.OpenSubKey(key)) return entry == null ? null : entry.GetValue(null) as string;
  }

  const int EndOfChunks = unchecked((int)0x80041700), NoMoreText = unchecked((int)0x80041701), LastText = 0x00041709;

  public static object Read(string path, int max) {
    if (!File.Exists(path)) throw new Hands.Refusal("Não achei esse arquivo.");
    if (Office.Knows(path)) return Answer(Office.Read(path, max), max);
    var filter = Load(path);
    if (filter == null) throw new Hands.Refusal("Este Windows não sabe ler esse tipo de arquivo.");
    var text = new StringBuilder();
    try {
      uint found;
      // Parágrafos, espaços e hifens no formato comum.
      if (filter.Init(1 | 2 | 4 | 8, 0, IntPtr.Zero, out found) != 0) throw new Hands.Refusal("Não consegui abrir esse arquivo.");
      var buffer = new char[8192];
      Chunk chunk;
      while (text.Length < max) {
        var next = filter.GetChunk(out chunk);
        if (next == EndOfChunks) break;
        if (next != 0) {
          if (next < 0 && text.Length > 0) break;
          if (next < 0) throw new Hands.Refusal("Não consegui ler esse arquivo. Ele pode ter senha.");
          continue;
        }
        if ((chunk.Kind & 1) == 0) continue;
        if (chunk.Break >= 2 && text.Length > 0 && text[text.Length - 1] != '\n') text.Append('\n');
        else if (chunk.Break == 1 && text.Length > 0) text.Append(' ');
        while (text.Length < max) {
          var size = (uint)buffer.Length;
          var got = filter.GetText(ref size, buffer);
          if (got == NoMoreText || got < 0) break;
          text.Append(buffer, 0, (int)Math.Min(size, buffer.Length));
          if (got == LastText) break;
        }
      }
    } finally {
      Marshal.ReleaseComObject(filter);
    }
    return Answer(text.ToString(), max);
  }

  static object Answer(string text, int max) {
    var clean = text.Replace("\0", "").Trim();
    return Json.Object("texto", clean.Length > max ? clean.Substring(0, max) : clean, "cortado", text.Length >= max);
  }
}
