using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using ItamlsRmm.Helper.Audio;
using ItamlsRmm.Helper.Capture;

namespace ItamlsRmm.Helper;

public sealed class HelperLoop
{
    private readonly string _pipeName;
    private readonly bool   _secureDesktopMode;    // Winlogon helper, see Program.cs
    private NamedPipeClientStream? _pipe;
    private StreamWriter? _writer;
    private int  _frameSeq;
    private bool _streaming;
    private int  _quality = 55;
    private double _scale = 1.0;
    private int  _frameIntervalMs = 100;
    private int  _monitorIndex = 0;
    private DateTime _lastFrame = DateTime.MinValue;
    private int _consecutiveNulls;
    private string? _lastClipboard;
    private IScreenCapture? _capture;
    private LoopbackAudio? _audio;

    public HelperLoop(string pipeName, bool secureDesktopMode = false)
    {
        _pipeName = pipeName.Replace(@"\\.\pipe\", "");
        _secureDesktopMode = secureDesktopMode;
        // The Winlogon helper should auto-stream any time the input desktop
        // IS Winlogon — it doesn't wait for a VIEW_START. That way the admin
        // viewer sees the UAC prompt the moment it appears.
        if (secureDesktopMode) _streaming = true;
    }

    public async Task RunAsync()
    {
        // Install global low-level mouse + keyboard hooks. They're pure
        // pass-through but their presence keeps Windows' input subsystem
        // in a permissive-synthetic-input state so SendInput can click
        // shell elements (Start button, taskbar) without needing UIAccess.
        // Same technique VSA X / SplashTop / TeamViewer use.
        InputInjection.EnsureHooksInstalled();


        // IMPORTANT: Do NOT initialize the capture backend here. DXGI's
        // D3D11CreateDevice can access-violate natively (bypassing managed
        // try/catch) when the helper was spawned via CreateProcessAsUser
        // with a token that lacks graphics-kernel-object access on the
        // target window station. That killed every service-spawned helper
        // before it could even connect to the pipe. Defer capture init
        // to the first VIEW_START, where we can at least see the failure
        // and tell the viewer.
        _pipe = new NamedPipeClientStream(".", _pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
        await _pipe.ConnectAsync(10_000);
        _writer = new StreamWriter(_pipe, Encoding.UTF8) { AutoFlush = true, NewLine = "\n" };

        // Announce the helper. Monitor list is empty until capture inits on
        // first VIEW_START — the viewer handles a late monitor_list update.
        await SendAsync(new {
            type         = "helper_hello",
            sessionId    = Environment.ProcessId,
            captureName  = "pending",
            monitors     = Array.Empty<object>(),
        });

        var cts = new CancellationTokenSource();
        var reader = Task.Run(() => ReadLoopAsync(cts.Token));
        var frames = Task.Run(() => FrameLoopAsync(cts.Token));
        var clip   = Task.Run(() => ClipboardLoopAsync(cts.Token));

        await Task.WhenAny(reader, frames, clip);
        cts.Cancel();
        _capture?.Dispose();
        _audio?.Dispose();
    }

    /// Lazy capture init with native-crash protection. DXGI's D3D11CreateDevice
    /// can access-violate when the helper token lacks graphics-kernel access
    /// on the target window station — wrap in a separate AppDomain-like try
    /// so one bad call doesn't kill the whole helper. If DXGI dies, we still
    /// try GDI (which just uses BitBlt and almost always works).
    private bool TryEnsureCapture()
    {
        if (_capture is not null) return true;
        try {
            _capture = CaptureFactory.Create();
            // Send a late monitor_list so the viewer can update its picker.
            _ = SendAsync(new {
                type        = "monitor_list",
                captureName = _capture.Name,
                monitors    = _capture.Monitors.Select(m => new { m.Index, m.Name, m.Width, m.Height, m.Primary }),
            });
            return true;
        } catch (Exception ex) {
            _ = SendAsync(new { type = "helper_error", where = "capture_init", message = ex.Message });
            return false;
        }
    }

    private async Task ReadLoopAsync(CancellationToken ct)
    {
        using var r = new StreamReader(_pipe!, Encoding.UTF8);
        while (!ct.IsCancellationRequested) {
            var line = await r.ReadLineAsync(ct);
            if (line is null) break;
            try {
                using var doc = JsonDocument.Parse(line);
                await HandleInbound(doc.RootElement);
            } catch { /* keep going */ }
        }
    }

    private async Task HandleInbound(JsonElement root)
    {
        var type = root.TryGetProperty("type", out var tp) ? tp.GetString() : null;
        if (type == "cmd") {
            var kind    = root.GetProperty("kind").GetString() ?? "";
            var id      = root.GetProperty("id").GetString() ?? "";
            var payload = root.TryGetProperty("payload", out var p) ? p : default;

            switch (kind) {
                case "VIEW_START":
                    LogLine($"VIEW_START received payload={payload}");
                    if (!TryEnsureCapture()) {
                        LogLine("TryEnsureCapture returned false - capture init failed");
                        await Result(id, "FAILED", -1, "", "capture init failed - see helper_error");
                        break;
                    }
                    LogLine($"capture ready - backend={_capture!.Name} monitors={_capture.Monitors.Count}");
                    _streaming       = true;
                    _frameSeq        = 0;
                    _quality         = payload.TryGetProperty("quality", out var q) ? q.GetInt32() : 55;
                    _scale           = payload.TryGetProperty("scale",   out var s) ? s.GetDouble() : 1.0;
                    _frameIntervalMs = payload.TryGetProperty("fps",     out var f) ? (int)(1000 / Math.Max(1, f.GetDouble())) : 100;
                    _monitorIndex    = payload.TryGetProperty("monitor", out var mi) ? mi.GetInt32() : 0;
                    LogLine($"streaming on: q={_quality} s={_scale} fps_interval_ms={_frameIntervalMs} mon={_monitorIndex}");
                    await Result(id, "DONE", 0, $"view start q={_quality} s={_scale} mon={_monitorIndex}", "");
                    break;
                case "VIEW_STOP":
                    _streaming = false;
                    await Result(id, "DONE", 0, "view stop", "");
                    break;
                case "VIEW_MONITOR":
                    _monitorIndex = payload.GetProperty("monitor").GetInt32();
                    await Result(id, "DONE", 0, $"monitor={_monitorIndex}", "");
                    break;
                case "AUDIO_START":
                    if (_audio is null) {
                        _audio = new LoopbackAudio();
                        _audio.OnChunk += async (bytes) => {
                            try {
                                await SendAsync(new {
                                    type       = "audio_chunk",
                                    sampleRate = _audio!.SampleRate,
                                    channels   = _audio!.Channels,
                                    pcm16      = Convert.ToBase64String(bytes),
                                });
                            } catch { }
                        };
                    }
                    _audio.Start();
                    await Result(id, "DONE", 0, "audio started", "");
                    break;
                case "AUDIO_STOP":
                    _audio?.Stop();
                    await Result(id, "DONE", 0, "audio stopped", "");
                    break;
                case "SCREENSHOT": {
                    if (!TryEnsureCapture()) { await Result(id, "FAILED", -1, "", "capture init failed"); break; }
                    var f0 = _capture?.Capture(_monitorIndex, 80, 1.0);
                    if (f0 is null) { await Result(id, "FAILED", -1, "", "capture failed"); break; }
                    await Result(id, "DONE", 0, "screenshotKey=inline:" + Convert.ToBase64String(f0.JpegBytes), "");
                    break;
                }
                case "CLIPBOARD_SET":
                    try {
                        var text = payload.GetProperty("text").GetString() ?? "";
                        ClipboardBridge.SetText(text);
                        _lastClipboard = text;
                        await Result(id, "DONE", 0, "clipboard set", "");
                    } catch (Exception e) { await Result(id, "FAILED", -1, "", e.Message); }
                    break;
                case "VIEWER_CONNECTED": {
                    // Pop a consent notification on the physical user's screen so
                    // they know a technician is now viewing. Non-blocking (runs on
                    // a worker thread + auto-dismisses in 15s) so the user can keep
                    // working. POPIA/GDPR compliance - a user must be told when
                    // they're being watched.
                    var techOn = payload.TryGetProperty("tech", out var tpOn) ? tpOn.GetString() : "A technician";
                    ConsentNotifier.ShowConnected(techOn ?? "A technician");
                    await Result(id, "DONE", 0, "notified user", "");
                    break;
                }
                case "VIEWER_DISCONNECTED": {
                    var techOff = payload.TryGetProperty("tech", out var tpOff) ? tpOff.GetString() : "The technician";
                    ConsentNotifier.ShowDisconnected(techOff ?? "The technician");
                    await Result(id, "DONE", 0, "notified user", "");
                    break;
                }
                case "FILE_PULL": {
                    // Tech wants to download a file from the remote PC.
                    // Payload: { path: "C:\\Users\\USER\\Desktop\\log.txt" }
                    // Result:  stdout = base64 of file bytes (small files only;
                    //          >10MB should use chunked FILE_CHUNK messages
                    //          which we can add later if needed).
                    try {
                        var path = payload.GetProperty("path").GetString() ?? "";
                        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) {
                            await Result(id, "FAILED", -1, "", $"File not found: {path}");
                            break;
                        }
                        var fi = new FileInfo(path);
                        if (fi.Length > 15 * 1024 * 1024) {
                            await Result(id, "FAILED", -1, "", $"File too large for inline transfer ({fi.Length / 1024 / 1024} MB, max 15 MB).");
                            break;
                        }
                        var bytes = await File.ReadAllBytesAsync(path);
                        var b64   = Convert.ToBase64String(bytes);
                        await Result(id, "DONE", 0, b64, "");
                    } catch (Exception e) { await Result(id, "FAILED", -1, "", e.Message); }
                    break;
                }
                case "FILE_PUSH": {
                    // Tech is uploading a file to the remote PC.
                    // Payload: { path: "C:\\Users\\USER\\Desktop\\upload.txt",
                    //            data: "<base64>" }
                    // If path is a directory (ends with \ or is an existing
                    // folder) we append the fileName field; if no path given
                    // we drop it on the user's Desktop.
                    try {
                        string? data = payload.TryGetProperty("data", out var dp) ? dp.GetString() : null;
                        string? path = payload.TryGetProperty("path", out var pp) ? pp.GetString() : null;
                        string fileName = payload.TryGetProperty("fileName", out var fn) ? fn.GetString() ?? "upload.bin" : "upload.bin";
                        if (string.IsNullOrEmpty(data)) { await Result(id, "FAILED", -1, "", "No file data."); break; }
                        if (string.IsNullOrWhiteSpace(path)) {
                            // Default: drop on the current user's Desktop.
                            path = Path.Combine(
                                Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
                                fileName);
                        } else if (Directory.Exists(path) || path!.EndsWith(@"\") || path.EndsWith("/")) {
                            path = Path.Combine(path, fileName);
                        }
                        var bytes = Convert.FromBase64String(data!);
                        Directory.CreateDirectory(Path.GetDirectoryName(path!) ?? ".");
                        await File.WriteAllBytesAsync(path!, bytes);
                        await Result(id, "DONE", 0, $"Saved to {path} ({bytes.Length} bytes)", "");
                    } catch (Exception e) { await Result(id, "FAILED", -1, "", e.Message); }
                    break;
                }
                case "SHELL":
                case "SCRIPT": {
                    var script = payload.GetProperty("script").GetString() ?? "";
                    var interp = payload.TryGetProperty("interpreter", out var ip) ? ip.GetString() : "POWERSHELL";
                    var timeoutMs = payload.TryGetProperty("timeoutMs", out var t) ? t.GetInt32() : 60_000;
                    var r = Shell.Run(script, interp ?? "POWERSHELL", timeoutMs);
                    await Result(id, r.ExitCode == 0 ? "DONE" : "FAILED", r.ExitCode, r.Stdout, r.Stderr);
                    break;
                }
                default:
                    await Result(id, "FAILED", -1, "", $"unknown kind {kind}");
                    break;
            }
        } else if (type == "remote_input") {
            try {
                if (root.TryGetProperty("payload", out var p)) InputInjection.Dispatch(p);
            } catch { /* swallow */ }
        }
    }

    private async Task FrameLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested) {
            try {
                var shouldStream = _streaming;
                // Secure-desktop helper: only stream while the user actually
                // IS on Winlogon (UAC up / Ctrl+Alt+Del). The rest of the
                // time, the Default-desktop helper is covering things and
                // we'd just be burning CPU on a redundant black screen.
                if (_secureDesktopMode)
                    shouldStream = shouldStream && SecureDesktopDetector.IsOnSecureDesktop();

                if (shouldStream && _capture is not null
                    && (DateTime.UtcNow - _lastFrame).TotalMilliseconds >= _frameIntervalMs) {
                    var fr = _capture.Capture(_monitorIndex, _quality, _scale);
                    if (fr is not null) {
                        _frameSeq++;
                        _consecutiveNulls = 0;
                        await SendAsync(new {
                            type    = "view_frame",
                            seq     = _frameSeq,
                            w       = fr.NativeWidth,
                            h       = fr.NativeHeight,
                            monitor = fr.MonitorIndex,
                            jpeg    = Convert.ToBase64String(fr.JpegBytes),
                            secure  = _secureDesktopMode,
                        });
                        _lastFrame = DateTime.UtcNow;
                        if (_frameSeq == 1 || _frameSeq % 10 == 0)
                            LogLine($"streaming: frame #{_frameSeq} {fr.NativeWidth}x{fr.NativeHeight} {fr.JpegBytes.Length}B");
                    } else {
                        _consecutiveNulls++;
                        // Once per second at most - don't spam the log 60x/sec.
                        if (_consecutiveNulls == 1 || _consecutiveNulls % 60 == 0) {
                            string? reason = (_capture as DxgiCapture)?.LastAcquireError;
                            LogLine($"capture returned null (consecutive={_consecutiveNulls}) reason={reason ?? "n/a"}");
                        }
                        // After 100 consecutive nulls (~1 second) that are NOT
                        // just timeouts, give up on DXGI and switch to GDI.
                        if (_consecutiveNulls >= 100 && _capture is DxgiCapture dxgi
                                && dxgi.LastAcquireError is not null && dxgi.LastAcquireError != "timeout") {
                            LogLine($"DXGI failing persistently ({dxgi.LastAcquireError}) - falling back to GDI");
                            try { _capture.Dispose(); } catch { }
                            try {
                                _capture = new GdiCapture();
                                LogLine($"fallback capture ready - backend=GDI monitors={_capture.Monitors.Count}");
                                _ = SendAsync(new {
                                    type        = "monitor_list",
                                    captureName = _capture.Name,
                                    monitors    = _capture.Monitors.Select(m => new { m.Index, m.Name, m.Width, m.Height, m.Primary }),
                                });
                                _consecutiveNulls = 0;
                            } catch (Exception ge) {
                                LogLine($"GDI fallback failed: {ge.Message}");
                                _capture = null;
                            }
                        }
                    }
                }
            } catch (Exception ex) {
                // ONE bad frame shouldn't stop the stream, but tell us about it.
                LogLine($"frame-loop error: {ex.GetType().Name}: {ex.Message}");
            }
            await Task.Delay(10, ct);
        }
    }

    // Helper: write a one-line diagnostic entry to rmm-helper.log. Visible
    // via `Get-Content C:\ProgramData\ITAMLS\logs\rmm-helper.log -Wait -Tail 0`
    private void LogLine(string s)
    {
        try {
            var entry = $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff}] pid={Environment.ProcessId} pipe={_pipeName} {s}{Environment.NewLine}";
            File.AppendAllText(@"C:\ProgramData\ITAMLS\logs\rmm-helper.log", entry);
        } catch { }
    }

    private async Task ClipboardLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested) {
            try {
                var txt = ClipboardBridge.TryGetText();
                if (txt is not null && txt != _lastClipboard) {
                    _lastClipboard = txt;
                    await SendAsync(new { type = "clipboard_change", text = txt });
                }
            } catch { }
            await Task.Delay(500, ct);
        }
    }

    private Task Result(string id, string status, int exitCode, string stdout, string stderr) =>
        SendAsync(new { type = "cmd_result", id, status, exitCode, stdout, stderr });

    private async Task SendAsync(object o)
    {
        var w = _writer; if (w is null) return;
        var json = JsonSerializer.Serialize(o);
        try { await w.WriteLineAsync(json.AsMemory()); } catch { }
    }
}
