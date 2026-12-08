// Test-only shebang adapter. Production launch paths are unchanged.
export const MOCK_IMPORT = `data:text/javascript,${encodeURIComponent(`
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const original = cp.spawn;
cp.spawn = (file, args, options) => /[\\\\/]fake-claude$/.test(file)
  ? original(process.execPath, [file, ...args], options) : original(file, args, options);
const originalSync = cp.spawnSync;
cp.spawnSync = (file, args, options) => /[\\\\/]crack-product-[^\\\\/]+[\\\\/]codex[.]exe$/i.test(file)
  ? originalSync(process.execPath, [file, ...args], options) : originalSync(file, args, options);
syncBuiltinESMExports();
// Node's Windows kill('SIGINT') terminates the process rather than delivering
// an interceptable signal. IPC exercises the CLI's actual signal handler.
if (process.send) process.once('message', message => {
  if (message === 'fixture:SIGINT') { process.disconnect(); process.emit('SIGINT'); }
});
`)}`;
export const MOCK_NODE_ARGS = process.platform === 'win32' ? ['--import', MOCK_IMPORT] : [];

export async function installWindowsFixture() {
  if (process.platform !== 'win32') return;
  await import(MOCK_IMPORT);
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import=${MOCK_IMPORT}`.trim();
}
