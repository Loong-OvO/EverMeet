// Built as a standalone x64 helper by the .NET Framework compiler. Use the
// process-exclusion virtual device, never an endpoint or a microphone.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

[ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IActivation {
    [PreserveSig] int GetActivateResult(out int status, [MarshalAs(UnmanagedType.IUnknown)] out object device);
}

[ComVisible(true), Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICompletion {
    void ActivateCompleted(IActivation operation);
}

[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAudioClient {
    void Initialize(int mode, uint flags, long duration, long period, ref WaveFormat format, IntPtr session);
    void GetBufferSize(out uint frames);
    void GetStreamLatency(out long latency);
    void GetCurrentPadding(out uint frames);
    void IsFormatSupported(int mode, IntPtr format, IntPtr closest);
    void GetMixFormat(out IntPtr format);
    void GetDevicePeriod(out long normal, out long minimum);
    void Start();
    void Stop();
    void Reset();
    void SetEventHandle(IntPtr handle);
    void GetService(ref Guid id, [MarshalAs(UnmanagedType.IUnknown)] out object service);
}

[ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICaptureClient {
    void GetBuffer(out IntPtr data, out uint frames, out uint flags, IntPtr position, IntPtr timestamp);
    void ReleaseBuffer(uint frames);
    void GetNextPacketSize(out uint frames);
}

[StructLayout(LayoutKind.Sequential, Pack=2)]
public struct WaveFormat {
    public ushort format, channels;
    public uint rate, bytesPerSecond;
    public ushort block, bits, extra;
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public sealed class PlusLoopback : ICompletion {
    [StructLayout(LayoutKind.Sequential)]
    private struct VariantBlob {
        public ushort type, reserved1, reserved2, reserved3;
        public uint size;
        public IntPtr bytes;
    }

    [DllImport("Mmdevapi.dll", CharSet=CharSet.Unicode, ExactSpelling=true, PreserveSig=true)]
    private static extern int ActivateAudioInterfaceAsync(string path, ref Guid id,
        ref VariantBlob parameters, ICompletion callback, out IActivation operation);

    // Only static step names and numeric HRESULTs on stderr. Never print
    // exceptions, device names, process identifiers or any captured samples.
    private static volatile string step = "CHECK";
    private static void Stage(string name) {
        step = name;
        try { Console.Error.WriteLine("WASAPI " + name); } catch {}
    }
    private static int Failed(int hr) {
        try { Console.Error.WriteLine("WASAPI " + step + " HRESULT=0x" + hr.ToString("X8")); } catch {}
        return 1;
    }

    private readonly ManualResetEvent completed = new ManualResetEvent(false);
    private IAudioClient client;
    private Exception failure;

    public void ActivateCompleted(IActivation operation) {
        try {
            int status;
            object device;
            Stage("GET_RESULT");
            Marshal.ThrowExceptionForHR(operation.GetActivateResult(out status, out device), new IntPtr(-1));
            Stage("ACTIVATION");
            Marshal.ThrowExceptionForHR(status, new IntPtr(-1));
            Stage("CLIENT");
            client = (IAudioClient)device;
        } catch (Exception e) { failure = e; }
        finally { completed.Set(); }
    }

    private void Activate(int pid) {
        const int ProcessLoopback = 1, ExcludeTargetProcessTree = 1;
        int[] parameters = { ProcessLoopback, pid, ExcludeTargetProcessTree };
        var buffer = GCHandle.Alloc(parameters, GCHandleType.Pinned);
        try {
            var blob = new VariantBlob { type=65, size=12, bytes=buffer.AddrOfPinnedObject() };
            IActivation operation;
            Guid id = typeof(IAudioClient).GUID;
            Stage("EXCLUDE_TREE");
            Marshal.ThrowExceptionForHR(ActivateAudioInterfaceAsync(@"VAD\Process_Loopback", ref id, ref blob, this, out operation), new IntPtr(-1));
            if (!completed.WaitOne(5000)) { Stage("ACTIVATION_TIMEOUT"); throw new TimeoutException(); }
            GC.KeepAlive(operation);
            if (failure != null) throw failure;
        } finally { buffer.Free(); }
    }

    [MTAThread]
    public static int Main(string[] args) {
        if (IntPtr.Size != 8 || args.Length != 1 || Marshal.SizeOf(typeof(VariantBlob)) != 24
            || Marshal.OffsetOf(typeof(VariantBlob), "bytes").ToInt32() != 16
            || Marshal.SizeOf(typeof(WaveFormat)) != 18) return 2;
        if (args[0] == "--check") {
            Console.WriteLine("PLUS_WASAPI_X64_OK");
            return 0;
        }
        if (args[0] == "--check-failure") return Failed(unchecked((int)0x88890008));
        int pid;
        if (!Int32.TryParse(args[0], out pid) || pid <= 0) return 2;
        try { Capture(pid); return 0; }
        catch (Exception e) { return Failed(Marshal.GetHRForException(e)); }
    }

    private static void Capture(int pid) {
        if (pid <= 0 || IntPtr.Size != 8) throw new ArgumentException();
        Stage("PARENT");
        using (var parent = Process.GetProcessById(pid))
        using (var ready = new AutoResetEvent(false))
        using (var output = Console.OpenStandardOutput()) {
            var helper = new PlusLoopback();
            helper.Activate(pid);
            var client = helper.client;
            var format = new WaveFormat { format=1, channels=2, rate=48000, bytesPerSecond=192000, block=4, bits=16 };
            const uint Loopback = 0x20000, EventCallback = 0x40000, AutoConvert = 0x80000000;
            Stage("INITIALIZE_48000_S16_STEREO");
            client.Initialize(0, Loopback | EventCallback | AutoConvert, 0, 0, ref format, IntPtr.Zero);
            var id = typeof(ICaptureClient).GUID;
            object service;
            Stage("GET_SERVICE");
            client.GetService(ref id, out service);
            var capture = (ICaptureClient)service;
            Stage("EVENT_HANDLE");
            client.SetEventHandle(ready.SafeWaitHandle.DangerousGetHandle());
            var packet = new byte[192000];
            var header = System.Text.Encoding.ASCII.GetBytes("PLUS-S16LE-48000-2\n");
            Stage("START");
            client.Start();
            try {
                Stage("HEADER");
                output.Write(header, 0, header.Length);
                Stage("CAPTURE");
                while (!parent.HasExited) {
                    step = "WAIT";
                    if (!ready.WaitOne(500)) continue;
                    uint frames;
                    step = "PACKET";
                    capture.GetNextPacketSize(out frames);
                    while (frames > 0 && !parent.HasExited) {
                        IntPtr data;
                        uint flags;
                        step = "GET_BUFFER";
                        capture.GetBuffer(out data, out frames, out flags, IntPtr.Zero, IntPtr.Zero);
                        int bytes = checked((int)frames * 4);
                        try {
                            if (bytes <= 0 || bytes > packet.Length) throw new InvalidOperationException();
                            if ((flags & 2) != 0) Array.Clear(packet, 0, bytes);
                            else Marshal.Copy(data, packet, 0, bytes);
                        } finally { capture.ReleaseBuffer(frames); }
                        step = "WRITE";
                        output.Write(packet, 0, bytes);
                        step = "PACKET";
                        capture.GetNextPacketSize(out frames);
                    }
                }
            } finally { client.Stop(); }
        }
    }
}
