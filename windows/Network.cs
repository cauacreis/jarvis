using System;
using System.Runtime.InteropServices;
using Windows.AI.MachineLearning;
using Windows.Foundation;

/// <summary>Um reconhecedor pequeno, rodado pelo próprio Windows, só com o processador e uma linha.</summary>
sealed class Network : IDisposable {
  readonly LearningModelSession session;
  readonly string input;
  readonly long[] shape;

  public Network(string file, params long[] shape) {
    this.shape = shape;
    var model = LearningModel.LoadFromFilePath(file);
    foreach (var feature in model.InputFeatures) input = feature.Name;
    var options = new LearningModelSessionOptions { BatchSizeOverride = 1 };
    ((ILearningModelSessionOptionsNative)(object)options).SetIntraOpNumThreadsOverride(1);
    session = new LearningModelSession(model, new LearningModelDevice(LearningModelDeviceKind.Cpu), options);
  }

  public float[][] Run(float[] data, params string[] outputs) {
    var binding = new LearningModelBinding(session);
    binding.Bind(input, TensorFloat.CreateFromArray(shape, data));
    var result = session.Evaluate(binding, "").Outputs;
    var all = new float[outputs.Length][];
    for (var i = 0; i < outputs.Length; i++) all[i] = Copy((TensorFloat)result[outputs[i]]);
    return all;
  }

  static float[] Copy(TensorFloat tensor) {
    using (var memory = tensor.CreateReference()) return RawMemory.Floats(memory);
  }

  public void Dispose() {
    session.Dispose();
  }

  [ComImport, Guid("c71e953f-37b4-4564-8658-d8396866db0d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ILearningModelSessionOptionsNative {
    void SetIntraOpNumThreadsOverride(uint threads);
  }
}

/// <summary>Lê de uma vez a memória que o Windows empresta: de número em número, uma imagem levaria segundos.</summary>
static class RawMemory {
  static IntPtr Start(IMemoryBufferReference memory, out int size) {
    IntPtr bytes;
    uint capacity;
    ((IMemoryBufferByteAccess)(object)memory).GetBuffer(out bytes, out capacity);
    size = (int)capacity;
    return bytes;
  }

  public static float[] Floats(IMemoryBufferReference memory) {
    int size;
    var start = Start(memory, out size);
    var values = new float[size / 4];
    if (values.Length > 0) Marshal.Copy(start, values, 0, values.Length);
    return values;
  }

  /// <summary>As linhas de uma imagem. Na memória do Windows pode sobrar um pedaço no fim de cada uma.</summary>
  public static void CopyRows(IMemoryBufferReference memory, int first, int stride, byte[] into, int row, int rows) {
    int size;
    var start = Start(memory, out size);
    if (stride < row || first + (long)stride * (rows - 1) + row > size) throw new ArgumentException("a imagem veio num formato diferente do pedido");
    if (stride == row) {
      Marshal.Copy(IntPtr.Add(start, first), into, 0, row * rows);
      return;
    }
    for (var y = 0; y < rows; y++) Marshal.Copy(IntPtr.Add(start, first + y * stride), into, y * row, row);
  }

  [ComImport, Guid("5B0D3235-4DBA-4D44-865E-8F1D0E4FD04D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMemoryBufferByteAccess {
    void GetBuffer(out IntPtr buffer, out uint capacity);
  }
}
