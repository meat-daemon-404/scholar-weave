/**
 * 离屏科研计算 Web Worker：
 * 在独立后台线程执行大文件 PDF 文本解析、分层切片、目录/题注提取、64-bit 指纹计算与语义版本去重，
 * 保障主线程 UI 60fps 零阻塞。
 */

import {
  computePaperFingerprint,
  extractFiguresAndTables,
  extractOutlineTree,
  findDuplicateInLibrary,
  hierarchicalChunk,
  type DuplicateMatch,
  type ExtractedCaption,
  type HierarchicalChunk,
  type OutlineNode,
  type PaperFingerprint,
  type PaperInput,
} from '@scholarweave/research-engine';
import { parsePdfBuffer, type ParsedPdfDocument } from './pdf-parser';

export type WorkerRequestMessage =
  | {
      id: number;
      kind: 'parse_pdf';
      rawBuf: ArrayBuffer;
      label?: string;
      maxPages?: number;
    }
  | {
      id: number;
      kind: 'find_duplicate';
      candidate: PaperInput;
      existingPapers: PaperInput[];
    }
  | {
      id: number;
      kind: 'analyze_paper';
      paper: { id: string; title: string; arxivId?: string; hasBinary?: boolean; text: string };
      existingPapers: PaperInput[];
    };

export interface AnalyzePaperWorkerResult {
  chunks: HierarchicalChunk[];
  outline: OutlineNode[];
  captions: ExtractedCaption[];
  fingerprint: PaperFingerprint;
  duplicate: DuplicateMatch | null;
}

export type WorkerResponseMessage =
  | { id: number; kind: 'progress'; message: string }
  | {
      id: number;
      kind: 'ok';
      result: ParsedPdfDocument | DuplicateMatch | AnalyzePaperWorkerResult | null;
    }
  | { id: number; kind: 'error'; error: string };

interface DedicatedWorkerBridge {
  postMessage: (message: WorkerResponseMessage, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<WorkerRequestMessage>) => void) | null;
}

const workerScope = self as unknown as DedicatedWorkerBridge;

workerScope.onmessage = (event: MessageEvent<WorkerRequestMessage>) => {
  const msg = event.data;
  if (!msg || typeof msg.id !== 'number') return;

  void (async () => {
    try {
      if (msg.kind === 'parse_pdf') {
        const parsed = await parsePdfBuffer(msg.rawBuf, {
          label: msg.label,
          maxPages: msg.maxPages,
          enableOcr: false,
          retainStorageBuffer: true,
          onProgress: (text) => {
            workerScope.postMessage({ id: msg.id, kind: 'progress', message: text });
          },
        });
        const transferList: Transferable[] =
          parsed.storageBuf.byteLength > 0 ? [parsed.storageBuf] : [];
        workerScope.postMessage({ id: msg.id, kind: 'ok', result: parsed }, transferList);
        return;
      }

      if (msg.kind === 'find_duplicate') {
        const dup = findDuplicateInLibrary(msg.candidate, msg.existingPapers);
        workerScope.postMessage({ id: msg.id, kind: 'ok', result: dup });
        return;
      }

      if (msg.kind === 'analyze_paper') {
        const { paper, existingPapers } = msg;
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
        const payload: AnalyzePaperWorkerResult = {
          chunks,
          outline,
          captions,
          fingerprint,
          duplicate,
        };
        workerScope.postMessage({ id: msg.id, kind: 'ok', result: payload });
      }
    } catch (err) {
      workerScope.postMessage({
        id: msg.id,
        kind: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();
};
