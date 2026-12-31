import { Controller, Get, NotFoundException, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Public } from '../common/decorators/permissions.decorator';

/**
 * Serves bootstrap scripts (Kaseya discovery PowerShell) over HTTP so endpoints
 * can grab them with a single Invoke-WebRequest. The script itself contains no
 * secrets — the API key and API URL are passed as parameters at runtime.
 *
 * Resolution order (highest priority first):
 *  1. /repo/tools/...          — live git-mounted volume (updated by `git pull`
 *                                without needing a docker rebuild)
 *  2. /app/tools/...           — baked into the image at build time
 *  3. <cwd>/../../tools/...    — local `pnpm dev` from apps/api
 *  4. <cwd>/tools/...          — local from the repo root
 *
 * This is important: prior to this change, only path 2 was checked, which
 * meant every edit to a .cmd or .ps1 file required a full docker rebuild.
 * Now `git pull` on the host is enough for tool file changes to go live.
 */
@Controller('tools')
export class ToolsController {
  /**
   * Stream a .ps1 to the client with a UTF-8 BOM prepended. PowerShell on
   * Windows reads .ps1 files as Windows-1252 by default UNLESS there's a
   * UTF-8 BOM (EF BB BF) at the start, in which case it correctly decodes
   * the file as UTF-8. Our scripts have em-dashes ("—") and other Unicode
   * characters in strings; without the BOM, the agent PC parses them as
   * garbage and the script fails to compile. With the BOM, every .ps1 we
   * serve works regardless of what Unicode characters it contains.
   */
  private streamPs1WithBom(res: Response, file: string, filename: string) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.write(Buffer.from([0xEF, 0xBB, 0xBF]));
    fs.createReadStream(file).pipe(res);
  }

  private resolveScript() { return this.resolveToolFile('Invoke-ITAMLSDiscovery.ps1'); }

  @Public()
  @Get('discover.ps1')
  serve(@Res() res: Response) {
    this.streamPs1WithBom(res, this.resolveScript(), 'Invoke-ITAMLSDiscovery.ps1');
  }

  private resolveBackupScript() { return this.resolveToolFile('Invoke-ITAMLSBackup.ps1'); }

  @Public()
  @Get('backup.ps1')
  serveBackup(@Res() res: Response) {
    this.streamPs1WithBom(res, this.resolveBackupScript(), 'Invoke-ITAMLSBackup.ps1');
  }

  private resolveMeshScript() { return this.resolveToolFile('Install-ITAMLSMeshAgent.ps1'); }

  @Public()
  @Get('mesh-agent.ps1')
  serveMeshAgent(@Res() res: Response) {
    this.streamPs1WithBom(res, this.resolveMeshScript(), 'Install-ITAMLSMeshAgent.ps1');
  }

  // ---------- Central tool-file resolver ----------
  // /repo/tools/... comes FIRST -- that's the git-mounted volume the
  // updater and manual `git pull` write to. This means script edits go
  // live without rebuilding the API image.
  private resolveToolFile(name: string) {
    const repoDir = process.env.REPO_DIR ?? '/repo';
    const candidates = [
      path.resolve(repoDir, 'tools', name),                            // git-mounted volume (prod)
      path.resolve(process.cwd(), '..', '..', 'tools', name),          // pnpm dev from apps/api
      path.resolve(process.cwd(), 'tools', name),                      // baked into image / repo root
    ];
    for (const c of candidates) if (fs.existsSync(c)) return c;
    throw new NotFoundException(`${name} not found on the API server. Checked: ${candidates.join(' , ')}`);
  }

  /** Bootstrap loader — piped through `iwr ... | iex` on the PC. */
  @Public()
  @Get('install-pc.ps1')
  serveInstallPc(@Res() res: Response) {
    this.streamPs1WithBom(res, this.resolveToolFile('install-pc.ps1'), 'install-pc.ps1');
  }

  /**
   * Native RMM agent zip. Expected at apps/api/public/rmm/ on the host
   * (uploaded by `apps/rmm-agent-native/build.ps1`). Served under the
   * /api/v1/tools/ prefix so Install-ITAMLSAgent.ps1's step 4 can fetch
   * it with the same base URL it uses for everything else.
   */
  @Public()
  @Get('itamls-rmm-native.zip')
  serveRmmZip(@Res() res: Response) {
    const candidates = [
      path.resolve(process.cwd(), 'apps/api/public/rmm/itamls-rmm-native.zip'),
      path.resolve(process.cwd(), '..', '..', 'apps/api/public/rmm/itamls-rmm-native.zip'),
      path.resolve('/app/apps/api/public/rmm/itamls-rmm-native.zip'),
      path.resolve('/repo/apps/api/public/rmm/itamls-rmm-native.zip'),
    ];
    const file = candidates.find((c) => fs.existsSync(c));
    if (!file) throw new NotFoundException(
      'itamls-rmm-native.zip not found. Run apps/rmm-agent-native/build.ps1 and upload to apps/api/public/rmm/.',
    );
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="itamls-rmm-native.zip"');
    fs.createReadStream(file).pipe(res);
  }

  /** Redirect helper for the one-liner retry hint: iex (irm $Api/tools/install-rmm-native.ps1) */
  @Public()
  @Get('install-rmm-native.ps1')
  serveRmmOneLiner(@Res() res: Response) {
    const script = `# NOTE: no #Requires -RunAsAdministrator here - that directive only works
# when PowerShell executes a .ps1 file directly; via iex | this script is
# a string of expressions and #Requires turns into a syntax error. We do
# the admin check at runtime below instead.

# Runtime elevation check - iex-safe.
$admin = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $admin.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Please re-run this from an ELEVATED PowerShell window (Run as Administrator).'
}

# Process-scope bypass so we can dot-source the installer we just extracted.
try { Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force -ErrorAction Stop } catch { }

$zip = "$env:TEMP\\itamls-rmm-native.zip"
$dir = "$env:TEMP\\itamls-rmm-native"
$api = $env:ITAMLS_API_BASE
if (-not $api) {
  if (Test-Path 'C:\\ProgramData\\ITAMLS\\agent.json') {
    $cfg = Get-Content 'C:\\ProgramData\\ITAMLS\\agent.json' | ConvertFrom-Json
    $api = $cfg.apiBase
  }
}
if (-not $api) { throw 'Cannot determine API base - set ITAMLS_API_BASE env var or enrol the PC first.' }

Invoke-WebRequest "$api/tools/itamls-rmm-native.zip" -OutFile $zip -UseBasicParsing
if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }
Expand-Archive $zip -DestinationPath $dir -Force

# Strip Mark-of-the-Web from everything we just extracted. Without this
# the installer hits "running scripts is disabled on this system" even
# with ExecutionPolicy=Bypass because MOTW overrides it.
Get-ChildItem -Path $dir -Recurse -Include *.ps1,*.psm1,*.dll,*.exe -ErrorAction SilentlyContinue |
    ForEach-Object { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue }

. "$dir\\Install-ItamlsRmmNative.ps1"
Install-ItamlsRmmNative -Source $dir
`;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="install-rmm-native.ps1"');
    res.send("\uFEFF" + script);
  }

  /** The real installer (defines Install-ITAMLSAgent function). */
  @Public()
  @Get('install-itamlsagent.ps1')
  serveAgentInstaller(@Res() res: Response) {
    this.streamPs1WithBom(res, this.resolveToolFile('Install-ITAMLSAgent.ps1'), 'Install-ITAMLSAgent.ps1');
  }

  /** Software inventory collector — installed by the installer, run daily. */
  @Public()
  @Get('invoke-itamlsinventory.ps1')
  serveInventoryScript(@Res() res: Response) {
    this.streamPs1WithBom(res, this.resolveToolFile('Invoke-ITAMLSInventory.ps1'), 'Invoke-ITAMLSInventory.ps1');
  }

  /** Long-running RMM agent (WebSocket client). Downloaded by the installer
   *  and registered as a boot-start scheduled task. */
  @Public()
  @Get('invoke-itamlsrmm.ps1')
  serveRmmAgent(@Res() res: Response) {
    this.streamPs1WithBom(res, this.resolveToolFile('Invoke-ITAMLSRmm.ps1'), 'Invoke-ITAMLSRmm.ps1');
  }

  /** Native C# RMM agent — pre-built self-contained Windows service + helper.
   *  Admin builds the zip locally with apps/rmm-agent-native/build.ps1 and
   *  drops it at apps/api/public/rmm/itamls-rmm-native.zip. Technicians then
   *  download via the one-liner installer below. */
  @Public()
  @Get('itamls-rmm-native.zip')
  serveRmmNativeZip(@Res() res: Response) {
    const p = process.env.RMM_NATIVE_ZIP_PATH
      ?? path.join(process.cwd(), 'public', 'rmm', 'itamls-rmm-native.zip');
    if (!fs.existsSync(p)) {
      res.status(404).type('text/plain').send(
        `Native RMM agent bundle not found at ${p}.\n\n` +
        `Build and upload it:\n` +
        `  cd apps/rmm-agent-native && pwsh ./build.ps1\n` +
        `  scp itamls-rmm-native.zip server:/opt/itamls/apps/api/public/rmm/\n`,
      );
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="itamls-rmm-native.zip"');
    fs.createReadStream(p).pipe(res);
  }

  /** One-liner installer for the native RMM agent. Downloads the zip,
   *  extracts to C:\ProgramData\ITAMLS\rmm-native, runs the embedded
   *  installer. Technician flow:
   *
   *      iex (irm https://it.example/api/v1/tools/install-rmm-native.ps1)
   *
   *  Prereq: Install-ITAMLSAgent has already enrolled the PC so
   *  agent.json exists. */
  @Public()
  @Get('install-rmm-native.ps1')
  serveRmmNativeInstaller(@Res() res: Response) {
    const apiBase = (process.env.PUBLIC_API_URL ?? 'https://it.ffgsa.co.za:41235/api/v1').replace(/\/$/, '');
    const script = `#Requires -RunAsAdministrator
# ITAMLS Native RMM Agent — one-line installer
# Usage: iex (irm ${apiBase}/tools/install-rmm-native.ps1)

$ErrorActionPreference = 'Stop'
$api     = '${apiBase}'
$workDir = 'C:\\ProgramData\\ITAMLS\\rmm-native'
$zipPath = "$workDir\\itamls-rmm-native.zip"
$distDir = "$workDir\\dist"

if (-not (Test-Path 'C:\\ProgramData\\ITAMLS\\agent.json')) {
    throw 'Run Install-ITAMLSAgent first — this installer needs the enrolled agent.json.'
}

Write-Host '==> Downloading native RMM agent bundle'
New-Item -ItemType Directory -Force -Path $workDir | Out-Null
Invoke-WebRequest -Uri "$api/tools/itamls-rmm-native.zip" -OutFile $zipPath -UseBasicParsing

Write-Host '==> Extracting'
if (Test-Path $distDir) { Remove-Item -Recurse -Force $distDir }
Expand-Archive -Path $zipPath -DestinationPath $distDir -Force

Write-Host '==> Running installer'
. "$distDir\\Install-ItamlsRmmNative.ps1"
Install-ItamlsRmmNative -Source $distDir

Write-Host ''
Write-Host '✅ Done. Open ITAMLS → RMM; this PC should be online within ~60s.'
`;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="install-rmm-native.ps1"');
    res.send("\uFEFF" + script);
  }

  /** Alias so the daily-backup task's downloader hits the same casing. */
  @Public()
  @Get('invoke-itamlsbackup.ps1')
  serveBackupAlias(@Res() res: Response) {
    this.streamPs1WithBom(res, this.resolveToolFile('Invoke-ITAMLSBackup.ps1'), 'Invoke-ITAMLSBackup.ps1');
  }

  /**
   * Double-click .cmd wrapper. When called with ?token=XXX (and optionally
   * ?api=https://...) we bake those values into the file so the operator
   * just double-clicks and it runs — no manual entry. Without any query
   * params, we serve the plain template and the .cmd prompts.
   *
   * Placeholders in the source file: __EMBEDDED_API__, __EMBEDDED_TOKEN__.
   */
  @Public()
  @Get('install-itamlsagent.cmd')
  serveCmdWrapper(
    @Res() res: Response,
    @Query('token') token?: string,
    @Query('api')   api?: string,
  ) {
    const file = this.resolveToolFile('Install-ITAMLSAgent.cmd');
    let body = fs.readFileSync(file, 'utf-8');

    // Only substitute values that (a) were provided and (b) look sane.
    // IMPORTANT: anchor the replacement to the `set "VAR=__PLACEHOLDER__"`
    // line only. A naive /__EMBEDDED_TOKEN__/g replace rewrites EVERY
    // occurrence — including sentinel comparisons later in the file — and
    // breaks the "did the operator get a stamped file?" check. (That's why
    // the installer used to still prompt even with the token baked in.)
    if (token && /^[A-Z0-9]{6,32}$/i.test(token)) {
      body = body.replace(
        /set "TOKEN=__EMBEDDED_TOKEN__"/,
        `set "TOKEN=${token.toUpperCase()}"`,
      );
    }
    if (api && /^https?:\/\/[\w.\-]+(:\d+)?(\/[\w.\-/]*)?$/i.test(api)) {
      body = body.replace(
        /set "API=__EMBEDDED_API__"/,
        `set "API=${api.replace(/\/$/, '')}"`,
      );
    }

    // Include the token in the filename when embedded, so it's obvious
    // which .cmd goes to which store when the admin has several open.
    const suffix = token && /^[A-Z0-9]{6,32}$/i.test(token) ? `-${token.toUpperCase()}` : '';
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="Install-ITAMLSAgent${suffix}.cmd"`);
    res.send(body);
  }
}
