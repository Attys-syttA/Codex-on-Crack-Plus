import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { appendPrivateLine, ensurePrivateDir, writeExclusiveSync } from '../src/paths.mjs';
import { verifyPrivateStorageSync } from '../../plugins/codex-on-crack/skills/crack/scripts/lib/private-storage.mjs';

function storage(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crack-private-storage-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  return dir;
}

test('private storage protects existing directories and new inherited files without changing data', t => {
  const base = storage(t);
  const dir = path.join(base, 'state');
  fs.mkdirSync(dir, {mode:0o700});
  const old = path.join(dir, 'journal.jsonl');
  fs.writeFileSync(old, 'existing\n', {mode:0o600});
  ensurePrivateDir(dir, {create:false});
  appendPrivateLine(old, 'new\n');
  verifyPrivateStorageSync(dir);
  verifyPrivateStorageSync(old);
  assert.equal(fs.readFileSync(old, 'utf8'), 'existing\nnew\n');
  const fresh = path.join(dir, 'fresh.json');
  const inherited = path.join(dir, 'inherited.json');
  fs.writeFileSync(inherited, '{}', {mode:0o600});
  if (process.platform === 'win32') {
    // DACL inheritance grants access independently of the creating token's
    // default owner. Keep both of those conditions visible in the test.
    const script = String.raw`
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$sid = [Security.Principal.SecurityIdentifier]
$acl = [IO.File]::GetAccessControl($env:CRACK_FIXTURE_ACL_PATH)
$rules = @($acl.GetAccessRules($true, $true, $sid))
@{
  ownerIsUser = $acl.GetOwner($sid).Value -eq $identity.User.Value
  expectedGrants = @($rules | Where-Object {
    $_.AccessControlType -ne 'Allow' -or -not $_.IsInherited -or
    $_.FileSystemRights -ne 'FullControl' -or
    $_.IdentityReference.Value -notin @($identity.User.Value, 'S-1-5-18')
  }).Count -eq 0 -and @($rules | ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique).Count -eq 2
} | ConvertTo-Json -Compress
`;
    const result = spawnSync(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], {env:{...process.env,CRACK_FIXTURE_ACL_PATH:inherited},windowsHide:true,encoding:'utf8',timeout:20_000});
    assert.equal(result.status, 0, 'read the inherited DACL and owner');
    const { ownerIsUser, expectedGrants } = JSON.parse(result.stdout);
    assert.equal(expectedGrants, true, 'the inherited grants are exclusive to the user and SYSTEM');
    if (!ownerIsUser) assert.throws(() => verifyPrivateStorageSync(inherited), /ACL verification failed/);
    else verifyPrivateStorageSync(inherited);
  } else {
    verifyPrivateStorageSync(inherited);
  }
  writeExclusiveSync(fresh, '{}');
  verifyPrivateStorageSync(fresh);
  assert.throws(() => writeExclusiveSync(fresh, 'replacement'), {code:'EEXIST'});
  assert.equal(fs.readFileSync(fresh, 'utf8'), '{}');
});

test('Windows existing explicit broad file grants are rejected then removed before append', {skip:process.platform !== 'win32'}, t => {
  const dir = storage(t);
  ensurePrivateDir(dir, {create:false});
  const file = path.join(dir, 'old.jsonl');
  fs.writeFileSync(file, 'original\n');
  const script = String.raw`$ErrorActionPreference='Stop'; $p=$env:CRACK_FIXTURE_ACL_PATH; $acl=[IO.File]::GetAccessControl($p); $sid=[Security.Principal.SecurityIdentifier]::new('S-1-1-0'); $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'Read','Allow')); [IO.File]::SetAccessControl($p,$acl)`;
  const result = spawnSync(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')], {env:{...process.env,CRACK_FIXTURE_ACL_PATH:file},windowsHide:true,stdio:'ignore'});
  assert.equal(result.status, 0, 'synthetic fixture broad grant installed');
  assert.throws(() => verifyPrivateStorageSync(file), /ACL verification failed/);
  appendPrivateLine(file, 'new\n');
  verifyPrivateStorageSync(file);
  assert.equal(fs.readFileSync(file,'utf8'), 'original\nnew\n');
});

test('POSIX private storage verification requires a plain storage entry', { skip: process.platform === 'win32' }, (t) => {
  const dir = storage(t);
  const file = path.join(dir, 'private.json');
  fs.writeFileSync(file, '{}', { mode: 0o600 });
  verifyPrivateStorageSync(file);
  const alias = path.join(dir, 'alias.json');
  fs.symlinkSync(file, alias);
  assert.throws(() => verifyPrivateStorageSync(alias), /plain single-link/);
});

test('Windows private storage setup fails closed when ACL tooling is unavailable', {skip:process.platform !== 'win32'}, t => {
  const dir = storage(t);
  const prior = process.env.SystemRoot;
  try {
    process.env.SystemRoot = path.join(dir, 'absent-system');
    assert.throws(() => ensurePrivateDir(dir, {create:false}), /ACL verification failed/);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { process.env.SystemRoot = prior; }
});
