using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace ItamlsRmm.Helper.Capture;

/// <summary>
/// GDI fallback. Slower than DXGI (~10-15 fps on a busy desktop) but works
/// everywhere — RDP sessions, Hyper-V consoles, virtual displays, the lot.
/// Used when DXGI construction fails.
///
/// Monitor enumeration goes through EnumDisplayMonitors directly instead of
/// System.Windows.Forms.Screen so we don't need the WinForms assemblies in
/// the publish (they drag in the WPF native stack whose DllMain breaks
/// helper startup when spawned by a service - see csproj comment).
/// </summary>
public sealed class GdiCapture : IScreenCapture
{
    public string Name => "GDI";
    public IReadOnlyList<MonitorInfo> Monitors { get; }

    public GdiCapture()
    {
        var mons = new List<MonitorInfo>();
        int idx = 0;
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr hMonitor, IntPtr hdc, ref RECT _, IntPtr _) => {
            var mi = new MONITORINFOEX { cbSize = Marshal.SizeOf<MONITORINFOEX>() };
            if (GetMonitorInfo(hMonitor, ref mi)) {
                int w = mi.rcMonitor.right  - mi.rcMonitor.left;
                int h = mi.rcMonitor.bottom - mi.rcMonitor.top;
                bool primary = (mi.dwFlags & 1u) != 0;  // MONITORINFOF_PRIMARY
                mons.Add(new MonitorInfo(idx, mi.szDevice, w, h, mi.rcMonitor.left, mi.rcMonitor.top, primary));
                idx++;
            }
            return true;
        }, IntPtr.Zero);
        Monitors = mons;
    }

    public CaptureFrame? Capture(int monitorIndex, int quality, double scale)
    {
        if (monitorIndex < 0 || monitorIndex >= Monitors.Count) monitorIndex = 0;
        var m = Monitors[monitorIndex];
        int w = Math.Max(1, (int)(m.Width  * scale));
        int h = Math.Max(1, (int)(m.Height * scale));

        using var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb);
        using var g   = Graphics.FromImage(bmp);
        if (scale < 1.0) {
            g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBilinear;
            using var native = new Bitmap(m.Width, m.Height, PixelFormat.Format24bppRgb);
            using (var ng = Graphics.FromImage(native))
                ng.CopyFromScreen(m.X, m.Y, 0, 0, new Size(m.Width, m.Height));
            g.DrawImage(native, 0, 0, w, h);
        } else {
            g.CopyFromScreen(m.X, m.Y, 0, 0, new Size(m.Width, m.Height));
        }

        using var ms = new MemoryStream();
        var codec = ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/jpeg");
        var parms = new EncoderParameters(1);
        parms.Param[0] = new EncoderParameter(Encoder.Quality, (long)quality);
        bmp.Save(ms, codec, parms);
        return new CaptureFrame(ms.ToArray(), m.Width, m.Height, monitorIndex);
    }

    public void Dispose() { }

    // --- Win32 monitor enumeration ----------------------------------------

    private delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdc, ref RECT lprcMonitor, IntPtr data);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int left, top, right, bottom; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MONITORINFOEX {
        public int  cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string szDevice;
    }

    [DllImport("user32.dll")]
    private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc proc, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFOEX lpmi);
}
