# ScholarWeave 100× Performance, Security & Simplification Architecture Spec (Plan B)

Date: 2026-12-08
Target Repository: `D:\Project\scholar-weave`
Approved Option: **Plan B — Full Radical Simplification + Web Worker + Edge Cache + Security Hardening (Zero New Servers)**

## 1. Security & Edge Reliability (`apps/web/functions/api/research/*`)

### 1.1 Shared Edge Module (`_shared.ts`)
Cloudflare Pages ignores `_`-prefixed files as routes. Consolidate duplicated helpers into `apps/web/functions/api/research/_shared.ts`:
- `isAllowedUpstreamUrl(raw)`: public HTTPS DNS only; rejects IPv4/IPv6/private/loopback/CGNAT/metadata/credentials/single-label hosts.
- `safeFetch(url, init)`: enforces `redirect: 'error'` on all upstream fetches to block 302 SSRF bypass.
- `redactSecrets(text, apiKey)`: scrubs API keys, Bearer tokens, and `sk-*` fragments before logging or returning errors.
- `enforceBodyLimit(request, maxBytes = 262_144)`: checks `Content-Length` and actual body byte length (`<= 256 KB`) to prevent Worker OOM.
- `checkEdgeRateLimit(request, bucket, maxReq, windowMs)`: trusts only `CF-Connecting-IP` (never spoofable `X-Forwarded-For`); when absent in local dev, bypasses shared-unknown collisions cleanly.
- `parseArxivAtomXml(xml, limit)`: single shared arXiv Atom XML parser (replaces 3 duplicated parsers).
- `UpstreamCapabilityCache`: in-isolate 10-minute TTL cache keyed by `${baseUrl}|${model}` storing `{ supportsThinking, supportsTools }` to eliminate repeated 400 fallback retries.

### 1.2 Critical Key-Theft & Stream Fixes (`agent/stream.ts`)
- **Lock server upstream**: When `usingServerKey === true` (`!byokKey && Boolean(serverKey)`), `baseUrl` and `model` MUST strictly use `context.env.LLM_BASE_URL` and `context.env.LLM_MODEL` — NEVER `body.llmConfig.baseUrl`.
- **Stream termination & cancellation**:
  - Receiving `data: [DONE]` sets `sawDone = true` and breaks BOTH inner `for` and outer `while` loops immediately.
  - Propagate `context.request.signal` to upstream `fetch` via `AbortSignal.any` combined with a sliding idle timeout (reset on each chunk) instead of a fixed total timeout.
  - Emit `: keepalive\n\n` every 15s while waiting on slow reasoning streams.
  - Handle `ReadableStream.cancel()` to abort upstream fetches immediately when users click Stop or close the tab.

### 1.3 Real Cloudflare Edge Cache (`arxiv/pdf.ts`, `arxiv/search.ts`)
- Normalize cache keys via canonical HTTPS URLs.
- Use `caches.default` (safely guarded when `caches` is unavailable in Node/Vitest) + `fetch(..., { cf: { cacheTtl, cacheEverything: true } })` + in-isolate in-flight `Map<string, Promise<Response>>` request coalescing.
- `arxiv/pdf.ts`: validate upstream `Content-Type` and `%PDF-` magic header bytes before caching/serving; set `Cache-Control: public, max-age=86400, immutable` and `X-SW-Cache: HIT | MISS`.
- `arxiv/search.ts`: 10-minute Edge Cache + `stale-while-revalidate` via `context.waitUntil` + `X-SW-Cache: HIT | MISS`.

### 1.4 Remove Zombie `apps/api` & Test Real Production Functions
- Remove unused `apps/api` (never deployed to production; Vite local proxy broken against it).
- Ensure `wrangler` remains available in root `devDependencies` (for `wrangler pages dev` and `wrangler pages deploy`), update root `package.json`, `pnpm-workspace.yaml`, and CI scripts cleanly.
- Add `apps/web/test/edge-functions.test.ts` testing real production `stream.ts`, `probe.ts`, `arxiv/pdf.ts`, and `health.ts` directly.

## 2. Local Research Engine, Web Worker & IDB v3 (`packages/research-engine`, `apps/web/src/lib/*`)

### 2.1 Three-Stage Funnel Dedup (`pdf-dedup.ts`)
1. Stage 1 ($O(1)$): if `arxivA.base && arxivB.base && arxivA.base !== arxivB.base`, immediately return `distinct` (`hunks: []`).
2. Stage 2 ($O(N)$ fast filter): compute compact 64-bit SimHash / sampled trigram fingerprint (`computePaperFingerprint`); if title + fingerprint similarity are below threshold, immediately return `distinct` (`hunks: []`).
3. Stage 3 (only when `isSameWork === true`): precompute paragraph trigram `Set`s ONCE before the nested loop (never inside the inner loop) to build `hunks`.
- Also fix dual-column `orderLines`: cluster PDF.js `TextItem` fragments by `|y_i - y_j| <= 0.45 * h` within each column and join left-to-right by `x`.

### 2.2 Pre-Built Inverted Index & Verification Fixes (`rag-verify.ts`, `citation-graph.ts`)
- Export `ChunkSearchIndex`, `buildChunkSearchIndex(chunks)`, and `searchChunksIndexed(index, query, topK)` using compact posting lists (`Map<term, Array<{ idx: number; tf: number }>>` + precomputed doc lengths). Keep `searchChunks` backward-compatible.
- Update `locateLine(pages, snippet, hintPage?)`: search `[hintPage, hintPage - 1, hintPage + 1]` first and match line-split fragments before falling back to full scan (**~287× faster**).
- Fix 3 verification false-positive classes:
  - Normalize thousands separators (`1,024` ↔ `1024`).
  - Match scientific notation as atomic tokens (`1e-12`, `3.5e-4`) so exponent digits aren't flagged as orphan numbers.
  - Exclude math intervals / tensor shapes (`[0, 1]`, `[64, 128]`, `[0, 1]`) from citation-bracket extraction (citations must be positive integers `>= 1` not preceded by dimension/interval syntax).
- Hoist `tokenizeForSearch(h.chunk.text)` outside sentence loop in `verifyClaimAgainstSources`; hoist title tokenization outside $O(N^2)$ loop in `buildCitationGraph` and sort `futureWorkBridges` by relevance before `.slice(0, 5)`.

### 2.3 Cold/Hot IDB v3 & Web Worker (`pdf-idb.ts`, `research.worker.ts`)
- Upgrade `pdf-idb.ts` to IndexedDB v3 (`binaries`, `paper_meta`, `paper_pages`, keeping migration from v2 `documents`).
- **Eliminate RAM leak**: ONLY touch in-memory fallback Maps when `!hasIndexedDb()`. Never shadow real IDB writes into global Maps.
- Add in-memory LRU (capacity = 3) for `loadPaperPages(id)` so only the active paper's heavy `pages[]` live in RAM.
- Add `research.worker.ts` + `research-worker-client.ts` to run PDF parsing, chunking, and library dedup off the main thread (with automatic inline fallback in Node/Vitest environments).

## 3. Frontend Bundle Slimming, 60fps Streaming & Radical Simplification (`apps/web/src/*`)

### 3.1 Bundle & Asset Cut (`-60%+` Entry JS)
- Convert all 5 Studio panes (`ReaderRagPage`, `IngestDedupPage`, `DiscoveryGraphPage`, `CopilotVizPage`, `StudioAuditPanel`) to `React.lazy` + `Suspense` inside `ResearchHomePage.tsx`.
- Dynamically `import('katex')` and `import('katex/dist/katex.min.css')` inside `ReaderRagPage.tsx` (never static in entry). Configure Vite/CSS to avoid bundling legacy `.ttf`/`.woff` KaTeX fonts where possible or keep them out of the entry chunk.
- Remove dead/orphan files and dependencies: `AcademicKernelPage.tsx`, `HomePage.tsx`, `PlaceholderPage.tsx`, `LoginPage.tsx`, `AuthenticatedLayout.tsx`, `WarpWeftProgress.tsx`, `XiaoZhiMascot.tsx`, `lib/auth.tsx`, `lib/api.ts`, unused `zod`, `@tanstack/react-query`, `@zhicheng/kernel` from `apps/web`.

### 3.2 60fps SSE Rendering & 3-Slice Context
- Split `WorkspaceProvider` into 3 memoized contexts (`LibraryContext`, `StudioUiContext`, `RuntimeContext`) with granular hooks (`useLibrary`, `useStudioUi`, `useRuntime`) and a backward-compatible `useWorkspace` facade.
- Batch SSE `delta` and `reasoning` tokens via `requestAnimationFrame` (`<= 60fps` state commits).
- Extract `React.memo` `TurnCard` with paragraph-level memoized parsing ($O(T^2) \to O(T)$) and CSS `content-visibility: auto`.
- Add `AbortController` Stop button wired to `/api/research/agent/stream`.
- Display `<1ms` local inverted-index evidence cards immediately on submit while LLM streams in parallel.
- Remove duplicate 2nd `answerQuestionFromCorpus` call, hand-rolled `buildBibtexEntry`, and hand-rolled `extractDynamicPremiseClaim`; debounce/defer `ReaderRagPage` question input via `useDeferredValue`.
