using System.Runtime.InteropServices;
using System.Text;

namespace ItamlsRmm.Helper;

/// <summary>
/// Thread-safe clipboard access using direct Win32 user32 calls instead of
/// System.Windows.Forms.Clipboard. The WinForms version forces the whole
/// WinForms + WPF native graphics stack to load, which breaks helper startup
/// when spawned by a service (see csproj comment). This implementation uses
/// OpenClipboard / GetClipboardData / SetClipboardData directly, which load
/// nothing beyond user32 and kernel32.
///
/// Clipboard APIs still require an STA thread, so we hop onto a dedicated
/// STA thread for each call. The retries on OpenClipboard handle the case
/// where another process (usually Explorer or an Office app) is holding the
/// clipboard momentarily.
/// </summary>
public static class ClipboardBridge
{
    private const uint CF_UNICODETEXT = 13;
    private const uint GMEM_MOVEABLE  = 0x0002;

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool OpenClipboard(IntPtr hWndNewOwner);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseClipboard();
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool EmptyClipboard();
    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr GetClipboardData(uint uFormat);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetClipboardData(uint uFormat, IntPtr hMem);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool IsClipboardFormatAvailable(uint format);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GlobalLock(IntPtr hMem);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalUnlock(IntPtr hMem);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern UIntPtr GlobalSize(IntPtr hMem);

    public static string? TryGetText()
    {
        string? result = null;
        RunSta(() => {
            if (!IsClipboardFormatAvailable(CF_UNICODETEXT)) return;
            if (!TryOpenClipboard()) return;
            try {
                var h = GetClipboardData(CF_UNICODETEXT);
                if (h == IntPtr.Zero) return;
                var ptr = GlobalLock(h);
                if (ptr == IntPtr.Zero) return;
                try {
                    var size = (int)GlobalSize(h).ToUInt32();
                    // UTF-16, null-terminated, so strip the trailing NULs.
                    result = Marshal.PtrToStringUni(ptr);
                } finally { GlobalUnlock(h); }
            } finally { CloseClipboard(); }
        });
        return result;
    }

    public static void SetText(string s)
    {
        s ??= "";
        RunSta(() => {
            if (!TryOpenClipboard()) return;
            try {
                EmptyClipboard();
                var bytes = (s.Length + 1) * 2;  // UTF-16 + terminator
                var h = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)bytes);
                if (h == IntPtr.Zero) return;
                var ptr = GlobalLock(h);
                if (ptr == IntPtr.Zero) return;
                try {
                    Marshal.Copy(Encoding.Unicode.GetBytes(s + "\0"), 0, ptr, bytes);
                } finally { GlobalUnlock(h); }
                SetClipboardData(CF_UNICODETEXT, h);
            } finally { CloseClipboard(); }
        });
    }

    // OpenClipboard can fail with ERROR_ACCESS_DENIED if another process
    // is actively using it (very common during user text selection). Retry.
    private static bool TryOpenClipboard()
    {
        for (int i = 0; i < 8; i++) {
            if (OpenClipboard(IntPtr.Zero)) return true;
            Thread.Sleep(20);
        }
        return false;
    }

    private static void RunSta(Action action)
    {
        Exception? caught = null;
        var t = new Thread(() => { try { action(); } catch (Exception ex) { caught = ex; } });
        t.SetApartmentState(ApartmentState.STA);
        t.IsBackground = true;
        t.Start();
        t.Join();
        if (caught is not null) throw caught;
    }
}
