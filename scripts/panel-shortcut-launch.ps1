Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
try {
    function Assert-PlainPath([string]$path) {
        if ((Get-Item -LiteralPath $path -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
            throw 'The dashboard path is redirected.'
        }
    }
    function Get-RuntimeFileSha256([string]$path) {
        $stream = [IO.File]::OpenRead($path)
        $algorithm = [Security.Cryptography.SHA256]::Create()
        try {
            return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '')
        } finally {
            $algorithm.Dispose()
            $stream.Dispose()
        }
    }
    $statePath = Join-Path $PSScriptRoot 'current.json'
    Assert-PlainPath $PSScriptRoot
    Assert-PlainPath $statePath
    $state = [IO.File]::ReadAllText($statePath) | ConvertFrom-Json
    if ($state.release -notmatch '^[a-f0-9]{64}$') { throw 'Invalid panel release.' }
    $release = Join-Path $PSScriptRoot $state.release
    Assert-PlainPath $release
    Assert-PlainPath (Join-Path $release 'ui')
    if (-not $state.hashes.PSObject.Properties['panel.mjs']) { throw 'The panel entry point is not verified.' }
    foreach ($entry in $state.hashes.PSObject.Properties) {
        if ($entry.Name -notmatch '^(?:ui/)?[a-zA-Z0-9_.-]+\.(?:mjs|html|css|svg|md|png|ico)$') { throw 'Invalid panel file.' }
        $file = Join-Path $release $entry.Name
        if ((Get-Item -LiteralPath $file -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
            (Get-RuntimeFileSha256 $file) -ne $entry.Value) {
            throw 'The installed panel files differ from their verified package.'
        }
    }
    $launchArgs = @((Join-Path $release 'panel.mjs'),'open')
    if ($state.config) { $launchArgs += @('--config',$state.config) }
    if ($launchArgs -match '[\x00\r\n"]') { throw 'The saved configuration path is invalid.' }
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $state.node
    $start.Arguments = ($launchArgs | ForEach-Object { '"' + ($_ -replace '(\\+)$','$1$1') + '"' }) -join ' '
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardError = $true
    $start.StandardErrorEncoding = [Text.Encoding]::UTF8
    $proc = [Diagnostics.Process]::Start($start)
    $diagnostic = $proc.StandardError.ReadToEnd()
    $proc.WaitForExit()
    if ($proc.ExitCode -ne 0) {
        $reason = $diagnostic -split '\r?\n' | Where-Object { $_ -like 'panel: *' } | Select-Object -First 1
        if ($reason) { throw $reason.Substring(7) }
        throw 'Could not open the local CoC+ Dashboard.'
    }
} catch {
    $shell = New-Object -ComObject WScript.Shell
    [void]$shell.Popup($_.Exception.Message, 10, 'CoC+ Dashboard', 16)
    exit 1
}
