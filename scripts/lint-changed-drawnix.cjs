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
function lintChangedFiles() {
  if (!files.length) {
    console.log('No changed Drawnix source files to lint.');
    return;
  }
  // ESLint otherwise silently skips Nx boundary checks in a fresh checkout.
  execFileSync(
    process.execPath,
    [require.resolve('nx/bin/nx.js'), 'show', 'projects', '--json'],
    {
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {
        ...process.env,
        NX_DAEMON: 'false',
        NX_CACHE_PROJECT_GRAPH: 'true',
      },
    }
  );
  const result = spawnSync(
    process.execPath,
    [
      join(dirname(require.resolve('eslint/package.json')), 'bin/eslint.js'),
      '--',
      ...files,
    ],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  );
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  if (result.error) throw result.error;
  if ((result.stdout || '').includes('No cached ProjectGraph is available')) {
    throw new Error(
      'Nx boundary checks were skipped; refusing a partial lint result.'
    );
  }
  process.exitCode = result.status ?? 1;
}
try {
  lintChangedFiles();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
