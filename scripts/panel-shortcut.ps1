[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string]$ShortcutPath,
    [Parameter(Mandatory)][string]$InstallDirectory,
    [string]$PanelConfig
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'This command creates a Windows shortcut.' }

$package = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
if (@($ShortcutPath,$InstallDirectory,$PanelConfig,$node) | Where-Object { $_ -match '[\x00\r\n"]' }) { throw 'Invalid path.' }
$destination = [IO.Path]::GetFullPath($InstallDirectory)
$link = [IO.Path]::GetFullPath($ShortcutPath)
if ([IO.Path]::GetExtension($link) -ne '.lnk') { throw 'The shortcut must have the .lnk extension.' }
if ($destination -eq [IO.Path]::GetPathRoot($destination)) { throw 'Choose a dedicated installation directory.' }
$manifest = Join-Path $package 'MANIFEST.sha256'
& $node (Join-Path $package 'scripts/release.mjs') --check
if ($LASTEXITCODE -ne 0) { throw 'Package verification failed.' }
$release = (Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash.ToLowerInvariant()
$panelPrefix = 'plugins/codex-on-crack-panel/server/'
$iconRelative = 'panel/assets/brand/CoC_Plus_v1.2.ico'
$entries = [ordered]@{}
foreach ($line in Get-Content -LiteralPath $manifest) {
    if ($line -notmatch '^([a-f0-9]{64})  (.+)$') { throw 'Invalid manifest entry.' }
    $digest = $Matches[1]
    $relative = $Matches[2]
    if ($relative.StartsWith($panelPrefix,[StringComparison]::Ordinal)) {
        $leaf = $relative.Substring($panelPrefix.Length)
        if ($leaf -notmatch '^(?:ui/)?[a-zA-Z0-9_.-]+\.(?:mjs|html|css|svg|md|png)$') { throw 'Unsupported panel runtime entry.' }
        $entries[$leaf] = @($relative, $digest)
    } elseif ($relative -eq $iconRelative) {
        $entries['CoC_Plus_v1.2.ico'] = @($relative, $digest)
    }
}
foreach ($file in 'panel.mjs','ui/index.html','CoC_Plus_v1.2.ico') {
    if (-not $entries.Contains($file)) { throw 'Incomplete verified panel package.' }
}
$launchFile = Join-Path $destination 'Open-Dashboard.ps1'
$powerShell = [IO.Path]::GetFullPath((Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'))
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -File "' + $launchFile + '"'
$iconPath = Join-Path $destination 'CoC_Plus_v1.2.ico'
$shortcutManager = New-Object -ComObject WScript.Shell
if (Test-Path -LiteralPath $link) {
    $old = $shortcutManager.CreateShortcut($link)
    if ($old.TargetPath -ne $powerShell -or $old.Arguments -ne $arguments) { throw 'An unrelated shortcut already uses that path.' }
}
if (-not $PSCmdlet.ShouldProcess($link,'Install the verified local CoC+ Dashboard shortcut')) { return }
if (-not (Test-Path -LiteralPath $destination)) { New-Item -ItemType Directory -Path $destination | Out-Null }
if ((Get-Item -LiteralPath $destination -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'The installation directory must not be a junction.' }
$marker = Join-Path $destination 'launcher-owner.txt'
if (Test-Path -LiteralPath $marker) {
    if ((Get-Item -LiteralPath $marker -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
        (Get-Content -LiteralPath $marker -Raw).Trim() -ne 'CoC.Panel.Launcher.v1') { throw 'Unrecognized installation directory.' }
} elseif (Get-ChildItem -LiteralPath $destination -Force | Select-Object -First 1) {
    throw 'Choose an empty installation directory.'
}
$privateStorage = Join-Path $package 'plugins/codex-on-crack/skills/crack/scripts/lib/private-storage.mjs'
& $node --input-type=module -e 'import { pathToFileURL } from ''node:url''; const m = await import(pathToFileURL(process.argv[1])); m.protectPrivateDirectorySync(process.argv[2]);' $privateStorage $destination
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the private installation directory.' }
if (-not (Test-Path -LiteralPath $marker)) { [IO.File]::WriteAllText($marker,'CoC.Panel.Launcher.v1') }

$versionRoot = Join-Path $destination $release
if (-not (Test-Path -LiteralPath $versionRoot)) { New-Item -ItemType Directory -Path $versionRoot | Out-Null }
if ((Get-Item -LiteralPath $versionRoot -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'The release directory must not be a junction.' }
foreach ($leaf in $entries.Keys) {
    $from = Join-Path $package $entries[$leaf][0]
    $to = Join-Path $versionRoot $leaf
    $parent = Split-Path -Parent $to
    if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
    if ((Get-Item -LiteralPath $parent -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'A release directory is redirected.' }
    if (-not (Test-Path -LiteralPath $to)) { [IO.File]::Copy($from,$to,$false) }
    if ((Get-Item -LiteralPath $to -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
        (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash -ne $entries[$leaf][1]) { throw 'The staged runtime differs from its manifest.' }
}
function Set-AtomicFile([string]$file,[byte[]]$bytes) {
    if ([IO.File]::Exists($file) -and (Get-Item -LiteralPath $file -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
        throw 'A target file is redirected.'
    }
    $temporary = $file + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    [IO.File]::WriteAllBytes($temporary,$bytes)
    try {
        if ([IO.File]::Exists($file)) { [IO.File]::Replace($temporary,$file,[NullString]::Value) }
        else { [IO.File]::Move($temporary,$file) }
    } finally { if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) } }
}
$statePath = Join-Path $destination 'current.json'
$hashes = [ordered]@{}
foreach ($key in $entries.Keys) { $hashes[$key] = $entries[$key][1] }
$state = [ordered]@{ release=$release; node=$node; config=$(if ($PanelConfig) { [IO.Path]::GetFullPath($PanelConfig) } else { '' }); hashes=$hashes }
$utf8 = [Text.UTF8Encoding]::new($false)
Set-AtomicFile $launchFile ([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'panel-shortcut-launch.ps1')))
Set-AtomicFile $iconPath ([IO.File]::ReadAllBytes((Join-Path $versionRoot 'CoC_Plus_v1.2.ico')))
Set-AtomicFile $statePath ($utf8.GetBytes(($state | ConvertTo-Json -Depth 4)))
$shortcut = $shortcutManager.CreateShortcut($link)
$shortcut.TargetPath = $powerShell
$shortcut.Arguments = $arguments
$shortcut.WorkingDirectory = $destination
$shortcut.IconLocation = "$iconPath,0"
$shortcut.WindowStyle = 7
$shortcut.Description = 'CoC+ Dashboard'
$shortcut.Save()
