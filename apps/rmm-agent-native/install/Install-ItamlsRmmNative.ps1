#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Deploys the native C# RMM agent - service + helper - alongside the
    existing scheduled tasks. Replaces (not coexists with) the PowerShell
    Invoke-ITAMLSRmm.ps1 scheduled task set up by the old installer.

.DESCRIPTION
    Three steps:
      1. Stop + unregister the old ITAMLS-RMM scheduled task if present.
      2. Lay down itamls-rmm-service.exe + itamls-rmm-helper.exe under
         C:\Program Files\ITAMLS-RMM\.
      3. Create + start a Windows service called "ItamlsRmm" running as
         LocalSystem. The service spawns per-session helpers itself.

    Config (apiBase, agentKey, pcId, etc.) is read from the same file the
    other agents already use: C:\ProgramData\ITAMLS\agent.json. If that
    file doesn't exist, run Install-ITAMLSAgent first.

.PARAMETER Source
    Path to the folder containing the two published exes. If you pulled a
    .zip from the API, point this at the extracted directory.

.EXAMPLE
    irm https://itamls.example/api/v1/tools/install-rmm-native.ps1 | iex
    Install-ItamlsRmmNative -Source C:\Temp\itamls-rmm-native
#>
function Install-ItamlsRmmNative {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory=$true)][string]$Source
    )

    $ErrorActionPreference = 'Stop'
    $installDir = 'C:\Program Files\ITAMLS-RMM'
    New-Item -ItemType Directory -Force -Path $installDir | Out-Null

    # Defender exclusions - without these, Defender silently kills the
    # service-spawned helper exe before any of its code runs. The exe is an
    # unsigned self-contained .NET app launched by a SYSTEM service, which
    # cloud-protection flags as suspicious. Exclude the folder AND the
    # process name so new builds don't need re-exclusion.
    try {
        Add-MpPreference -ExclusionPath    $installDir -ErrorAction SilentlyContinue
        Add-MpPreference -ExclusionProcess 'itamls-rmm-service.exe' -ErrorAction SilentlyContinue
        Add-MpPreference -ExclusionProcess 'itamls-rmm-helper.exe'  -ErrorAction SilentlyContinue
        Write-Host 'Defender exclusions added for ITAMLS-RMM.' -ForegroundColor Green
    } catch {
        Write-Host "Could not add Defender exclusions: $($_.Exception.Message)" -ForegroundColor Yellow
    }

    # Pre-create logs dir with Authenticated Users write access so the
    # user-session helper (unelevated, medium integrity) can drop crash logs
    # without being blocked by the default ProgramData ACL.
    $logsDir = 'C:\ProgramData\ITAMLS\logs'
    New-Item -ItemType Directory -Force -Path $logsDir | Out-Null
    try {
        $acl = Get-Acl $logsDir
        $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
            'Authenticated Users',
            'Modify,Synchronize',
            'ContainerInherit,ObjectInherit',
            'None',
            'Allow')
        $acl.AddAccessRule($rule)
        Set-Acl $logsDir $acl
    } catch {
        Write-Host "Could not set logs ACL: $($_.Exception.Message)" -ForegroundColor Yellow
    }

    # 1. Remove the old PowerShell scheduled-task RMM agent, if any.
    try {
        Get-ScheduledTask -TaskName 'ITAMLS-RMM' -ErrorAction SilentlyContinue |
          Unregister-ScheduledTask -Confirm:$false
        Write-Host 'Removed old ITAMLS-RMM scheduled task.' -ForegroundColor Yellow
    } catch { }

    # 2. Stop + delete the Windows service if we're re-installing.
    $existing = Get-Service -Name 'ItamlsRmm' -ErrorAction SilentlyContinue
    if ($existing) {
        if ($existing.Status -eq 'Running') { Stop-Service 'ItamlsRmm' -Force }
        sc.exe delete 'ItamlsRmm' | Out-Null
        Start-Sleep -Seconds 2
    }

    # 3. Copy binaries.
    #    Service is a single-file exe, copied to installDir root.
    #    Helper is a folder of DLLs (framework-dependent-free self-contained,
    #    but NOT single-file; see helper .csproj for why). Copy the whole
    #    folder into installDir\helper\ so itamls-rmm-helper.exe + its DLLs
    #    live together.
    $svcSrc = Join-Path $Source 'itamls-rmm-service.exe'
    if (-not (Test-Path $svcSrc)) { throw "Missing $svcSrc - rebuild and re-publish before installing." }
    Copy-Item -Force $svcSrc $installDir

    $helperSrcDir = Join-Path $Source 'helper'
    if (-not (Test-Path $helperSrcDir)) { throw "Missing helper folder at $helperSrcDir - rebuild." }
    $helperDstDir = Join-Path $installDir 'helper'
    if (Test-Path $helperDstDir) { Remove-Item -Recurse -Force $helperDstDir }
    Copy-Item -Recurse -Force $helperSrcDir $helperDstDir

    # 4. Register the Windows service.
    $svcPath = Join-Path $installDir 'itamls-rmm-service.exe'
    sc.exe create 'ItamlsRmm' binPath= "`"$svcPath`"" start= auto DisplayName= 'ITAMLS Remote Monitoring' | Out-Null
    sc.exe description 'ItamlsRmm' 'ITAMLS native RMM agent - screen / input / clipboard / commands over WebSocket.' | Out-Null
    # Auto-restart on crash (5s, 10s, 30s backoff).
    sc.exe failure 'ItamlsRmm' reset= 86400 actions= restart/5000/restart/10000/restart/30000 | Out-Null

    Start-Service 'ItamlsRmm'
    Write-Host ''
    Write-Host '[OK] ItamlsRmm installed and running.' -ForegroundColor Green
    Write-Host "   Binaries:   $installDir"
    Write-Host '   Config:     C:\ProgramData\ITAMLS\agent.json'
    Write-Host '   Log:        Event Viewer -> Applications -> ItamlsRmm'
    Write-Host ''
    Write-Host 'Tail the WS behaviour live with:'
    Write-Host '   Get-WinEvent -LogName Application -MaxEvents 50 | Where-Object ProviderName -eq ItamlsRmm'
}
