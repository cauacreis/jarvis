using System;
using Windows.Graphics.Imaging;
using Windows.Media.Capture;
using Windows.Media.Capture.Frames;
using Windows.Media.MediaProperties;

/// <summary>
/// A câmera aberta para ver gestos: uma imagem de cada vez, por cima da anterior. Abre junto com quem
/// mais quiser usá-la, sem mudar nada nela.
/// </summary>
sealed class CameraEyes : IDisposable {
  readonly MediaCapture capture;
  readonly MediaFrameReader reader;

  public CameraEyes() {
    string id;
    var group = Camera.Find(false, out id);
    capture = Camera.Open(group, id, MediaCaptureSharingMode.SharedReadOnly);
    try {
      reader = Camera.Wait(capture.CreateFrameReaderAsync(capture.FrameSources[id], MediaEncodingSubtypes.Bgra8), 5000);
      reader.AcquisitionMode = MediaFrameReaderAcquisitionMode.Realtime;
      if (Camera.Wait(reader.StartAsync(), 5000) != MediaFrameReaderStartStatus.Success) throw new Hands.Refusal(Camera.Busy);
    } catch (Exception) {
      if (reader != null) reader.Dispose();
      capture.Dispose();
      throw;
    }
  }

  /// <summary>A imagem mais nova, se chegou uma desde a última vez.</summary>
  public bool Next(Pixels into) {
    using (var arrived = reader.TryAcquireLatestFrame()) {
      if (arrived == null || arrived.VideoMediaFrame == null) return false;
      using (var bitmap = arrived.VideoMediaFrame.SoftwareBitmap) {
        if (bitmap == null) return false;
        using (var locked = bitmap.LockBuffer(BitmapBufferAccessMode.Read)) {
          var plane = locked.GetPlaneDescription(0);
          into.Resize(plane.Width, plane.Height);
          using (var memory = locked.CreateReference()) RawMemory.CopyRows(memory, plane.StartIndex, plane.Stride, into.Bytes, plane.Width * 4, plane.Height);
        }
        return true;
      }
    }
  }

  public void Dispose() {
    try {
      Camera.Wait(reader.StopAsync(), 3000);
    } catch (Exception error) {
      Log.Write("a câmera não fechou direito", error);
    }
    reader.Dispose();
    capture.Dispose();
  }
}
