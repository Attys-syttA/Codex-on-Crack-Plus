import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const scratch = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'coc-ci-scan-'));
try {
  const config = path.join(scratch, 'rules.toml');
  const ignore = path.join(scratch, '.gitleaksignore');
  fs.writeFileSync(config, '[extend]\nuseDefault = true\n');
  fs.writeFileSync(ignore, '');
  const scan = (kind, args, expected, label) => {
    const scanner = process.env.COC_TEST_GITLEAKS;
    if (!scanner || !path.isAbsolute(scanner)) throw new Error('Verified Gitleaks binary is required.');
    const result = spawnSync(scanner, [
      kind, ...args, '--config', config, '--gitleaks-ignore-path', ignore,
      '--ignore-gitleaks-allow', '--redact=100', '--no-banner', '--exit-code', '42',
    ], { encoding: 'utf8', timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
    console.log(`Gitleaks ${label}: exit ${result.status ?? 'unavailable'}`);
    if (result.error || result.status !== expected) {
      // The scanner can emit source lines and sensitive paths. Publish the outcome only.
      throw new Error(result.status === 42 ? 'Gitleaks detected a finding.' : 'Gitleaks did not complete as expected.');
    }
  };

  const control = path.join(scratch, 'control');
  fs.mkdirSync(control);
  const fixture = ['gh', 'p_', 'A1b2Cd3Ef4Gh5Jk6Lm7Np8Qr9St0Uv1Wx2Yz'].join('');
  fs.writeFileSync(path.join(control, 'synthetic.txt'), fixture);
  scan('dir', [control], 42, 'synthetic control');
  scan('dir', ['.'], 0, 'checkout');

  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    const base = process.env.CI_BASE_SHA;
    const candidate = process.env.GITHUB_SHA;
    const sha = /^[a-f0-9]{40}$/;
    if (!sha.test(base ?? '') || !sha.test(candidate ?? '') || base === candidate) {
      throw new Error('Invalid pull request commit range.');
    }
    scan('git', [`--log-opts=${base}..${candidate}`, '.'], 0, 'PR commits');
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
