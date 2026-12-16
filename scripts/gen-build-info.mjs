import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'));

let commit;
let modified = null;
try {
  // An extracted ZIP may live inside a different checkout. Do not inherit
  // that repository's identity. Git worktrees also have a .git file here.
  if (!existsSync(resolve(rootDir, '.git'))) throw new Error('Source archive');
  commit = execSync('git rev-parse --short HEAD', {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .toString()
    .trim();
  // Only release inputs count. A local build of modified product files
  // must be distinguishable from the clean commit they were based on.
  modified = Boolean(
    execSync(
      'git status --porcelain --untracked-files=normal -- apps/web packages scripts package.json pnpm-lock.yaml',
      { cwd: rootDir, encoding: 'utf8' },
    ).trim(),
  );
} catch {
  commit = process.env.CF_PAGES_COMMIT_SHA?.slice(0, 7) || 'source-archive';
}

const targetPath = resolve(rootDir, 'apps/web/dist/build-info.json');
const entrySha256 = createHash('sha256')
  .update(readFileSync(resolve(rootDir, 'apps/web/dist/index.html')))
  .digest('hex');
const content = JSON.stringify({ version: pkg.version, commit, modified, entrySha256 });
writeFileSync(targetPath, content, 'utf8');
console.log(`Generated build-info: version=${pkg.version}, commit=${commit}`);
