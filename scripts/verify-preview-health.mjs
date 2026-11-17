import { execSync } from 'node:child_process';

const urlArg = process.argv[2] ?? process.env.PREVIEW_URL ?? 'https://preview.zhicheng.app';

const expectedCommit = execSync('git rev-parse --short HEAD', {
  stdio: ['ignore', 'pipe', 'ignore'],
})
  .toString()
  .trim();

const healthUrl = `${urlArg.replace(/\/+$/, '')}/api/health`;
const response = await fetch(healthUrl);
if (!response.ok) {
  throw new Error(`Health check failed: ${response.status} ${response.statusText}`);
}

const data = await response.json();
console.log('Remote /api/health:', data);

if (!data.ok) {
  throw new Error('Health response ok !== true');
}
if (data.commit !== expectedCommit) {
  throw new Error(`Commit mismatch: expected ${expectedCommit}, got ${data.commit}`);
}
console.log(`Verified preview health commit=${data.commit}`);
