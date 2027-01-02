// Keep legacy lint debt out of unrelated PRs while enforcing edited Drawnix files.
const { execFileSync, spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { dirname, join } = require('node:path');

const base = process.argv[2];
if (!base || base.startsWith('-'))
  throw new Error('Usage: node scripts/lint-changed-drawnix.cjs <base-ref>');
const baseSha = execFileSync(
  'git',
  ['rev-parse', '--verify', `${base}^{commit}`],
  { encoding: 'utf8' }
).trim();
const changed = execFileSync(
  'git',
  [
    'diff',
    '--name-only',
    '-z',
    '--diff-filter=ACMR',
    `${baseSha}...HEAD`,
    '--',
  ],
  { encoding: 'utf8' }
)
  .split('\0')
  .filter(Boolean);
const files = changed.filter(
  (file) =>
    /^packages\/drawnix\/.*\.[cm]?[jt]sx?$/.test(file) && existsSync(file)
);
if (files.length) {
  const result = spawnSync(
    process.execPath,
    [
      join(dirname(require.resolve('eslint/package.json')), 'bin/eslint.js'),
      '--',
      ...files,
    ],
    { stdio: 'inherit' }
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} else {
  console.log('No changed Drawnix source files to lint.');
}
