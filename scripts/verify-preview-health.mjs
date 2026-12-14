const site = (process.argv[2] ?? process.env.PREVIEW_URL ?? 'http://127.0.0.1:8788').replace(
  /\/+$/,
  '',
);
async function readJson(path) {
  const r = await fetch(site + path, { signal: AbortSignal.timeout(15000) });
  if (!r.ok || !r.headers.get('content-type')?.includes('application/json')) {
    throw new Error(path + ' did not return JSON. Run Pages from apps/web.');
  }
  return r.json();
}
const info = await readJson('/api/research/health');
if (
  info.ok !== true ||
  info.service !== 'scholar-weave-edge' ||
  !info.features?.includes('agent-stream')
)
  throw new Error('Unexpected service');
const build = await readJson('/build-info.json');
if (process.argv[3] && build.modified === true)
  throw new Error('This preview includes local source changes beyond the requested commit.');
if (!build.commit || (process.argv[3] && !build.commit.startsWith(process.argv[3])))
  throw new Error('Unexpected build');
console.log(
  info.service,
  build.commit,
  info.defaultLlmConfigured ? 'model ready' : 'local retrieval',
);
