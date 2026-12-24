using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

/// <summary>
/// O microfone sem navegador: 16 kHz, um canal, em quadros de 20 ms, como o servidor espera.
/// O Windows converte o formato. Com "conversation", ele também tira o eco da voz do
/// assistente e o barulho, mas abaixa a música: por isso só vale enquanto há conversa.
/// </summary>
class Microphone {
  public const int Rate = 16000;
  const int FrameSamples = 320;

  readonly bool conversation;
  readonly Action<byte[]> frame;
  Thread thread;
  volatile bool stopping;

  /// <summary>Não deu para abrir: sem microfone, ou bloqueado nas configurações de privacidade do Windows.</summary>
  public event Action<string> Failed;
  /// <summary>O primeiro som chegou.</summary>
  public event Action Opened;

  public Microphone(bool conversation, Action<byte[]> frame) {
    this.conversation = conversation;
    this.frame = frame;
  }

  public void Start() {
    thread = new Thread(Run) { IsBackground = true, Name = "microfone", Priority = ThreadPriority.AboveNormal };
    thread.SetApartmentState(ApartmentState.MTA);
    thread.Start();
  }

  public void Stop() {
    stopping = true;
  }

  void Run() {
    var told = false;
    while (!stopping) {
      try {
        Capture();
        told = false;
      } catch (Exception error) {
        if (stopping) return;
        // Trocar o fone ou tirar o cabo derruba a captura: abre de novo no aparelho que ficou.
        if (!told) {
          told = true;
          Log.Write("o microfone parou", error);
          var failed = Failed;
          if (failed != null) failed(Wasapi.Explain(error));
        }
        for (var i = 0; i < 20 && !stopping; i++) Thread.Sleep(100);
      }
    }
  }

  void Capture() {
    var client = Wasapi.Open(true, conversation ? Wasapi.Communications : Wasapi.Other, Rate, 200);
    IAudioCaptureClient capture = null;
    try {
      capture = (IAudioCaptureClient)Wasapi.Service(client, typeof(IAudioCaptureClient).GUID);
      Wasapi.Check(client.Start());
      var pending = new byte[FrameSamples * 2];
      var filled = 0;
      var opened = false;
      while (!stopping) {
        uint size;
        Wasapi.Check(capture.GetNextPacketSize(out size));
        if (size == 0) {
          Thread.Sleep(5);
          continue;
        }
        IntPtr data;
        uint frames, flags;
        ulong position, clock;
        Wasapi.Check(capture.GetBuffer(out data, out frames, out flags, out position, out clock));
        var bytes = new byte[frames * 2];
        // 2 = trecho em silêncio: o conteúdo da memória não vale.
        if ((flags & 2) == 0) Marshal.Copy(data, bytes, 0, bytes.Length);
        Wasapi.Check(capture.ReleaseBuffer(frames));
        if (!opened) {
          opened = true;
          var tell = Opened;
          if (tell != null) tell();
        }
        for (var i = 0; i < bytes.Length;) {
          var take = Math.Min(bytes.Length - i, pending.Length - filled);
          Buffer.BlockCopy(bytes, i, pending, filled, take);
          filled += take;
          i += take;
          if (filled < pending.Length) continue;
          frame(pending);
          pending = new byte[FrameSamples * 2];
          filled = 0;
        }
      }
      client.Stop();
    } finally {
      if (capture != null) Marshal.ReleaseComObject(capture);
      Marshal.ReleaseComObject(client);
    }
  }
}

/// <summary>
/// Um alto-falante aberto só enquanto há o que tocar. Quem herda entrega o som aos poucos, em
/// 16 bits, 24 kHz, um canal.
/// </summary>
abstract class Player {
  protected const int Rate = 24000;
  const int BufferMs = 80;

  readonly string name;
  readonly int category;
  readonly AutoResetEvent work = new AutoResetEvent(false);
  protected volatile bool stopping;
  int lastComplaint = Environment.TickCount - 60000;

  /// <summary>O volume do que está tocando agora, de 0 a 1, para o desenho do cartão.</summary>
  public volatile float Level;

  protected Player(string name, int category) {
    this.name = name;
    this.category = category;
  }

  /// <summary>Há o que tocar.</summary>
  public abstract bool Busy { get; }
  /// <summary>Os próximos bytes a tocar; completa com silêncio o que faltar.</summary>
  protected abstract byte[] Next(int count);
  /// <summary>O som não saiu: sem alto-falante, ou ele acabou de ser trocado.</summary>
  protected abstract void OnSilence();
  /// <summary>A cada volta, fora da hora de entregar o som.</summary>
  protected virtual void Tend() { }

  public void Start() {
    var thread = new Thread(Run) { IsBackground = true, Name = name, Priority = ThreadPriority.AboveNormal };
    thread.SetApartmentState(ApartmentState.MTA);
    thread.Start();
  }

  public virtual void Stop() {
    stopping = true;
    work.Set();
  }

  protected void Wake() {
    work.Set();
  }

  void Run() {
    while (!stopping) {
      Tend();
      if (!Busy) {
        Level = 0;
        work.WaitOne(1000);
        continue;
      }
      try {
        Play();
      } catch (Exception error) {
        if (stopping) return;
        if (Environment.TickCount - lastComplaint >= 60000) {
          lastComplaint = Environment.TickCount;
          Log.Write(name + " não tocou", error);
        }
        OnSilence();
        Thread.Sleep(300);
      }
    }
  }

  void Play() {
    var client = Wasapi.Open(false, category, Rate, BufferMs);
    IAudioRenderClient render = null;
    try {
      render = (IAudioRenderClient)Wasapi.Service(client, typeof(IAudioRenderClient).GUID);
      uint size;
      Wasapi.Check(client.GetBufferSize(out size));
      Wasapi.Check(client.Start());
      var quietSince = Environment.TickCount;
      while (!stopping) {
        uint padding;
        Wasapi.Check(client.GetCurrentPadding(out padding));
        var room = (int)(size - padding);
        if (room > 0) {
          IntPtr buffer;
          Wasapi.Check(render.GetBuffer((uint)room, out buffer));
          var bytes = Next(room * 2);
          Marshal.Copy(bytes, 0, buffer, bytes.Length);
          Wasapi.Check(render.ReleaseBuffer((uint)room, 0));
        }
        Tend();
        if (Busy) quietSince = Environment.TickCount;
        // Solta o alto-falante quando o som acaba: aberto, ele abaixaria a música.
        if (Environment.TickCount - quietSince > 1500) break;
        Thread.Sleep(10);
      }
      client.Stop();
    } finally {
      Level = 0;
      if (render != null) Marshal.ReleaseComObject(render);
      Marshal.ReleaseComObject(client);
    }
  }

  public static float Loudness(byte[] pcm, int length) {
    if (length < 2) return 0;
    double sum = 0;
    for (var i = 0; i + 1 < length; i += 2) {
      var sample = (short)(pcm[i] | pcm[i + 1] << 8) / 32768.0;
      sum += sample * sample;
    }
    return (float)Math.Min(1, Math.Sqrt(sum / (length / 2)) * 5);
  }
}

/// <summary>
/// A voz do assistente no alto-falante. As frases chegam em pedaços e tocam emendadas; avisa
/// quando cada uma começa e termina, porque só o que foi ouvido fica salvo na conversa.
/// </summary>
class Speaker : Player {
  /// <summary>Folga antes do primeiro som, para um pedaço atrasado não picotar a frase. Cresce se engasgar.</summary>
  const double LeadMin = 0.2, LeadMax = 0.9;

  class Phrase {
    public int Id;
    public readonly Queue<byte[]> Parts = new Queue<byte[]>();
    public int Offset;
    public bool Started, Complete;
  }

  readonly object gate = new object();
  readonly List<Phrase> phrases = new List<Phrase>();
  readonly Action<int> started, finished;
  volatile bool paused;
  double lead = LeadMin;
  long leadFrames;

  public Speaker(Action<int> started, Action<int> finished) : base("a voz", Wasapi.Communications) {
    this.started = started;
    this.finished = finished;
  }

  public override bool Busy {
    get { lock (gate) return phrases.Count > 0; }
  }

  /// <summary>Um pedaço de uma frase, 16 bits, 24 kHz.</summary>
  public void Add(int id, byte[] pcm) {
    lock (gate) {
      var phrase = phrases.Find(p => p.Id == id);
      if (phrase == null) {
        phrase = new Phrase { Id = id };
        if (phrases.Count == 0) leadFrames = (long)(lead * Rate);
        phrases.Add(phrase);
      }
      phrase.Parts.Enqueue(pcm);
    }
    Wake();
  }

  /// <summary>O toque curto que diz "estou ouvindo": duas notas baixas, sem esperar a folga.</summary>
  public void Chime() {
    var notes = new[] { 587.33, 880.0 };
    var each = Rate * 85 / 1000;
    var pcm = new byte[each * notes.Length * 2];
    for (var i = 0; i < each * notes.Length; i++) {
      var at = i % each / (double)each;
      var shape = Math.Sin(Math.PI * Math.Min(1, at * 6) / 2) * Math.Pow(1 - at, 1.5);
      var sample = (short)(Math.Sin(2 * Math.PI * notes[i / each] * i / Rate) * shape * 0.16 * short.MaxValue);
      pcm[i * 2] = (byte)sample;
      pcm[i * 2 + 1] = (byte)(sample >> 8);
    }
    lock (gate) {
      if (phrases.Count > 0) return;
      leadFrames = 0;
      var phrase = new Phrase { Id = -1, Complete = true };
      phrase.Parts.Enqueue(pcm);
      phrases.Add(phrase);
    }
    Wake();
  }

  /// <summary>Não vem mais nenhum pedaço desta frase.</summary>
  public void Complete(int id) {
    lock (gate) {
      var phrase = phrases.Find(p => p.Id == id);
      if (phrase != null) phrase.Complete = true;
    }
    Wake();
  }

  public void Pause(bool on) {
    paused = on;
    Wake();
  }

  /// <summary>Cala na hora e esquece o que faltava.</summary>
  public void Hush() {
    lock (gate) phrases.Clear();
    paused = false;
    Wake();
  }

  /// <summary>Sem alto-falante: dá as frases por ouvidas, para a conversa não esperar para sempre.</summary>
  protected override void OnSilence() {
    List<Phrase> lost;
    lock (gate) {
      lost = new List<Phrase>(phrases);
      phrases.Clear();
    }
    foreach (var phrase in lost) {
      started(phrase.Id);
      finished(phrase.Id);
    }
  }

  protected override byte[] Next(int count) {
    var output = new byte[count];
    var filled = 0;
    var begun = new List<int>();
    var ended = new List<int>();
    lock (gate) {
      if (!paused && phrases.Count > 0 && leadFrames > 0) {
        leadFrames -= count / 2;
      } else if (!paused) {
        while (filled < count && phrases.Count > 0) {
          var phrase = phrases[0];
          if (phrase.Parts.Count == 0) {
            if (!phrase.Complete) {
              // Acabou o som no meio da frase: a síntese não acompanhou. Espera um pouco mais da próxima.
              if (phrase.Started) {
                lead = Math.Min(LeadMax, lead * 1.6);
                leadFrames = (long)(lead * Rate);
              }
              break;
            }
            phrases.RemoveAt(0);
            lead = Math.Max(LeadMin, lead * 0.92);
            ended.Add(phrase.Id);
            continue;
          }
          if (!phrase.Started) {
            phrase.Started = true;
            begun.Add(phrase.Id);
          }
          var part = phrase.Parts.Peek();
          var take = Math.Min(part.Length - phrase.Offset, count - filled);
          Buffer.BlockCopy(part, phrase.Offset, output, filled, take);
          filled += take;
          phrase.Offset += take;
          if (phrase.Offset >= part.Length) {
            phrase.Parts.Dequeue();
            phrase.Offset = 0;
          }
        }
      }
    }
    Level = Loudness(output, filled);
    foreach (var id in begun) started(id);
    foreach (var id in ended) finished(id);
    return output;
  }
}

/// <summary>O acesso ao som do Windows (WASAPI), no modo compartilhado e com conversão de formato.</summary>
static class Wasapi {
  const uint AutoConvert = 0x80000000, GoodConversion = 0x08000000;
  /// <summary>O que o som é, para o Windows. "Alerts" e "Communications" abaixam a música enquanto tocam.</summary>
  public const int Other = 0, Communications = 3, Alerts = 4;

  public static IAudioClient2 Open(bool capture, int category, int rate, int bufferMs) {
    var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    IMMDevice device = null;
    object unknown;
    try {
      // 0 = o aparelho padrão. O de "comunicação" costuma ser o fone, que pode estar na gaveta.
      Check(enumerator.GetDefaultAudioEndpoint(capture ? 1 : 0, 0, out device));
      var iid = typeof(IAudioClient2).GUID;
      Check(device.Activate(ref iid, 23, IntPtr.Zero, out unknown));
    } finally {
      if (device != null) Marshal.ReleaseComObject(device);
      Marshal.ReleaseComObject(enumerator);
    }
    var client = (IAudioClient2)unknown;
    try {
      var properties = new AudioClientProperties {
        Size = (uint)Marshal.SizeOf(typeof(AudioClientProperties)),
        Category = category,
      };
      Check(client.SetClientProperties(ref properties));
      var format = new WaveFormat {
        Tag = 1, Channels = 1, SamplesPerSecond = (uint)rate, BytesPerSecond = (uint)rate * 2, BlockAlign = 2, BitsPerSample = 16, Extra = 0,
      };
      Check(client.Initialize(0, AutoConvert | GoodConversion, bufferMs * 10000L, 0, ref format, IntPtr.Zero));
      return client;
    } catch {
      Marshal.ReleaseComObject(client);
      throw;
    }
  }

  public static object Service(IAudioClient2 client, Guid iid) {
    object service;
    Check(client.GetService(ref iid, out service));
    return service;
  }

  public static void Check(int result) {
    if (result < 0) Marshal.ThrowExceptionForHR(result);
  }

  public static string Explain(Exception error) {
    var code = Marshal.GetHRForException(error);
    if (code == unchecked((int)0x80070005)) return "O Windows bloqueou o microfone. Libere em Configurações, Privacidade e segurança, Microfone.";
    if (code == unchecked((int)0x80070490)) return "Não encontrei um microfone neste computador.";
    return "O microfone parou de responder. Vou continuar tentando.";
  }
}

[StructLayout(LayoutKind.Sequential, Pack = 2)]
struct WaveFormat {
  public ushort Tag, Channels;
  public uint SamplesPerSecond, BytesPerSecond;
  public ushort BlockAlign, BitsPerSample, Extra;
}

[StructLayout(LayoutKind.Sequential)]
struct AudioClientProperties {
  public uint Size;
  public int Offload;
  public int Category;
  public int Options;
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumerator { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  [PreserveSig] int EnumAudioEndpoints(int flow, int states, out IntPtr devices);
  [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  [PreserveSig] int Activate(ref Guid iid, uint context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
}

[ComImport, Guid("726778CD-F60A-4EDA-82DE-E47610CD78AA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient2 {
  [PreserveSig] int Initialize(int mode, uint flags, long duration, long period, ref WaveFormat format, IntPtr session);
  [PreserveSig] int GetBufferSize(out uint frames);
  [PreserveSig] int GetStreamLatency(out long latency);
  [PreserveSig] int GetCurrentPadding(out uint frames);
  [PreserveSig] int IsFormatSupported(int mode, ref WaveFormat format, out IntPtr closest);
  [PreserveSig] int GetMixFormat(out IntPtr format);
  [PreserveSig] int GetDevicePeriod(out long normal, out long minimum);
  [PreserveSig] int Start();
  [PreserveSig] int Stop();
  [PreserveSig] int Reset();
  [PreserveSig] int SetEventHandle(IntPtr handle);
  [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
  [PreserveSig] int IsOffloadCapable(int category, out int capable);
  [PreserveSig] int SetClientProperties(ref AudioClientProperties properties);
}

[ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient {
  [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong position, out ulong clock);
  [PreserveSig] int ReleaseBuffer(uint frames);
  [PreserveSig] int GetNextPacketSize(out uint frames);
}

[ComImport, Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioRenderClient {
  [PreserveSig] int GetBuffer(uint frames, out IntPtr data);
  [PreserveSig] int ReleaseBuffer(uint frames, uint flags);
}
