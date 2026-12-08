import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const read = file => fs.readFileSync(file, 'utf8');
const sources = read('SOURCES.md');
const readme = read('README.md');
for (const file of [
  'LICENSE',
  'legacy/astra-flash-orchestrator/LICENSE',
  'panel/THIRD_PARTY_NOTICES.md',
  'plugins/codex-on-crack-panel/server/THIRD_PARTY_NOTICES.md',
]) assert.ok(read(file).trim(), `Empty license or notice: ${file}`);
assert.equal(read('panel/THIRD_PARTY_NOTICES.md'), read('plugins/codex-on-crack-panel/server/THIRD_PARTY_NOTICES.md'));
assert.match(read('legacy/astra-flash-orchestrator/LICENSE'), /Ethan Rogers/i);
assert.match(readme, /Ethan Rogers/i);
for (const evidence of [/smol-toml/i, /Gemini/i, /Ethan Rogers/i, /MCP Extensions/i]) {
  assert.ok(evidence.test(sources), `Missing attribution: ${evidence.source}`);
}
const artwork = new Set(fs.readdirSync('panel/assets/brand').filter(file => /\.(?:png|ico)$/.test(file)));
for (const [, file, expected] of sources.matchAll(/\(panel\/assets\/brand\/([a-zA-Z0-9_.-]+)\) · SHA-256 `([a-f0-9]{64})`/g)) {
  assert.ok(artwork.delete(file), `Duplicate or unknown artwork attribution: ${file}`);
  const actual = createHash('sha256').update(fs.readFileSync(`panel/assets/brand/${file}`)).digest('hex');
  assert.equal(actual, expected, `Artwork differs from the documented hash: ${file}`);
}
assert.equal(artwork.size, 0, 'Artwork without a provenance hash');

const lock = JSON.parse(read('panel/package-lock.json'));
const licenses = new Map();
for (const [file, dependency] of Object.entries(lock.packages)) {
  const license = dependency.license;
  assert.ok(typeof license === 'string' && /^[a-zA-Z0-9.()+ -]{1,120}$/.test(license) &&
    !/^(?:UNLICENSED|UNKNOWN|NONE|NOASSERTION)$/i.test(license), `Missing declared license: ${file}`);
  licenses.set(license, (licenses.get(license) ?? 0) + 1);
}
assert.ok(licenses.size > 0, 'Panel license inventory is empty.');
console.log(JSON.stringify({ lockedPackages: Object.keys(lock.packages).length, licenses: Object.fromEntries([...licenses].sort()) }));
