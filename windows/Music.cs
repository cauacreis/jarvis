using System;
using Windows.Media.Control;

/// <summary>O que está tocando, seja qual for o programa: quem conta é o Windows, e é a mesma música que as teclas de mídia controlam.</summary>
static class Music {
  static GlobalSystemMediaTransportControlsSessionManager manager;

  public static bool Playing { get { return Is(GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing); } }
  public static bool Paused { get { return Is(GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused); } }

  static bool Is(GlobalSystemMediaTransportControlsSessionPlaybackStatus wanted) {
    try {
      if (manager == null) manager = Camera.Wait(GlobalSystemMediaTransportControlsSessionManager.RequestAsync(), 2000);
      var session = manager.GetCurrentSession();
      return session != null && session.GetPlaybackInfo().PlaybackStatus == wanted;
    } catch (Exception error) {
      // Um player que fechou no meio da pergunta: vale como nada tocando.
      Log.Write("não deu para saber se há música tocando", error);
      manager = null;
      return false;
    }
  }
}
