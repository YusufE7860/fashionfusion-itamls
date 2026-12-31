using System.Runtime.InteropServices;

namespace ItamlsRmm.Helper;

/// <summary>
/// Pops a Windows notification on the physical user's screen when a remote
/// tech attaches / detaches. Runs on a worker thread so it never blocks the
/// helper's main loop, and uses MessageBoxTimeout so the dialog auto-closes
/// after 15 seconds without requiring the user to click OK.
///
/// POPIA / GDPR compliance: a user must know when their screen is being
/// watched. This is the "someone connected" toast that VSA / SplashTop /
/// TeamViewer all show by default.
/// </summary>
public static class ConsentNotifier
{
    public static void ShowConnected(string tech) =>
        Pop($"{tech} is now viewing this PC remotely via ITAMLS.\n\n" +
            $"You can keep working. If you did NOT expect this, " +
            $"press Ctrl+Alt+Delete and lock your screen.",
            "ITAMLS Remote Session Started",
            MB_ICONINFORMATION);

    public static void ShowDisconnected(string tech) =>
        Pop($"{tech} has ended the remote session.",
            "ITAMLS Remote Session Ended",
            MB_ICONINFORMATION);

    private static void Pop(string text, string title, uint icon)
    {
        // Fire-and-forget on a background thread so MessageBoxTimeout's
        // blocking behaviour doesn't stall the helper.
        new Thread(() => {
            try {
                MessageBoxTimeout(IntPtr.Zero, text, title,
                    MB_OK | MB_SETFOREGROUND | MB_TOPMOST | MB_SYSTEMMODAL | icon,
                    0, 15_000);  // 15 seconds then auto-close
            } catch { /* swallow - notification is best-effort */ }
        }) { IsBackground = true, Name = "itamls-consent-toast" }.Start();
    }

    private const uint MB_OK              = 0x00000000;
    private const uint MB_ICONINFORMATION = 0x00000040;
    private const uint MB_SETFOREGROUND   = 0x00010000;
    private const uint MB_TOPMOST         = 0x00040000;
    private const uint MB_SYSTEMMODAL     = 0x00001000;

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern int MessageBoxTimeout(
        IntPtr hwnd, string text, string title, uint type,
        ushort wLanguageId, uint dwMilliseconds);
}
