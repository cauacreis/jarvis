using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Windows.Foundation;
using Windows.Graphics.Imaging;
using Windows.Media.Capture;
using Windows.Media.Capture.Frames;
using Windows.Media.MediaProperties;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

/// <summary>
/// Os olhos: a câmera abre quando o servidor pede uma foto, espera a luz acertar, guarda a
/// imagem mais nítida e fecha. Nada é gravado em disco aqui. O texto que aparece na foto é
/// lido pelo próprio Windows, neste computador.
/// </summary>
static class Camera {
  /// <summary>
  /// Ao abrir, a câmera acerta a luz sozinha, começando do preto, e depois de muito tempo parada
  /// demora mais. A foto sai quando a luz para de mudar.
  /// </summary>
  const int SettleMs = 600, SettleMaxMs = 3000, SteadyMs = 250, ChooseMs = 500, PatienceMs = 6500;
  /// <summary>Média de luz, de 0 a 255. Se nunca passar disto, a lente está tampada ou o lugar está no escuro.</summary>
  public const double Dark = 9;

  /// <summary>A mesma foto em dois tamanhos: a que a pessoa vê e a que um computador lento consegue ler logo.</summary>
  public static object Photo(int side, int smaller) {
    if (Native.ScreenLocked()) throw new Hands.Refusal(Locked);
    return Away(() => Take(side, smaller));
  }

  /// <summary>O texto de uma imagem que já existe: uma foto anexada na conversa, por exemplo.</summary>
  public static object ReadText(string base64) {
    return Away(() => {
      using (var stream = new MemoryStream(Convert.FromBase64String(base64)))
      using (var picture = new Bitmap(stream)) return Json.Object("texto", Text(new Frame(picture)));
    });
  }

  /// <summary>A câmera do Windows não gosta da linha principal: o trabalho vai para outra.</summary>
  public static object Away(Func<object> work) {
    return Task.Run(work).GetAwaiter().GetResult();
  }

  static object Take(int side, int smaller) {
    string id;
    var group = Find(true, out id);
    using (var capture = Open(group, id, MediaCaptureSharingMode.ExclusiveControl, MediaCaptureSharingMode.SharedReadOnly)) {
      var best = Choose(capture, capture.FrameSources[id]);
      if (best.Light < Dark) throw new Hands.Refusal(Black);
      var text = Text(best);
      using (var picture = best.Picture(side))
      using (var small = best.Picture(smaller)) return Json.Object("imagem", Jpeg(picture), "pequena", Jpeg(small), "texto", text);
    }
  }

  public const string Busy = "Não consegui abrir a câmera. Outro programa pode estar usando.";
  public const string Locked = "Com a tela bloqueada, a câmera fica fechada.";
  public const string Black = "A imagem da câmera veio preta. Confira se ela não está tampada e se o lugar tem luz.";

  /// <summary>
  /// A câmera deste computador, de preferência a que fica virada para a pessoa. A de um celular ligado
  /// ao Windows aparece na mesma lista: só com "phone", e se não houver outra.
  /// </summary>
  public static MediaFrameSourceGroup Find(bool phone, out string id) {
    MediaFrameSourceGroup best = null;
    var most = phone ? -1 : 1;
    id = null;
    foreach (var group in Wait(MediaFrameSourceGroup.FindAllAsync(), 5000)) {
      var color = group.SourceInfos.FirstOrDefault(s => s.SourceKind == MediaFrameSourceKind.Color && s.MediaStreamType != MediaStreamType.Photo);
      if (color == null) continue;
      var device = color.DeviceInformation;
      var own = (device == null ? group.Id : device.Id).IndexOf("VCAMDEVAPI", StringComparison.OrdinalIgnoreCase) < 0;
      var front = device != null && device.EnclosureLocation != null && device.EnclosureLocation.Panel == Windows.Devices.Enumeration.Panel.Front;
      var rank = (own ? 2 : 0) + (front ? 1 : 0);
      if (rank <= most) continue;
      most = rank;
      best = group;
      id = color.Id;
    }
    if (best == null) throw new Hands.Refusal("Não achei nenhuma câmera neste computador.");
    return best;
  }

  /// <summary>Tenta cada modo, na ordem. Com a câmera só para si dá para pedir uma imagem maior; se outro programa já a usa, olha junto com ele.</summary>
  public static MediaCapture Open(MediaFrameSourceGroup group, string id, params MediaCaptureSharingMode[] ways) {
    Exception why = null;
    foreach (var sharing in ways) {
      var capture = new MediaCapture();
      try {
        Wait(capture.InitializeAsync(new MediaCaptureInitializationSettings {
          SourceGroup = group, SharingMode = sharing, StreamingCaptureMode = StreamingCaptureMode.Video, MemoryPreference = MediaCaptureMemoryPreference.Cpu,
        }), 10000);
        if (sharing == MediaCaptureSharingMode.ExclusiveControl) UseGoodSize(capture.FrameSources[id]);
        return capture;
      } catch (UnauthorizedAccessException) {
        capture.Dispose();
        throw new Hands.Refusal("O Windows não deixou usar a câmera. Ligue o acesso em Configurações, Privacidade e segurança, Câmera.");
      } catch (Exception error) {
        capture.Dispose();
        why = error;
      }
    }
    Log.Write("a câmera não abriu", why);
    throw new Hands.Refusal(Busy);
  }

  /// <summary>Perto de 1280x720: dá para ler um rótulo, e a foto continua leve.</summary>
  static void UseGoodSize(MediaFrameSource source) {
    var good = source.SupportedFormats
      .Where(f => f.VideoFormat != null && f.VideoFormat.Width <= 1920 && f.FrameRate.Denominator > 0 && f.FrameRate.Numerator / f.FrameRate.Denominator >= 10)
      .OrderBy(f => Math.Abs((long)f.VideoFormat.Width * f.VideoFormat.Height - 1280 * 720))
      .FirstOrDefault();
    if (good != null) Wait(source.SetFormatAsync(good), 5000);
  }

  /// <summary>Deixa a luz acertar e fica com a imagem mais nítida dos instantes seguintes: mão mexendo borra.</summary>
  static Frame Choose(MediaCapture capture, MediaFrameSource source) {
    Frame best = null;
    using (var reader = Wait(capture.CreateFrameReaderAsync(source, MediaEncodingSubtypes.Bgra8), 5000)) {
      reader.AcquisitionMode = MediaFrameReaderAcquisitionMode.Realtime;
      if (Wait(reader.StartAsync(), 5000) != MediaFrameReaderStartStatus.Success) throw new Hands.Refusal(Busy);
      try {
        var clock = Stopwatch.StartNew();
        long first = -1, ready = -1, checkedAt = 0;
        double lightThen = 0;
        while (clock.ElapsedMilliseconds < PatienceMs) {
          Thread.Sleep(40);
          using (var arrived = reader.TryAcquireLatestFrame()) {
            if (arrived == null || arrived.VideoMediaFrame == null) continue;
            using (var bitmap = arrived.VideoMediaFrame.SoftwareBitmap) {
              if (bitmap == null) continue;
              var now = clock.ElapsedMilliseconds;
              if (first < 0) first = now;
              var frame = new Frame(bitmap);
              if (ready < 0) {
                if (now - checkedAt >= SteadyMs) {
                  var steady = Math.Abs(frame.Light - lightThen) <= Math.Max(1, frame.Light * 0.05);
                  if (frame.Light >= Dark && now - first >= SettleMs && (steady || now - first >= SettleMaxMs)) ready = now;
                  checkedAt = now;
                  lightThen = frame.Light;
                }
                // Enquanto a luz muda, a mais nova só serve se nenhuma melhor vier depois.
                if (ready < 0) {
                  frame.Sharpness = 0;
                  best = frame;
                  continue;
                }
              }
              if (best == null || frame.Sharpness > best.Sharpness) best = frame;
              if (now - ready > ChooseMs) break;
            }
          }
        }
      } finally {
        Wait(reader.StopAsync(), 3000);
      }
    }
    if (best == null) throw new Hands.Refusal("A câmera abriu, mas não mandou nenhuma imagem. Tente de novo.");
    return best;
  }

  static string Text(Frame frame) {
    try {
      var engine = OcrEngine.TryCreateFromUserProfileLanguages();
      if (engine == null || Math.Max(frame.Width, frame.Height) > OcrEngine.MaxImageDimension) return "";
      using (var bitmap = frame.ForWindows()) {
        return string.Join("\n", Wait(engine.RecognizeAsync(bitmap), 10000).Lines.Select(l => l.Text));
      }
    } catch (Exception error) {
      // Sem a leitura do Windows, o modelo ainda vê a imagem.
      Log.Write("a leitura de texto da imagem falhou", error);
      return "";
    }
  }

  public static T Wait<T>(IAsyncOperation<T> operation, int ms) {
    Finish(operation, ms);
    return operation.GetResults();
  }

  public static void Wait(IAsyncAction action, int ms) {
    Finish(action, ms);
    action.GetResults();
  }

  /// <summary>O compilador que vem com o Windows não sabe esperar (await) por estas chamadas.</summary>
  static void Finish(IAsyncInfo operation, int ms) {
    var clock = Stopwatch.StartNew();
    while (operation.Status == AsyncStatus.Started) {
      if (clock.ElapsedMilliseconds > ms) {
        operation.Cancel();
        throw new TimeoutException("a câmera demorou demais para responder");
      }
      Thread.Sleep(5);
    }
  }

  static string Jpeg(Bitmap picture) {
    using (var stream = new MemoryStream())
    using (var quality = new EncoderParameters(1)) {
      quality.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 85L);
      picture.Save(stream, ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid), quality);
      return Convert.ToBase64String(stream.ToArray());
    }
  }

  /// <summary>Uma imagem na memória, com quatro bytes por ponto, e o que dá para medir nela.</summary>
  class Frame {
    readonly byte[] pixels;
    public readonly int Width, Height;
    public readonly double Light;
    public double Sharpness;

    public Frame(SoftwareBitmap source) {
      using (var plain = SoftwareBitmap.Convert(source, BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore)) {
        Width = plain.PixelWidth;
        Height = plain.PixelHeight;
        pixels = new byte[Width * Height * 4];
        var bytes = new Windows.Storage.Streams.Buffer((uint)pixels.Length);
        plain.CopyToBuffer(bytes);
        using (var reader = DataReader.FromBuffer(bytes)) reader.ReadBytes(pixels);
      }
      Measure(out Light, out Sharpness);
    }

    public Frame(Bitmap source) {
      Width = source.Width;
      Height = source.Height;
      pixels = new byte[Width * Height * 4];
      var data = source.LockBits(new Rectangle(0, 0, Width, Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
      try {
        Marshal.Copy(data.Scan0, pixels, 0, pixels.Length);
      } finally {
        source.UnlockBits(data);
      }
    }

    /// <summary>A luz média, e quanto a imagem muda de um ponto para o vizinho: borrada, muda pouco.</summary>
    void Measure(out double light, out double sharpness) {
      double sum = 0, change = 0;
      long count = 0;
      for (var y = 0; y < Height - 2; y += 4) {
        for (var x = 0; x < Width - 2; x += 4) {
          var at = (y * Width + x) * 4 + 1;
          int here = pixels[at], right = pixels[at + 8], below = pixels[at + Width * 8];
          sum += here;
          change += (here - right) * (here - right) + (here - below) * (here - below);
          count++;
        }
      }
      light = count == 0 ? 0 : sum / count;
      sharpness = count == 0 ? 0 : change / count;
    }

    public SoftwareBitmap ForWindows() {
      using (var writer = new DataWriter()) {
        writer.WriteBytes(pixels);
        return SoftwareBitmap.CreateCopyFromBuffer(writer.DetachBuffer(), BitmapPixelFormat.Bgra8, Width, Height, BitmapAlphaMode.Ignore);
      }
    }

    /// <summary>A mesma imagem com o lado maior no máximo em "side".</summary>
    public Bitmap Picture(int side) {
      var whole = new Bitmap(Width, Height, PixelFormat.Format32bppRgb);
      var data = whole.LockBits(new Rectangle(0, 0, Width, Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
      Marshal.Copy(pixels, 0, data.Scan0, pixels.Length);
      whole.UnlockBits(data);
      var scale = Math.Min(1.0, (double)side / Math.Max(Width, Height));
      if (scale >= 1) return whole;
      var small = new Bitmap(Math.Max(1, (int)Math.Round(Width * scale)), Math.Max(1, (int)Math.Round(Height * scale)), PixelFormat.Format24bppRgb);
      using (whole)
      using (var g = Graphics.FromImage(small)) {
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.DrawImage(whole, 0, 0, small.Width, small.Height);
      }
      return small;
    }
  }
}
