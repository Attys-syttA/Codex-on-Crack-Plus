import { spawnSync } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = spawnSync(npm, ['audit', '--prefix', 'panel', '--json', '--audit-level=low'], {
  encoding: 'utf8', shell: process.platform === 'win32', timeout: 120_000,
});
if (run.error) throw new Error('npm audit could not run.');
let report;
try { report = JSON.parse(run.stdout); } catch { throw new Error('npm audit returned no valid JSON report.'); }
const severities = ['info', 'low', 'moderate', 'high', 'critical'];
const counts = report?.metadata?.vulnerabilities;
if (report?.error || !severities.every(level => Number.isSafeInteger(counts?.[level]) && counts[level] >= 0)
    || counts.total !== severities.reduce((sum, level) => sum + counts[level], 0)) {
  throw new Error(`npm audit did not return valid advisory counts (exit ${run.status}).`);
}
console.log(`npm audit exit ${run.status}: ${severities.map(level => `${level}=${counts[level]}`).join(', ')}`);
if (counts.total > 0) {
  const advisories = new Set();
  for (const finding of Object.values(report.vulnerabilities ?? {})) {
    for (const via of finding.via ?? []) {
      const id = /^https:\/\/github\.com\/advisories\/(GHSA-[a-z0-9-]+)$/i.exec(via?.url);
      if (id) advisories.add(id[1]);
    }
  }
  console.error(`Advisories: ${[...advisories].sort().join(', ') || 'no GitHub advisory IDs reported'}`);
  console.error('npm audit found advisories. Review the dependency in the canonical development repository.');
  process.exitCode = 1;
} else if (run.status !== 0) {
  throw new Error('npm audit returned a nonzero exit with no advisories.');
}
