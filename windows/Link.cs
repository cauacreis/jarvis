using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

/// <summary>A conversa do programa com o servidor: um WebSocket só, neste computador, que se refaz sozinho.</summary>
class Link {
  /// <summary>Uns 5 s de microfone: se o servidor travar, o som velho é jogado fora em vez de acumular.</summary>
  const int MaxWaitingSound = 250;

  struct Outgoing {
    public byte[] Data;
    public bool Text;
  }

  readonly Func<bool> serverUp;
  readonly CancellationTokenSource stop = new CancellationTokenSource();
  BlockingCollection<Outgoing> outbox = new BlockingCollection<Outgoing>();

  public event Action<bool> Connected;
  public event Action<Dictionary<string, object>> Received;
  /// <summary>Um pedaço da voz do assistente: o número da frase e o som.</summary>
  public event Action<int, byte[]> Voice;

  public Link(Func<bool> serverUp) {
    this.serverUp = serverUp;
  }

  public void Start() {
    Task.Run((Func<Task>)Loop);
  }

  public void Stop() {
    stop.Cancel();
  }

  public void Send(params object[] pairs) {
    Send(Json.Object(pairs));
  }

  public void Send(Dictionary<string, object> message) {
    Put(new Outgoing { Data = Encoding.UTF8.GetBytes(Json.Write(message)), Text = true });
  }

  public void SendSound(byte[] pcm) {
    if (outbox.Count < MaxWaitingSound) Put(new Outgoing { Data = pcm });
  }

  void Put(Outgoing message) {
    try {
      outbox.Add(message);
    } catch (InvalidOperationException) {
      // a ligação está sendo refeita: este recado não vale mais
    }
  }

  async Task Loop() {
    while (!stop.IsCancellationRequested) {
      if (serverUp()) await Once();
      try {
        await Task.Delay(1000, stop.Token);
      } catch (OperationCanceledException) {
        return;
      }
    }
  }

  async Task Once() {
    var box = new BlockingCollection<Outgoing>();
    var connected = false;
    using (var socket = new ClientWebSocket())
    using (var over = CancellationTokenSource.CreateLinkedTokenSource(stop.Token)) {
      socket.Options.Proxy = null;
      socket.Options.SetRequestHeader("Origin", Program.Address);
      try {
        await socket.ConnectAsync(new Uri(Program.Address.Replace("http://", "ws://") + "/api/companheiro"), over.Token);
        outbox = box;
        connected = true;
        Tell(true);
        var sending = Task.Factory.StartNew(() => SendAll(socket, box, over.Token), over.Token, TaskCreationOptions.LongRunning, TaskScheduler.Default);
        await ReceiveAll(socket, over.Token);
        over.Cancel();
        box.CompleteAdding();
        await Task.WhenAny(sending, Task.Delay(500));
      } catch (WebSocketException) {
        // o servidor caiu ou está reiniciando
      } catch (OperationCanceledException) {
        // o programa está fechando
      } catch (IOException) {
        // idem
      } catch (ObjectDisposedException) {
        // idem
      }
    }
    if (!box.IsAddingCompleted) box.CompleteAdding();
    if (connected) Tell(false);
  }

  void Tell(bool on) {
    var connected = Connected;
    if (connected != null) connected(on);
  }

  static void SendAll(ClientWebSocket socket, BlockingCollection<Outgoing> box, CancellationToken over) {
    try {
      foreach (var message in box.GetConsumingEnumerable(over)) {
        if (socket.State != WebSocketState.Open) return;
        var kind = message.Text ? WebSocketMessageType.Text : WebSocketMessageType.Binary;
        socket.SendAsync(new ArraySegment<byte>(message.Data), kind, true, over).Wait(over);
      }
    } catch (OperationCanceledException) {
      // a ligação acabou
    } catch (AggregateException) {
      // idem: quem recebe é que percebe e refaz
    } catch (ObjectDisposedException) {
      // idem
    }
  }

  async Task ReceiveAll(ClientWebSocket socket, CancellationToken over) {
    var buffer = new byte[64 * 1024];
    var whole = new MemoryStream();
    while (socket.State == WebSocketState.Open) {
      var part = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), over);
      if (part.MessageType == WebSocketMessageType.Close) return;
      whole.Write(buffer, 0, part.Count);
      if (!part.EndOfMessage) continue;
      var data = whole.ToArray();
      whole.SetLength(0);
      try {
        Deliver(part.MessageType, data);
      } catch (Exception error) {
        Log.Write("um recado do servidor não foi atendido", error);
      }
    }
  }

  void Deliver(WebSocketMessageType kind, byte[] data) {
    if (kind == WebSocketMessageType.Text) {
      var message = Json.Parse(Encoding.UTF8.GetString(data));
      var received = Received;
      if (message != null && received != null) received(message);
      return;
    }
    if (data.Length < 6) return;
    var pcm = new byte[data.Length - 4];
    Buffer.BlockCopy(data, 4, pcm, 0, pcm.Length);
    var voice = Voice;
    if (voice != null) voice(BitConverter.ToInt32(data, 0), pcm);
  }
}
