using System.Collections.Concurrent;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Extensions.Logging;
using static ItamlsRmm.Service.Wts.WtsApi;

namespace ItamlsRmm.Service.Wts;

/// <summary>
/// Watches logon sessions and keeps exactly one helper process running in
/// each active one. Spawns via WTSQueryUserToken + CreateProcessAsUser so
/// the helper inherits the user's desktop handle, environment and
/// integrity level — this is what lets it capture the screen and inject
/// mouse/keyboard events into what the user sees.
///
/// Secure Desktop (UAC) is not covered here. When Winlogon switches to the
/// secure desktop the helper's input calls bounce, and screen capture goes
/// black for the prompt duration. Capturing that too requires a signed
/// credential provider or a mini-port driver — tracked as a Phase 2 item.
/// </summary>
public sealed class SessionManager
{
    private readonly ILogger _log;
    // Helpers that we've TRIGGERED via task scheduler. We find out they're
    // alive by observing the actual process (ProcessName=itamls-rmm-helper).
    private readonly ConcurrentDictionary<uint, Process> _helpers = new();
    private readonly ConcurrentDictionary<uint, SecureDesktopHelper> _secure = new();
    private CancellationTokenSource? _cts;
    private TaskSchedulerSpawner? _spawner;
    private DateTime _lastTaskRegister = DateTime.MinValue;

    public SessionManager(ILogger log) { _log = log; }

    public void Start(CancellationToken stop)
    {
        _log.LogInformation("SessionManager starting (task-scheduler broker mode)");
        _cts = CancellationTokenSource.CreateLinkedTokenSource(stop);

        // Register the helper task at startup. Re-register periodically
        // in case the exe path moves (upgrade scenarios).
        _spawner = new TaskSchedulerSpawner(_log);
        var serviceDir = Path.GetDirectoryName(Process.GetCurrentProcess().MainModule!.FileName)!;
        var helperExe  = Path.Combine(serviceDir, "helper", "itamls-rmm-helper.exe");
        if (File.Exists(helperExe)) {
            _spawner.EnsureTaskRegistered(helperExe);
            _lastTaskRegister = DateTime.UtcNow;
        } else {
            _log.LogError("Helper exe missing at {path} - task NOT registered", helperExe);
        }

        _ = Task.Run(() => LoopAsync(_cts.Token));
    }

    public void StopAll()
    {
        _cts?.Cancel();
        foreach (var kv in _helpers) {
            try { if (!kv.Value.HasExited) kv.Value.Kill(entireProcessTree: true); } catch { }
        }
        _helpers.Clear();
        foreach (var kv in _secure) { try { kv.Value.Dispose(); } catch { } }
        _secure.Clear();
    }

    /// <summary>Returns the list of session ids with a healthy helper.</summary>
    public IEnumerable<uint> ActiveSessions() => _helpers.Where(kv => !kv.Value.HasExited).Select(kv => kv.Key);

    private async Task LoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested) {
            try { Reconcile(); }
            catch (Exception e) { _log.LogWarning(e, "session reconcile failed"); }
            try { await Task.Delay(TimeSpan.FromSeconds(5), ct); } catch { }
        }
    }

    private DateTime _lastHeartbeat = DateTime.MinValue;
    private void Reconcile()
    {
        var active = EnumActiveSessions().ToHashSet();
        // Heartbeat every 60s so we know the loop is alive + see session count.
        if ((DateTime.UtcNow - _lastHeartbeat).TotalSeconds > 60) {
            _log.LogInformation("Reconcile: active sessions = [{sessions}], helpers = [{helpers}]",
                string.Join(",", active), string.Join(",", _helpers.Keys));
            _lastHeartbeat = DateTime.UtcNow;
        }

        // Only reap helpers whose PROCESS has actually exited. We used to also
        // reap when !active.Contains(sid), but WTSEnumerateSessions flaps:
        // a logged-in user's session can be absent from the enum for one
        // reconcile cycle and back the next. Killing on every dip cycles the
        // helper every 5s and prevents the pipe from ever stabilizing. The
        // helper itself exits cleanly when its user logs off (WTS notifies
        // via Winlogon close + pipe EOF), so HasExited is the right signal.
        foreach (var kv in _helpers.ToArray()) {
            if (!kv.Value.HasExited) continue;

            // Resolve the real exit code via P/Invoke on the pid - the .NET
            // Process object we have was opened with Process.GetProcessById
            // which returns a handle that may lack PROCESS_QUERY_INFORMATION
            // when SYSTEM queries a user-session process, making .ExitCode
            // throw. OpenProcess with PROCESS_QUERY_LIMITED_INFORMATION +
            // GetExitCodeProcess ALWAYS works for a terminated process.
            int exitCode = ReadExitCodeViaPInvoke(kv.Value.Id);
            string exitReason = exitCode switch {
                0            => "clean exit",
                2            => "missing --pipe arg",
                3            => "unhandled exception (see helper log)",
                -1           => "could not open process to read code",
                -2           => "GetExitCodeProcess failed",
                -532462766   => "unhandled managed exception (0xE0434352)",
                -1073741819  => "access violation (0xC0000005)",
                -1073741511  => "entry point not found (0xC0000139)",
                -1073741502  => "DLL init failed (0xC0000142)",
                -1073740771  => "fatal single-file extract error (0xC0000409)",
                _            => $"exit code 0x{exitCode:X8} ({exitCode})",
            };
            _helpers.TryRemove(kv.Key, out _);
            if (_secure.TryRemove(kv.Key, out var sd)) { try { sd.Dispose(); } catch { } }
            _log.LogWarning("Helper for session {sid} exited: {reason}", kv.Key, exitReason);
        }

        // Re-adopt existing helper processes we don't know about. Can happen
        // after a service restart - helpers that are still running from
        // before the restart are discoverable by process name.
        AdoptExistingHelpers(active);

        // For each active session that doesn't have a helper, ask Task
        // Scheduler to run one. The task runs as whoever is interactively
        // logged in, in their own session, with a correctly initialized
        // window station / desktop / profile - no CreateProcessAsUser or
        // CreateProcessWithTokenW token dance needed.
        foreach (var sid in active) {
            if (_helpers.ContainsKey(sid)) continue;
            if (_spawner is null) continue;
            if (_spawner.Trigger()) {
                // We don't yet have a Process handle - give the helper a few
                // seconds to actually start, then find it by name+session on
                // the next reconcile tick (handled by AdoptExistingHelpers).
                _log.LogInformation("Requested Task Scheduler to launch helper for session {sid}", sid);
            }
        }
    }

    /// Find helper processes already running on this box that we don't have
    /// handles for, and adopt them into _helpers so Reconcile knows a given
    /// session is covered. This is how we "discover" helpers Task Scheduler
    /// spun up on our behalf.
    private void AdoptExistingHelpers(HashSet<uint> activeSessions)
    {
        try {
            var running = Process.GetProcessesByName("itamls-rmm-helper");
            foreach (var p in running) {
                try {
                    if (p.HasExited) { try { p.Dispose(); } catch { } continue; }
                    uint sid = (uint)p.SessionId;
                    if (sid == 0) { try { p.Dispose(); } catch { } continue; }  // ignore session 0
                    if (!activeSessions.Contains(sid)) { try { p.Dispose(); } catch { } continue; }
                    if (_helpers.ContainsKey(sid)) { try { p.Dispose(); } catch { } continue; }
                    _helpers[sid] = p;
                    _log.LogInformation("Adopted existing helper pid={pid} in session {sid}", p.Id, sid);
                } catch { try { p.Dispose(); } catch { } }
            }
        } catch (Exception e) {
            _log.LogDebug(e, "AdoptExistingHelpers failed");
        }
    }

    private static IEnumerable<uint> EnumActiveSessions()
    {
        IntPtr info = IntPtr.Zero; int count = 0;
        if (WTSEnumerateSessions((IntPtr)WTS_CURRENT_SERVER_HANDLE, 0, 1, ref info, ref count) == 0) yield break;
        try {
            int size = Marshal.SizeOf<WTS_SESSION_INFO>();
            for (int i = 0; i < count; i++) {
                var cur = Marshal.PtrToStructure<WTS_SESSION_INFO>(IntPtr.Add(info, i * size));
                // Active = someone is logged in and at the console. Disconnected
                // sessions (RDP user hit X) also have a user — spawning in those
                // means scripts still run; input/screen capture degrade gracefully.
                if (cur.State == WTS_CONNECTSTATE_CLASS.Active ||
                    cur.State == WTS_CONNECTSTATE_CLASS.Disconnected) {
                    if (cur.SessionId != 0) yield return cur.SessionId;   // skip session 0 (SYSTEM)
                }
            }
        } finally { WTSFreeMemory(info); }
    }

    // --- Exit-code reading via raw P/Invoke -------------------------------

    private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint desiredAccess, bool inheritHandle, int processId);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool ProcessIdToSessionId(uint dwProcessId, out uint pSessionId);

    private static int ReadExitCodeViaPInvoke(int pid)
    {
        var h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == IntPtr.Zero) return -1;
        try {
            if (!GetExitCodeProcess(h, out uint code)) return -2;
            return unchecked((int)code);
        } finally { CloseHandle(h); }
    }
}
