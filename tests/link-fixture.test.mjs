import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isUnavailableWindowsSymlink } from './link-fixture.mjs';

test('only Windows EPERM from the native creation probe describes a missing link prerequisite', () => {
  assert.equal(isUnavailableWindowsSymlink({ code: 'EPERM' }, 'win32'), true);
  for (const code of ['EACCES', 'EEXIST', 'ENOENT', 'EINVAL']) {
    assert.equal(isUnavailableWindowsSymlink({ code }, 'win32'), false);
  }
  assert.equal(isUnavailableWindowsSymlink({ code: 'EPERM' }, 'linux'), false);
  assert.equal(isUnavailableWindowsSymlink({ code: 'EPERM' }, 'darwin'), false);
});

test('Windows junctions are reported as symbolic links and resolve to the original directory', {
  skip: process.platform !== 'win32' && 'NTFS junction control',
}, (t) => {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'coc-junction-control-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync.native(root)), parent);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const target = path.join(root, 'example');
  const link = path.join(root, 'junction');
  fs.mkdirSync(target);
  fs.symlinkSync(target, link, 'junction');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.realpathSync.native(link), fs.realpathSync.native(target));
});
