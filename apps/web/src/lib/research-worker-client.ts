/**
 * 离屏科研计算 Web Worker 客户端封装：
 * - 提供 parsePdfInWorker、findDuplicateInWorker、analyzePaperInWorker
 * - 在不支持 Web Worker 的环境（Vitest / jsdom / SSR）或扫描件需 DOM Canvas Tesseract OCR 时自动无缝回退主线程执行。
 */

import {
  computePaperFingerprint,
  extractFiguresAndTables,
  extractOutlineTree,
  findDuplicateInLibrary,
  hierarchicalChunk,
  type DuplicateMatch,
  type PaperInput,
} from '@scholarweave/research-engine';
import {
  deferSparsePages,
  parsePdfBuffer,
  type ParsePdfOptions,
  type ParsedPdfDocument,
} from './pdf-parser';
import type {
  AnalyzePaperWorkerResult,
  WorkerRequestMessage,
  WorkerResponseMessage,
} from './research.worker';

export type { AnalyzePaperWorkerResult };

interface PendingJob {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  onProgress?: (msg: string) => void;
}

let sharedWorker: Worker | null = null;
let workerDisabled = false;
let nextRequestId = 1;
const pendingJobs = new Map<number, PendingJob>();

function canUseWebWorker(): boolean {
  if (workerDisabled) return false;
  if (typeof Worker === 'undefined' || typeof window === 'undefined') return false;
  // jsdom defines window without real module Worker execution
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return false;
  return true;
}

function getOrCreateWorker(): Worker | null {
  if (!canUseWebWorker()) return null;
  if (sharedWorker) return sharedWorker;

  try {
    const worker = new Worker(new URL('./research.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<WorkerResponseMessage>) => {
      const data = event.data;
      if (!data || typeof data.id !== 'number') return;
      const job = pendingJobs.get(data.id);
      if (!job) return;

      if (data.kind === 'progress') {
        job.onProgress?.(data.message);
        return;
      }

      pendingJobs.delete(data.id);
      if (data.kind === 'ok') {
        job.resolve(data.result);
      } else {
        job.reject(new Error(data.error || 'Research worker failed'));
      }
    };
    worker.onerror = (ev) => {
      workerDisabled = true;
      const err = new Error(ev.message || 'Research worker runtime error');
      for (const [, job] of pendingJobs) {
        job.reject(err);
      }
      pendingJobs.clear();
      worker.terminate();
      sharedWorker = null;
    };
    sharedWorker = worker;
    return worker;
  } catch {
    workerDisabled = true;
    return null;
  }
}

function dispatchWorkerJob<T>(
  buildReq: (id: number) => WorkerRequestMessage,
  transfer: Transferable[] = [],
  onProgress?: (msg: string) => void,
): Promise<T> {
  const worker = getOrCreateWorker();
  if (!worker) {
    return Promise.reject(new Error('Web Worker unavailable'));
  }
  const id = nextRequestId++;
  return new Promise<T>((resolve, reject) => {
    pendingJobs.set(id, {
      resolve: (val) => resolve(val as T),
      reject,
      onProgress,
    });
    try {
      worker.postMessage(buildReq(id), transfer);
    } catch (err) {
      pendingJobs.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function analyzePaperSync(
  paper: { id: string; title: string; arxivId?: string; hasBinary?: boolean; text: string },
  existingPapers: PaperInput[],
): AnalyzePaperWorkerResult {
  const fingerprint = computePaperFingerprint(paper.title, paper.text, paper.arxivId);
  const chunks = hierarchicalChunk(paper.id, paper.text);
  const outline = extractOutlineTree(paper.text);
  const captions = extractFiguresAndTables(paper.text);
  const duplicate = findDuplicateInLibrary(
    {
      id: paper.id,
      title: paper.title,
      arxivId: paper.arxivId,
      hasBinary: paper.hasBinary,
      text: paper.text,
      fingerprint,
    },
    existingPapers,
  );
  return { chunks, outline, captions, fingerprint, duplicate };
}

/** 离屏解析 PDF（若检测到稀疏扫描页需要 DOM Canvas Tesseract OCR 或 Worker 不可用，自动无缝回退主线程） */
export async function parsePdfInWorker(
  rawBuf: ArrayBuffer,
  opts: ParsePdfOptions = {},
): Promise<ParsedPdfDocument> {
  if (!canUseWebWorker()) {
    return parsePdfBuffer(rawBuf, opts);
  }

  // Keep the original for storage, worker failure and possible DOM-based OCR.
  // The worker passes its sole transferred copy directly to PDF.js, which detaches it.
  const workerInputBuf = rawBuf.slice(0);
  try {
    const parsed = await dispatchWorkerJob<ParsedPdfDocument>(
      (id) => ({
        id,
        kind: 'parse_pdf',
        rawBuf: workerInputBuf,
        label: opts.label,
        maxPages: opts.maxPages,
      }),
      [workerInputBuf],
      opts.onProgress,
    );

    // The parser plans all sparse pages; only check whether it has any work here.
    if (
      opts.enableOcr !== false &&
      typeof document !== 'undefined' &&
      !(opts.deferSparseOcr && deferSparsePages(parsed.pages)) &&
      parsed.pages.some((page) => page.text.trim().length < 20)
    ) {
      const completed = await parsePdfBuffer(rawBuf, {
        ...opts,
        parsedPages: parsed.pages,
        bookmarks: parsed.bookmarks,
      });
      return { ...completed, marginId: parsed.marginId };
    }
    return opts.retainStorageBuffer === false ? parsed : { ...parsed, storageBuf: rawBuf };
  } catch {
    return parsePdfBuffer(rawBuf, opts);
  }
}

/** 离屏语义版本去重（Vitest/SSR 自动回退同步三级漏斗去重） */
export async function findDuplicateInWorker(
  candidate: PaperInput,
  existingPapers: PaperInput[],
): Promise<DuplicateMatch | null> {
  if (!canUseWebWorker()) {
    return findDuplicateInLibrary(candidate, existingPapers);
  }
  try {
    return await dispatchWorkerJob<DuplicateMatch | null>((id) => ({
      id,
      kind: 'find_duplicate',
      candidate,
      existingPapers,
    }));
  } catch {
    return findDuplicateInLibrary(candidate, existingPapers);
  }
}

/** 离屏一站式执行切片、目录/图表提取、64-bit 指纹计算与全库去重 */
export async function analyzePaperInWorker(
  paper: { id: string; title: string; arxivId?: string; hasBinary?: boolean; text: string },
  existingPapers: PaperInput[] = [],
): Promise<AnalyzePaperWorkerResult> {
  if (!canUseWebWorker()) {
    return analyzePaperSync(paper, existingPapers);
  }
  try {
    return await dispatchWorkerJob<AnalyzePaperWorkerResult>((id) => ({
      id,
      kind: 'analyze_paper',
      paper,
      existingPapers,
    }));
  } catch {
    return analyzePaperSync(paper, existingPapers);
  }
}

export function terminateResearchWorker(): void {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
  pendingJobs.clear();
}
