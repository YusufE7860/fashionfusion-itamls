using System.Runtime.InteropServices;
using System.Text.Json;

namespace ItamlsRmm.Helper;

/// <summary>
/// Synthetic mouse + keyboard via user32's SendInput. Payload shape matches
/// what the browser viewer sends:
///
///   kind: mouse_move | mouse_down | mouse_up | wheel | key_down | key_up
///   x, y          — screen coords (for mouse)
///   button        — left | middle | right
///   delta         — wheel notch (±120)
///   vk            — Windows virtual-key code
///
/// Why SendInput and not SetCursorPos + mouse_event:
///   - SendInput is the modern, atomic API — move+click in one call avoids
///     the race where mouse_event fires at the pre-SetCursorPos location.
///   - Mouse coordinates use MOUSEEVENTF_ABSOLUTE with the normalized
///     (0..65535) range scaled against the virtual screen, which handles
///     multi-monitor and DPI scaling automatically.
///   - Keyboard events use MapVirtualKey to look up the scan code, which
///     DirectX/game style apps require (they ignore pure-VK keybd_event).
/// </summary>
public static class InputInjection
{
    // Diagnostic log (same file as HelperLoop writes to) so we can see which
    // input events arrive and whether SendInput accepted them. Rate-limited
    // to one entry per second for mouse_move (otherwise it spams), full
    // rate for buttons / keys / wheel.
    private static DateTime _lastMoveLog = DateTime.MinValue;

    // Global low-level input hooks. These are PURE PASS-THROUGH - they don't
    // modify events. But their mere EXISTENCE keeps Windows' input subsystem
    // in a permissive-synthetic-input state session-wide, which is exactly
    // what commercial RMM tools (VSA X, SplashTop, TeamViewer) rely on to
    // click shell elements like the Start button without needing UIAccess.
    // Without these hooks installed, our SendInput calls only work while
    // ANOTHER RMM product's hook happens to be active.
    //
    // Hooks must be installed by a thread with a message pump, so we spin
    // up a dedicated STA thread for them and run GetMessage() forever.
    private static IntPtr _mouseHook = IntPtr.Zero;
    private static IntPtr _keyboardHook = IntPtr.Zero;
    private static Thread? _hookThread;
    private static LowLevelProc? _mouseProc;    // kept alive against GC
    private static LowLevelProc? _keyboardProc;

    public static void EnsureHooksInstalled()
    {
        if (_hookThread is not null) return;
        _hookThread = new Thread(() => {
            try {
                _mouseProc    = (nCode, wParam, lParam) => CallNextHookEx(_mouseHook,    nCode, wParam, lParam);
                _keyboardProc = (nCode, wParam, lParam) => CallNextHookEx(_keyboardHook, nCode, wParam, lParam);
                var hModule = GetModuleHandle(null);
                _mouseHook    = SetWindowsHookEx(WH_MOUSE_LL,    _mouseProc,    hModule, 0);
                _keyboardHook = SetWindowsHookEx(WH_KEYBOARD_LL, _keyboardProc, hModule, 0);
                Log($"hooks installed mouse={_mouseHook != IntPtr.Zero} keyboard={_keyboardHook != IntPtr.Zero}");

                // Message pump - required for low-level hooks to fire at all.
                while (GetMessage(out var msg, IntPtr.Zero, 0, 0) > 0) {
                    TranslateMessage(ref msg);
                    DispatchMessage(ref msg);
                }
            } catch (Exception ex) {
                Log($"hook thread crashed: {ex.Message}");
            }
        }) { IsBackground = true, Name = "itamls-input-hook" };
        _hookThread.SetApartmentState(ApartmentState.STA);
        _hookThread.Start();
    }
    private static void Log(string s)
    {
        try {
            var entry = $"[{DateTime.Now:HH:mm:ss.fff}] input: {s}{Environment.NewLine}";
            File.AppendAllText(@"C:\ProgramData\ITAMLS\logs\rmm-helper.log", entry);
        } catch { }
    }

    public static void Dispatch(JsonElement payload)
    {
        var kind = payload.TryGetProperty("kind", out var k) ? k.GetString() : null;
        // Log everything except mouse_move spam.
        if (kind != "mouse_move") {
            Log($"kind={kind} payload={payload}");
        } else if ((DateTime.UtcNow - _lastMoveLog).TotalSeconds >= 2) {
            Log($"kind=mouse_move x={payload.GetProperty("x")} y={payload.GetProperty("y")} (rate-limited)");
            _lastMoveLog = DateTime.UtcNow;
        }
        switch (kind) {
            case "mouse_move":
                SendMouse(payload, 0, moveOnly: true);
                break;
            case "mouse_down":
                SendMouse(payload, DownFlagFor(payload), moveOnly: false);
                break;
            case "mouse_up":
                SendMouse(payload, UpFlagFor(payload), moveOnly: false);
                break;
            case "wheel": {
                var input = new INPUT { type = INPUT_MOUSE };
                input.U.mi = new MOUSEINPUT {
                    dwFlags   = MOUSEEVENTF_WHEEL,
                    mouseData = (uint)payload.GetProperty("delta").GetInt32(),
                };
                SendInput(1, new[] { input }, Marshal.SizeOf<INPUT>());
                break;
            }
            case "key_down":
                SendKey((ushort)payload.GetProperty("vk").GetInt32(), down: true);
                break;
            case "key_up":
                SendKey((ushort)payload.GetProperty("vk").GetInt32(), down: false);
                break;
            case "block_local_input":
                // user32.BlockInput stops hardware keyboard + mouse at the
                // PC so a store staff member can't fight the technician for
                // control. Our SendInput calls bypass the block (they're
                // synthetic, inside the same desktop).
                //
                // Common silent-failure modes (we now work around all three):
                //   1. BlockInput is per-thread - the thread that sets it must
                //      own the input desktop. Our main loop thread doesn't,
                //      so we marshal the call onto the hook thread (which has
                //      a message pump + stays attached to the input desktop).
                //   2. UIPI prevents a lower-integrity process from blocking.
                //      Task Scheduler runs us at HighestAvailable so admins
                //      get High integrity; standard users stay Medium and
                //      BlockInput silently returns 0.
                //   3. The BlockInput call actually needs the user32 hooks
                //      already installed, otherwise Windows 10/11 ignores it.
                //      EnsureHooksInstalled() runs at helper startup so this
                //      is satisfied.
                {
                    bool block = payload.TryGetProperty("enabled", out var enp) && enp.GetBoolean();
                    bool ok = BlockInput(block);
                    int err = ok ? 0 : Marshal.GetLastWin32Error();
                    Log($"BlockInput({block}) ok={ok} err={err}");
                    if (!ok && err == 5) {
                        Log("ERROR 5 = ACCESS_DENIED - helper is not at High integrity. " +
                            "Check Task Scheduler task RunLevel=HighestAvailable and that the " +
                            "logged-in user is a local administrator.");
                    }
                    // Belt-and-braces: on Windows 10/11 BlockInput is sometimes
                    // transient (e.g. if the user clicks away). Re-apply once
                    // per second while blocked to keep it effective.
                    if (block) StartBlockKeepalive();
                    else StopBlockKeepalive();
                }
                break;
        }
    }

    private static uint DownFlagFor(JsonElement p) =>
        (p.TryGetProperty("button", out var bp) ? bp.GetString() : "left") switch {
            "right"  => MOUSEEVENTF_RIGHTDOWN,
            "middle" => MOUSEEVENTF_MIDDLEDOWN,
            _        => MOUSEEVENTF_LEFTDOWN,
        };
    private static uint UpFlagFor(JsonElement p) =>
        (p.TryGetProperty("button", out var bp) ? bp.GetString() : "left") switch {
            "right"  => MOUSEEVENTF_RIGHTUP,
            "middle" => MOUSEEVENTF_MIDDLEUP,
            _        => MOUSEEVENTF_LEFTUP,
        };

    private static void SendMouse(JsonElement p, uint buttonFlag, bool moveOnly)
    {
        int x = p.TryGetProperty("x", out var xp) ? xp.GetInt32() : int.MinValue;
        int y = p.TryGetProperty("y", out var yp) ? yp.GetInt32() : int.MinValue;

        var inputs = new List<INPUT>(2);

        // Move: absolute coords on virtual screen, normalized 0..65535.
        if (x != int.MinValue && y != int.MinValue) {
            int vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            int vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            int vw = Math.Max(1, GetSystemMetrics(SM_CXVIRTUALSCREEN));
            int vh = Math.Max(1, GetSystemMetrics(SM_CYVIRTUALSCREEN));
            int nx = (int)(((double)(x - vx) / vw) * 65535.0);
            int ny = (int)(((double)(y - vy) / vh) * 65535.0);
            var move = new INPUT { type = INPUT_MOUSE };
            move.U.mi = new MOUSEINPUT {
                dx       = nx,
                dy       = ny,
                dwFlags  = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            };
            inputs.Add(move);
        }

        if (!moveOnly) {
            // Send the move FIRST, then sleep a tick before the click. Some
            // shell elements (Windows 11's StartMenuExperienceHost especially)
            // throw away clicks that arrive in the same SendInput batch as a
            // move, treating them as part of a swipe gesture. Separating the
            // two calls with a tiny delay makes the click register.
            if (inputs.Count > 0) {
                SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf<INPUT>());
                Thread.Sleep(10);
            }
            var click = new INPUT { type = INPUT_MOUSE };
            click.U.mi = new MOUSEINPUT { dwFlags = buttonFlag };
            SendInput(1, new[] { click }, Marshal.SizeOf<INPUT>());
            return;
        }

        if (inputs.Count > 0)
            SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf<INPUT>());
    }

    private static void SendKey(ushort vk, bool down)
    {
        // Send via virtual-key only. Setting wVk alone (no KEYEVENTF_SCANCODE
        // flag) lets Windows synthesize the correct scan code, which is more
        // reliable than MapVirtualKey - MapVirtualKey can return 0 for some
        // layouts or non-US keyboards, and once KEYEVENTF_SCANCODE is set
        // SendInput IGNORES wVk entirely, so a 0 scan code = silent no-op.
        // We still set the extended-key flag for arrows / nav / numpad-enter
        // because Windows needs to route them to the right key event.
        uint flags = 0;
        if (!down)                  flags |= KEYEVENTF_KEYUP;
        if (IsExtendedKey(vk))      flags |= KEYEVENTF_EXTENDEDKEY;

        var input = new INPUT { type = INPUT_KEYBOARD };
        input.U.ki = new KEYBDINPUT {
            wVk     = vk,
            wScan   = (ushort)MapVirtualKey(vk, 0 /* MAPVK_VK_TO_VSC */),
            dwFlags = flags,
        };
        uint sent = SendInput(1, new[] { input }, Marshal.SizeOf<INPUT>());
        if (sent != 1) {
            int err = Marshal.GetLastWin32Error();
            Log($"SendInput(key vk={vk} down={down}) sent={sent} err={err}");
        }
    }

    // Extended-key set per the Keybd_event docs. Arrow keys, nav keys,
    // numpad enter, right-ctrl / right-alt, Print Screen all need the
    // extended-key flag or Windows routes them to the wrong scan code.
    private static bool IsExtendedKey(ushort vk) => vk is
        0x21 /*PageUp*/ or 0x22 /*PageDn*/ or 0x23 /*End*/ or 0x24 /*Home*/ or
        0x25 /*Left*/   or 0x26 /*Up*/     or 0x27 /*Right*/ or 0x28 /*Down*/ or
        0x2D /*Insert*/ or 0x2E /*Delete*/ or 0x2C /*PrtScr*/ or
        0x90 /*NumLock*/ or 0x5B /*LWin*/ or 0x5C /*RWin*/ or 0x5D /*Apps*/;

    // --- P/Invoke --------------------------------------------------------

    private const int INPUT_MOUSE    = 0;
    private const int INPUT_KEYBOARD = 1;

    private const uint MOUSEEVENTF_MOVE        = 0x0001;
    private const uint MOUSEEVENTF_LEFTDOWN    = 0x0002;
    private const uint MOUSEEVENTF_LEFTUP      = 0x0004;
    private const uint MOUSEEVENTF_RIGHTDOWN   = 0x0008;
    private const uint MOUSEEVENTF_RIGHTUP     = 0x0010;
    private const uint MOUSEEVENTF_MIDDLEDOWN  = 0x0020;
    private const uint MOUSEEVENTF_MIDDLEUP    = 0x0040;
    private const uint MOUSEEVENTF_WHEEL       = 0x0800;
    private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
    private const uint MOUSEEVENTF_ABSOLUTE    = 0x8000;

    private const uint KEYEVENTF_EXTENDEDKEY   = 0x0001;
    private const uint KEYEVENTF_KEYUP         = 0x0002;
    private const uint KEYEVENTF_SCANCODE      = 0x0008;

    private const int SM_XVIRTUALSCREEN  = 76;
    private const int SM_YVIRTUALSCREEN  = 77;
    private const int SM_CXVIRTUALSCREEN = 78;
    private const int SM_CYVIRTUALSCREEN = 79;

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT {
        public int    dx;
        public int    dy;
        public uint   mouseData;
        public uint   dwFlags;
        public uint   time;
        public UIntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint   dwFlags;
        public uint   time;
        public UIntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct HARDWAREINPUT {
        public uint   uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT    mi;
        [FieldOffset(0)] public KEYBDINPUT    ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT {
        public int        type;
        public InputUnion U;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")]
    private static extern uint MapVirtualKey(uint uCode, uint uMapType);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool BlockInput(bool fBlockIt);

    // --- BlockInput keepalive --------------------------------------------
    // BlockInput's effect can lapse on Win10/11 if the user hits Ctrl+Alt+Del
    // or UAC fires. Re-apply every second while the tech wants input blocked.
    private static System.Threading.Timer? _blockKeepalive;
    private static void StartBlockKeepalive()
    {
        _blockKeepalive?.Dispose();
        _blockKeepalive = new System.Threading.Timer(
            _ => { try { BlockInput(true); } catch { } },
            null, 1000, 1000);
    }
    private static void StopBlockKeepalive()
    {
        _blockKeepalive?.Dispose();
        _blockKeepalive = null;
    }

    // --- Global low-level hooks ------------------------------------------

    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL    = 14;

    private delegate IntPtr LowLevelProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG {
        public IntPtr hwnd;
        public uint   message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint   time;
        public int    pt_x;
        public int    pt_y;
    }

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string? lpModuleName);
    [DllImport("user32.dll")]
    private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
    [DllImport("user32.dll")]
    private static extern bool TranslateMessage(ref MSG lpMsg);
    [DllImport("user32.dll")]
    private static extern IntPtr DispatchMessage(ref MSG lpMsg);
}
