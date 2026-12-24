using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;

/// <summary>
/// Quem está com a câmera aberta. O Windows avisa na hora em que alguém a abre ou larga, e é assim que
/// o JARVIS sai da frente de uma chamada de vídeo.
/// </summary>
sealed class CameraUsers : ISensorActivitiesReportCallback {
  const int MediaFoundation = 0x00020070, Lite = 1;

  readonly ISensorActivityMonitor monitor;
  readonly Action<bool> changed;

  /// <summary>"changed" recebe se há outro programa usando a câmera, e pode vir de qualquer linha.</summary>
  public CameraUsers(Action<bool> changed) {
    this.changed = changed;
    MFStartup(MediaFoundation, Lite);
    MFCreateSensorActivityMonitor(this, out monitor);
    monitor.Start();
  }

  public void Stop() {
    try {
      monitor.Stop();
    } catch (COMException error) {
      Log.Write("o aviso de quem usa a câmera não parou direito", error);
    }
  }

  public void OnActivitiesReport(ISensorActivitiesReport reports) {
    try {
      changed(Others(reports));
    } catch (COMException error) {
      Log.Write("não deu para saber quem usa a câmera", error);
    }
  }

  static bool Others(ISensorActivitiesReport reports) {
    uint cameras;
    reports.GetCount(out cameras);
    for (uint i = 0; i < cameras; i++) {
      ISensorActivityReport camera;
      reports.GetActivityReport(i, out camera);
      uint programs;
      camera.GetProcessCount(out programs);
      for (uint p = 0; p < programs; p++) {
        ISensorProcessActivity program;
        camera.GetProcessActivity(p, out program);
        int streaming;
        uint id;
        program.GetStreamingState(out streaming);
        program.GetProcessId(out id);
        if (streaming != 0 && !Mine((int)id)) return true;
      }
    }
    return false;
  }

  /// <summary>A foto que a pessoa pede sai de outra cópia deste mesmo programa.</summary>
  static bool Mine(int id) {
    try {
      using (var other = Process.GetProcessById(id))
      using (var me = Process.GetCurrentProcess()) {
        return other.Id == me.Id || string.Equals(other.MainModule.FileName, me.MainModule.FileName, StringComparison.OrdinalIgnoreCase);
      }
    } catch (ArgumentException) {
      return false; // já fechou
    } catch (InvalidOperationException) {
      return false; // idem
    } catch (Win32Exception) {
      return false; // de outro dono: não é daqui
    }
  }

  [DllImport("mfplat.dll", PreserveSig = false)]
  static extern void MFStartup(int version, int flags);
  [DllImport("mfsensorgroup.dll", PreserveSig = false)]
  static extern void MFCreateSensorActivityMonitor(ISensorActivitiesReportCallback callback, out ISensorActivityMonitor monitor);
}

// Do mfidl.h, na ordem em que o Windows espera cada função.

[ComImport, Guid("d0cef145-b3f4-4340-a2e5-7a5080ca05cb"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISensorActivityMonitor {
  void Start();
  void Stop();
}

[ComImport, Guid("de5072ee-dbe3-46dc-8a87-b6f631194751"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISensorActivitiesReportCallback {
  void OnActivitiesReport(ISensorActivitiesReport reports);
}

[ComImport, Guid("683f7a5e-4a19-43cd-b1a9-dbf4ab3f7777"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISensorActivitiesReport {
  void GetCount(out uint count);
  void GetActivityReport(uint index, out ISensorActivityReport report);
}

[ComImport, Guid("3e8c4be1-a8c2-4528-90de-2851bde5fead"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISensorActivityReport {
  void GetFriendlyName(IntPtr name, uint size, out uint written);
  void GetSymbolicLink(IntPtr link, uint size, out uint written);
  void GetProcessCount(out uint count);
  void GetProcessActivity(uint index, out ISensorProcessActivity process);
}

[ComImport, Guid("39dc7f4a-b141-4719-813c-a7f46162a2b8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISensorProcessActivity {
  void GetProcessId(out uint id);
  void GetStreamingState(out int streaming);
  void GetStreamingMode(out int mode);
  void GetReportTime(out long time);
}
