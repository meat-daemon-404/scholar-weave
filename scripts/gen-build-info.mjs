import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'));

let commit;
try {
  commit = execSync('git rev-parse --short HEAD', {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .toString()
    .trim();
} catch {
  commit = process.env.CF_PAGES_COMMIT_SHA?.slice(0, 7) || 'source-archive';
}

const targetPath = resolve(rootDir, 'apps/web/dist/build-info.json');
const content = JSON.stringify({ version: pkg.version, commit });
writeFileSync(targetPath, content, 'utf8');
console.log(`Generated build-info: version=${pkg.version}, commit=${commit}`);
