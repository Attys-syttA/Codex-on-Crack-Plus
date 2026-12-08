#!/usr/bin/env node
// Write or check MANIFEST.sha256: the hashed inventory of distributable files.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_FILES = ['README.md', 'LICENSE', 'VERSION', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'SOURCES.md',
  'INSTALL-IN-CODEX.md', 'INSTALL-IN-OPENCODE.md', '.gitattributes', '.gitignore', 'package.json'];
const TREES = ['plugins', 'panel', 'docs', 'examples', 'tests', 'scripts', 'legacy', '.agents/plugins'];
const BRAND_FILES = new Set([
  'scripts/panel-shortcut.ps1', 'scripts/panel-shortcut-launch.ps1',
  'panel/assets/brand/banner_coc_plus.png', 'panel/assets/brand/icon_hexagon_minimal_coc_plus.png',
  'panel/assets/brand/icon_hexagon_coc_plus.png', 'panel/assets/brand/icon_squircle_coc_plus.png', 'panel/assets/brand/CoC_Plus_v1.2.ico',
  'plugins/codex-on-crack-panel/server/ui/banner_coc_plus.png',
  'plugins/codex-on-crack-panel/server/ui/icon_hexagon_minimal_coc_plus.png',
  'panel/assets/brand/icon_hexagon_minimal_coc_plus_light.png',
  'plugins/codex-on-crack-panel/server/ui/icon_hexagon_minimal_coc_plus_light.png',
]);
const SUFFIXES = new Set(['.md', '.mjs', '.js', '.json', '.yaml', '.svg', '.toml', '.html', '.css', '.jpg', '.gif', '.py', '.sha256']);
// Internal design notes stay in the working tree but are not part of a release.
const EXCLUDED_DIRS = new Set(['docs/superpowers', 'docs/agent-work', 'docs/tasks', 'docs/internal']);
const EXCLUDED_NAMES = new Set(['.DS_Store', 'routing.json', 'receipt.json', 'auth.json']);
const PRIVATE_FILES = new Set([
  'state.md',
  'docs/publication.md',
  'scripts/publication-allowlist.json',
  'scripts/publication-build.mjs',
  'scripts/publication-candidate.mjs',
  'tests/publication-candidate.test.mjs',
]);

export function isPrivateReleasePath(relative) {
  const name = relative.toLowerCase();
  return PRIVATE_FILES.has(name) || [...EXCLUDED_DIRS].some((dir) => name === dir || name.startsWith(`${dir}/`));
}

export function selected(root = ROOT) {
  const files = ROOT_FILES.filter((file) => fs.existsSync(path.join(root, file)));
  const walk = (rel) => {
    if (isPrivateReleasePath(rel)) return;
    const stat = fs.lstatSync(path.join(root, rel));
    if (stat.isSymbolicLink()) throw new Error(`Symlink in distribution: ${rel}`);
    if (stat.isDirectory()) {
      if (path.basename(rel) === 'node_modules') return;
      for (const name of fs.readdirSync(path.join(root, rel))) walk(`${rel}/${name}`);
      return;
    }
    const base = path.basename(rel);
    if (EXCLUDED_NAMES.has(base) || base.includes('.before-')) return;
    if (BRAND_FILES.has(rel) || SUFFIXES.has(path.extname(base)) || ['LICENSE', 'VERSION', '.gitignore'].includes(base)) files.push(rel);
  };
  for (const tree of TREES) if (fs.existsSync(path.join(root, tree))) walk(tree);
  for (const file of files) if (fs.lstatSync(path.join(root, file)).isSymbolicLink()) throw new Error(`Symlink in distribution: ${file}`);
  return [...new Set(files)].sort();
}

export function inventory(root = ROOT) {
  return selected(root)
    .map((rel) => `${createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex')}  ${rel}\n`)
    .join('');
}

function tarHeader(file, size) {
  const header = Buffer.alloc(512);
  let name = file;
  if (Buffer.byteLength(name) > 100) {
    const split = file.lastIndexOf('/');
    name = file.slice(split + 1);
    if (split < 0 || Buffer.byteLength(name) > 100 || Buffer.byteLength(file.slice(0, split)) > 155) {
      throw new Error(`Path does not fit the release TAR format: ${file}`);
    }
    header.write(file.slice(0, split), 345, 155);
  }
  header.write(name, 0, 100);
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  const octalSize = size.toString(8);
  if (octalSize.length > 11) throw new Error('File does not fit the release TAR format.');
  header.write(octalSize.padStart(11, '0') + '\0', 124);
  header.write('00000000000\0', 136);
  header.fill(0x20, 148, 156);
  header.write('0', 156);
  header.write('ustar\x0000', 257);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
  return header;
}

export function buildArchive(root, output) {
  const files = [...selected(root), 'MANIFEST.sha256'].sort();
  const archive = [];
  const hashes = [];
  let manifest;
  for (const file of files) {
    const bytes = fs.readFileSync(path.join(root, file));
    if (file === 'MANIFEST.sha256') manifest = bytes.toString('utf8');
    else hashes.push(`${createHash('sha256').update(bytes).digest('hex')}  ${file}\n`);
    archive.push(tarHeader(file, bytes.length), bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512));
  }
  if (manifest !== hashes.join('')) throw new Error('Inventory stale; refusing archive.');
  archive.push(Buffer.alloc(1024));
  const compressed = gzipSync(Buffer.concat(archive));
  // The gzip OS byte otherwise reflects the build host even for identical USTAR data.
  compressed[9] = 0xff;
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, compressed);
  return { file: output, files: files.length, sha256: createHash('sha256').update(compressed).digest('hex') };
}

function main() {
  const manifest = path.join(ROOT, 'MANIFEST.sha256');
  const expected = inventory();
  const count = expected.split('\n').filter(Boolean).length;
  if (process.argv.includes('--check') || process.argv.includes('--archive')) {
    if (!fs.existsSync(manifest) || fs.readFileSync(manifest, 'utf8') !== expected) {
      process.stderr.write('Inventory stale. Review the changes, then run: node scripts/release.mjs\n');
      process.exitCode = 2;
      return;
    }
    process.stdout.write(`Inventory valid: ${count} files.\n`);
    if (process.argv.includes('--archive')) {
      const version = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
      if (!/^[a-zA-Z0-9.+-]+$/.test(version)) throw new Error('Unsafe version.');
      process.stdout.write(JSON.stringify(buildArchive(ROOT, path.join(ROOT, 'dist', `codex-on-crack-${version}.tar.gz`))) + '\n');
    }
  } else {
    fs.writeFileSync(manifest, expected);
    process.stdout.write(`Inventory written: ${count} files.\n`);
  }
}

// Only run the CLI when this file is the entrypoint. argv[1] is absent under
// `node --eval`, is "-" under `node --input-type=module -`, and can name a
// missing path; resolving those blindly raised ENOENT and broke plain imports.
export function isEntrypoint(argv = process.argv, moduleUrl = import.meta.url) {
  const target = argv[1];
  if (typeof target !== 'string' || target === '' || target === '-') return false;
  try {
    return fs.realpathSync(target) === fs.realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

if (isEntrypoint()) main();
