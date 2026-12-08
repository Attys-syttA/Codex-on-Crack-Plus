// Private capture/state storage. Windows mode bits do not express NTFS access.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const hardened = new Map();
const PRIVATE_CREATE_FLAGS = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0);
const ACL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
# Use the inbox modules directly to avoid slow command discovery on hosted Windows.
Import-Module -Name "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1"
Import-Module -Name "$PSHOME\Modules\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1"
$batch = ConvertFrom-Json -InputObject $env:CRACK_PRIVATE_STORAGE_PATHS
$paths = $batch.paths
if ($null -eq $paths -or $paths.Count -eq 0) { throw 'Private storage paths required' }
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
foreach ($target in $paths) {
  if ($target -isnot [string] -or [string]::IsNullOrWhiteSpace($target)) { throw 'Invalid private storage path' }
  $item = Get-Item -LiteralPath $target -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point refused' }
  if ($env:CRACK_PRIVATE_STORAGE_CHECK -ne '1') {
    $acl = if ($item.PSIsContainer) { [Security.AccessControl.DirectorySecurity]::new() } else { [Security.AccessControl.FileSecurity]::new() }
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($identity in @($sid, $system)) {
      $rule = if ($item.PSIsContainer) { [Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow') } else { [Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'Allow') }
      $acl.AddAccessRule($rule)
    }
    if ($item.PSIsContainer) { [IO.Directory]::SetAccessControl($target, $acl) } else { [IO.File]::SetAccessControl($target, $acl) }
  }
  $actual = if ($item.PSIsContainer) { [IO.Directory]::GetAccessControl($target) } else { [IO.File]::GetAccessControl($target) }
  $rules = $actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
  $allowed = @($sid.Value, $system.Value)
  if ($actual.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) { throw 'Unexpected owner' }
  if (@($rules).Count -lt 1) { throw 'No access rules' }
  foreach ($rule in $rules) {
    if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $allowed) { throw 'Unexpected access grant' }
  }
  if (-not @($rules | Where-Object { $_.IdentityReference.Value -eq $sid.Value -and $_.AccessControlType -eq 'Allow' }).Count) { throw 'Owner access missing' }
}
`;

function windowsAcl(files, check) {
  const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ACL_SCRIPT, 'utf16le').toString('base64')], {
    env: { ...process.env, CRACK_PRIVATE_STORAGE_PATHS: JSON.stringify({ paths: files }), CRACK_PRIVATE_STORAGE_CHECK: check ? '1' : '0' },
    windowsHide: true, stdio: 'ignore', timeout: 20_000,
  });
  if (result.error || result.status !== 0) throw new Error('Windows private storage ACL verification failed.');
}

// Call only on application-owned state/capture directories, before writing data.
// Existing directories deliberately lose inherited/shared access: they contain
// private prompts and cancellation tokens, never shared workspace content.
export function protectPrivateDirectorySync(dir) {
  if (process.platform !== 'win32') return;
  const stat = fs.lstatSync(dir, { bigint: true });
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Private storage must be a plain directory.');
  const identity = `${stat.dev}:${stat.ino}`;
  if (hardened.get(dir) === identity) return;
  windowsAcl([dir], false);
  hardened.set(dir, identity);
}

// Older state files may have explicit grants which do not disappear when the
// directory inheritance is narrowed. Harden those files before appending.
export function protectPrivateFileSync(file) {
  if (process.platform !== 'win32') return;
  const stat = fs.lstatSync(file, { bigint: true });
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1n) throw new Error('Private storage must be a plain single-link file.');
  const identity = `${stat.dev}:${stat.ino}`;
  if (hardened.get(file) === identity) return;
  windowsAcl([file], false);
  hardened.set(file, identity);
}

function matchesOpenFile(file, opened) {
  const entry = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  return entry?.isFile() && entry.nlink === 1n && entry.dev === opened.dev && entry.ino === opened.ino;
}

// Release an unused exclusive output. Preserve anything written or replaced
// since creation, including an entry now owned by a different caller.
export function discardEmptyPrivateFileSync(file, fd) {
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (opened.size === 0n && matchesOpenFile(file, opened)) fs.unlinkSync(file);
  } finally {
    fs.closeSync(fd);
  }
}

// An inherited Windows DACL can protect access without setting the file's
// owner. Apply the full private-storage contract before any bytes are written.
export function openPrivateExclusiveFilesSync(files) {
  const outputs = [];
  try {
    for (const file of files) outputs.push({ file, fd: fs.openSync(file, PRIVATE_CREATE_FLAGS, 0o600) });
    if (process.platform === 'win32') {
      for (const output of outputs) {
        output.stat = fs.fstatSync(output.fd, { bigint: true });
        if (!output.stat.isFile() || output.stat.nlink !== 1n || !matchesOpenFile(output.file, output.stat)) {
          throw new Error('Private storage must be a plain single-link file.');
        }
      }
      // One PowerShell process checks every file before any output is used.
      windowsAcl(files, false);
      for (const { file, stat } of outputs) {
        if (!matchesOpenFile(file, stat)) throw new Error('Private storage changed while applying its ACL.');
      }
      for (const { file, stat } of outputs) hardened.set(file, `${stat.dev}:${stat.ino}`);
    }
    return outputs.map(({ fd }) => fd);
  } catch (error) {
    for (const { file, fd } of outputs) {
      try { discardEmptyPrivateFileSync(file, fd); } catch { /* report the original failure */ }
    }
    throw error;
  }
}

export function writePrivateExclusiveSync(file, data) {
  writePrivateExclusiveFilesSync([[file, data]]);
}

export function writePrivateExclusiveFilesSync(entries) {
  if (entries.length === 0) return;
  const descriptors = openPrivateExclusiveFilesSync(entries.map(([file]) => file));
  try {
    for (const [index, fd] of descriptors.entries()) fs.writeFileSync(fd, entries[index][1]);
  } finally {
    for (const fd of descriptors) fs.closeSync(fd);
  }
}

// Tests and diagnostic checks verify actual Windows grants, never POSIX bits.
export function verifyPrivateStorageSync(file) {
  if (process.platform === 'win32') windowsAcl([file], true);
  else {
    const stat = fs.lstatSync(file);
    const directory = stat.isDirectory();
    if (!directory && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Private storage must be a plain single-link file or directory.');
    if ((stat.mode & 0o777) !== (directory ? 0o700 : 0o600)) throw new Error('Storage is not private.');
  }
}
