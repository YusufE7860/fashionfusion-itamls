using ItamlsRmm.Helper;

// Spawned by the service via CreateProcessAsUser so we inherit the user's
// desktop + environment. Args:
//    --pipe \\.\pipe\itamls-rmm-<sessionId>
//
// We open the pipe, then run four loops in parallel:
//   1. ReadLoop   - JSON commands coming in from service
//   2. FrameLoop  - when streaming, GDI-grab the primary monitor + send JPEG
//   3. ClipLoop   - watch the clipboard, forward changes
//   4. KeepAlive  - ping every 30s so the service can detect a dead helper
//
// Any exception is caught, written to C:\ProgramData\ITAMLS\logs\rmm-helper.log
// (because the helper runs under the user's token and has no Event Log perms),
// then we exit so the service can respawn us.

// Log file - unlike the service, the helper runs as the user and can't write
// Application Event Log entries. We write to C:\ProgramData\ITAMLS\logs which
// the installer creates with an Authenticated-Users write ACL, so EVERY
// helper from ANY user session writes to the same known location we can find.
// %TEMP% was unreliable: a service-spawned process's TEMP sometimes resolves
// to SYSTEM's profile which the unelevated user token can't write to.
static void WriteLog(string pipeName, string line) {
    var entry = $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff}] pid={Environment.ProcessId} user={Environment.UserName} pipe={pipeName} {line}{Environment.NewLine}";
    // Primary: ProgramData logs (writable by Authenticated Users thanks to the installer).
    try {
        var dir  = @"C:\ProgramData\ITAMLS\logs";
        Directory.CreateDirectory(dir);
        File.AppendAllText(Path.Combine(dir, "rmm-helper.log"), entry);
        return;
    } catch { /* fall through to fallback */ }
    // Fallback 1: user's TEMP (old location).
    try {
        var path = Path.Combine(Path.GetTempPath(), "itamls-rmm-helper.log");
        File.AppendAllText(path, entry);
        return;
    } catch { /* ignore */ }
    // Fallback 2: SYSTEM TEMP - last resort.
    try {
        File.AppendAllText(@"C:\Windows\Temp\itamls-rmm-helper.log", entry);
    } catch { /* give up */ }
}

Console.WriteLine($"[helper] boot pid={Environment.ProcessId} args=[{string.Join(" ", args)}]");

// Two launch modes:
//   --pipe <name>   : service hands us the pipe name explicitly (legacy path,
//                     for when the service spawns us via CreateProcessAsUser).
//   --auto-session  : we compute pipe name from our own session id. This is
//                     how Task Scheduler launches us - since the service
//                     doesn't have a chance to pass a per-session argument,
//                     we figure out which session we're in and connect to
//                     the matching pipe.
var secureDesktop = args.Contains("--secure-desktop");
string pipeName;
if (args.Contains("--auto-session")) {
    // ProcessIdToSessionId tells us which session Windows put us in.
    var sid = System.Diagnostics.Process.GetCurrentProcess().SessionId;
    pipeName = secureDesktop
        ? $@"\\.\pipe\itamls-rmm-secure-{sid}"
        : $@"\\.\pipe\itamls-rmm-{sid}";
} else {
    pipeName = args.SkipWhile(a => a != "--pipe").Skip(1).FirstOrDefault() ?? "(none)";
}

try {
    Console.WriteLine($"[helper] about to write first log entry");
    WriteLog(pipeName, $"startup args=[{string.Join(" ", args)}] secure={secureDesktop} session={Environment.ProcessId}");
    Console.WriteLine($"[helper] first log entry written");

    if (string.IsNullOrWhiteSpace(pipeName) || pipeName == "(none)") {
        WriteLog(pipeName, "FATAL: no pipe name (missing --pipe or --auto-session)");
        Environment.Exit(2);
        return;
    }

    var loop = new HelperLoop(pipeName, secureDesktop);
    WriteLog(pipeName, "HelperLoop constructed, running");
    await loop.RunAsync();
    WriteLog(pipeName, "HelperLoop returned cleanly");
} catch (Exception ex) {
    WriteLog(pipeName, $"FATAL: {ex.GetType().Name}: {ex.Message}\n{ex.StackTrace}");
    Environment.Exit(3);
}
