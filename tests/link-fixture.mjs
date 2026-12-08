// Test fixtures only. A link-dependent assertion is never silently replaced
// with an ordinary file or counted as real symlink coverage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const availability = new Map();
const strict = () => process.env.COC_REQUIRE_NATIVE_SYMLINKS === '1';

export function isUnavailableWindowsSymlink(error, platform = process.platform) {
  return platform === 'win32' && error?.code === 'EPERM';
}

function nativeSymlinkAvailable(type, directory) {
  if (process.platform !== 'win32') return true;
  const parent = fs.realpathSync.native(directory);
  const key = `${type}:${path.parse(parent).root.toLowerCase()}`;
  if (availability.has(key)) return availability.get(key);

  const root = fs.mkdtempSync(path.join(parent, 'coc-link-probe-'));
  const target = path.join(root, 'target');
  const link = path.join(root, 'link');
  try {
    if (type === 'dir') fs.mkdirSync(target);
    else fs.writeFileSync(target, 'link capability fixture');
    let available = true;
    try {
      fs.symlinkSync(target, link, type);
    } catch (error) {
      if (!isUnavailableWindowsSymlink(error)) throw error;
      available = false;
    }
    if (available && (!fs.lstatSync(link).isSymbolicLink()
        || fs.realpathSync.native(link) !== fs.realpathSync.native(target))) {
      throw new Error('The native symlink capability probe did not create the expected link.');
    }
    availability.set(key, available);
    return available;
  } finally {
    if (path.dirname(fs.realpathSync.native(root)) !== parent) throw new Error('Unable to verify link probe location.');
    fs.rmSync(root, { force: true, recursive: true });
  }
}

export function requireFileSymlink(t, directory = os.tmpdir()) {
  if (nativeSymlinkAvailable('file', directory)) return true;
  const reason = 'Windows file symlink fixture unavailable (native create probe: EPERM)';
  if (strict()) throw new Error(reason);
  t.skip(reason);
  return false;
}

export function createDirectoryLink(t, target, link) {
  if (nativeSymlinkAvailable('dir', path.dirname(link))) {
    fs.symlinkSync(target, link, 'dir');
    return 'dir';
  }
  const reason = 'Windows directory symlink fixture unavailable (native create probe: EPERM)';
  if (strict()) throw new Error(reason);
  const volume = path.parse(target).root;
  if (!/^[a-z]:[\\/]$/i.test(volume)
      || volume.toLowerCase() !== path.parse(link).root.toLowerCase()
      || !fs.statSync(target).isDirectory()) {
    throw new Error(`${reason}. Junction fixture requires an existing absolute directory on the same local volume.`);
  }
  fs.symlinkSync(target, link, 'junction');
  t.diagnostic('NTFS junction fixture used for this directory-resolution check (native directory symlink creation: EPERM).');
  return 'junction';
}
