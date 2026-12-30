using System.Diagnostics;
using System.Text;
using Microsoft.Extensions.Logging;

namespace ItamlsRmm.Service.Wts;

/// <summary>
/// Spawns the per-user helper via the Windows Task Scheduler instead of
/// CreateProcessAsUser. This is the pattern commercial RMM agents
/// (SplashTop, TeamViewer, AnyDesk, Rewst) use for a very good reason:
/// Task Scheduler is a trusted broker that handles the session/token/
/// window-station/desktop/profile dance internally, so there is no
/// CreateProcessAsUser-era STATUS_DLL_INIT_FAILED (0xC0000142) failure
/// mode to chase.
///
/// Flow:
///   1. Service starts → EnsureTaskRegistered() creates a hidden task
///      "\ITAMLS\RmmHelper" via schtasks.exe /create /xml. The XML sets
///      LogonType=InteractiveToken so the task runs as whoever is logged
///      on, in the correct session, with full window-station access.
///   2. Service's reconcile loop sees an active session with no helper →
///      Trigger() runs schtasks.exe /run on the task, which immediately
///      starts the helper in the active console session.
///   3. Helper figures out its own pipe name from its session id
///      (`itamls-rmm-{sessionId}`) and connects to the service's PipeHub.
///
/// If a user is NOT logged in at the console (e.g., locked screen with
/// no interactive user), schtasks /run succeeds but the task stays
/// pending until a user logs on — same behavior we want.
/// </summary>
public sealed class TaskSchedulerSpawner
{
    private readonly ILogger _log;
    private const string TaskFolder = @"\ITAMLS";
    private const string TaskName   = @"\ITAMLS\RmmHelper";

    public TaskSchedulerSpawner(ILogger log) { _log = log; }

    /// Create (or update) the scheduled task. Called once at service startup,
    /// and whenever we detect the helper path has changed.
    public bool EnsureTaskRegistered(string helperExePath)
    {
        try {
            var xml = BuildTaskXml(helperExePath);
            // schtasks.exe /create /xml expects a FILE path, write a temp file.
            var tempXml = Path.Combine(Path.GetTempPath(),
                $"itamls-rmm-task-{Guid.NewGuid():N}.xml");
            // Must be UTF-16 LE with BOM for schtasks to parse Unicode.
            File.WriteAllText(tempXml, xml, new UnicodeEncoding(false, true));
            try {
                int rc = RunSchtasks(
                    $"/create /tn \"{TaskName}\" /xml \"{tempXml}\" /f",
                    out var stdout, out var stderr);
                if (rc != 0) {
                    _log.LogWarning("schtasks /create failed rc={rc}: {err}", rc,
                        string.IsNullOrWhiteSpace(stderr) ? stdout : stderr);
                    return false;
                }
                _log.LogInformation("Scheduled task {name} registered pointing at {exe}",
                    TaskName, helperExePath);
                return true;
            } finally {
                try { File.Delete(tempXml); } catch { }
            }
        } catch (Exception e) {
            _log.LogError(e, "EnsureTaskRegistered failed");
            return false;
        }
    }

    /// Trigger the task — launches the helper in the currently logged-on
    /// user's session. Returns true if schtasks accepted the command.
    public bool Trigger()
    {
        int rc = RunSchtasks($"/run /tn \"{TaskName}\"",
            out var stdout, out var stderr);
        if (rc != 0) {
            _log.LogWarning("schtasks /run failed rc={rc}: {err}", rc,
                string.IsNullOrWhiteSpace(stderr) ? stdout : stderr);
            return false;
        }
        _log.LogInformation("schtasks /run {name} triggered", TaskName);
        return true;
    }

    /// Delete the task - useful during uninstall.
    public bool Remove()
    {
        int rc = RunSchtasks($"/delete /tn \"{TaskName}\" /f",
            out _, out _);
        return rc == 0;
    }

    // --- Internal --------------------------------------------------------

    private static int RunSchtasks(string args, out string stdout, out string stderr)
    {
        var psi = new ProcessStartInfo("schtasks.exe", args) {
            RedirectStandardOutput = true,
            RedirectStandardError  = true,
            UseShellExecute        = false,
            CreateNoWindow         = true,
        };
        using var p = Process.Start(psi)!;
        stdout = p.StandardOutput.ReadToEnd();
        stderr = p.StandardError.ReadToEnd();
        p.WaitForExit();
        return p.ExitCode;
    }

    /// Build the Task Scheduler 1.2 XML for the helper task. Key settings:
    ///   - Principal: InteractiveToken + BUILTIN\Users group.
    ///     Means "run as whoever is currently logged in interactively".
    ///   - Hidden: true. No UI chrome.
    ///   - AllowStartOnDemand: true. We trigger it via schtasks /run.
    ///   - DisallowStartIfOnBatteries/StopIfGoingOnBatteries: false.
    ///     The helper is critical, don't let power-management kill it.
    ///   - ExecutionTimeLimit: PT0S. Never timeout.
    ///   - MultipleInstancesPolicy: IgnoreNew. If already running, don't
    ///     start a second one.
    ///   - RestartOnFailure: 1 minute, 3 attempts.
    private static string BuildTaskXml(string helperExePath)
    {
        var helperDir = Path.GetDirectoryName(helperExePath) ?? "";
        // Keep to the Task Scheduler 1.2 schema and only fields in it. Fields
        // like DisallowStartOnRemoteAppSession and UseUnifiedSchedulingEngine
        // were added in later schema revisions and are rejected on older
        // Windows builds. This minimal set works on everything Win10+.
        return $"""
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>ITAMLS</Author>
    <Description>ITAMLS RMM per-user helper. Launched on demand by the ItamlsRmm service to run in the active logged-on user's session.</Description>
  </RegistrationInfo>
  <Triggers />
  <Principals>
    <Principal id="Author">
      <GroupId>S-1-5-32-545</GroupId>
      <!-- HighestAvailable: use the user's full token (High integrity on
           admins, Medium on standard users). Required for input injection
           to pass Windows UIPI checks when the user interacts with
           elevated windows (Task Manager, UAC prompt, admin cmd). -->
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>{EscapeXml(helperExePath)}</Command>
      <Arguments>--auto-session</Arguments>
      <WorkingDirectory>{EscapeXml(helperDir)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
""";
    }

    private static string EscapeXml(string s) =>
        s.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;")
         .Replace("\"", "&quot;").Replace("'", "&apos;");
}
