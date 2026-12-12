import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkerRequestMessage, WorkerResponseMessage } from '../src/lib/research.worker';
import type { importLocalPaper } from '../src/lib/import-local-paper';
import type { WorkspacePaper } from '../src/lib/workspace-store';

const { open, recognize } = vi.hoisted(() => ({ open: vi.fn(), recognize: vi.fn() }));
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: open }));
vi.mock('tesseract.js', () => ({
  createWorker: async () => ({ recognize, terminate: vi.fn() }),
}));

// Exercise both real ends of the worker protocol with transferable buffers, including detachment.
let workerInput: ArrayBuffer;
let workerResultSize: number | undefined;
let failWorker: boolean;
beforeEach(async () => {
  failWorker = false;
  workerResultSize = undefined;
  vi.stubGlobal('navigator', { userAgent: 'browser' });
  const bridge = {
    location: window.location,
    onmessage: (_event: { data: WorkerRequestMessage }) => {},
    postMessage(data: WorkerResponseMessage, transfer: Transferable[] = []) {
      if (data.kind === 'ok' && data.result && 'storageBuf' in data.result)
        workerResultSize = data.result.storageBuf.byteLength;
      client.onmessage({ data: structuredClone(data, { transfer }) });
    },
  };
  const client = {
    onmessage: (_event: { data: WorkerResponseMessage }) => {},
    postMessage(request: WorkerRequestMessage, transfer: Transferable[]) {
      const data = structuredClone(request, { transfer });
      if (data.kind !== 'parse_pdf') throw new Error('Unexpected request');
      workerInput = data.rawBuf;
      if (failWorker) bridge.postMessage({ id: data.id, kind: 'error', error: 'worker failed' });
      else bridge.onmessage({ data });
    },
  };
  vi.stubGlobal('self', bridge);
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        return client;
      }
    },
  );
  vi.resetModules();
  await import('../src/lib/research.worker');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function upload(text: string) {
  const original = new Uint8Array([37, 80, 68, 70, 0, 255]).buffer;
  const file = new File([original], 'test.pdf');
  vi.spyOn(file, 'arrayBuffer').mockResolvedValue(original);
  const getTextContent = vi.fn(async () => ({
    items: [{ str: text, transform: [1, 0, 0, 1, 0, 0] }],
  }));
  open.mockImplementation(({ data }: { data: Uint8Array<ArrayBuffer> }) => {
    structuredClone(data, { transfer: [data.buffer] });
    return {
      promise: Promise.resolve({
        numPages: 1,
        getPage: async () => ({
          getTextContent,
          getViewport: () => ({ width: 10, height: 10 }),
          render: () => ({ promise: Promise.resolve() }),
        }),
      }),
    };
  });
  const { importLocalPaper: run } = await import('../src/lib/import-local-paper');
  const save = vi.fn<Parameters<typeof importLocalPaper>[1]>(async (input) => ({
    paper: {
      ...input,
      outline: [],
      captions: [],
      chunks: [],
      addedAt: '',
    } satisfies WorkspacePaper,
    duplicate: null,
  }));
  const { parsed } = await run(file, save, vi.fn());
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0]?.[1]).toBe(original);
  expect([...new Uint8Array(original)]).toEqual([37, 80, 68, 70, 0, 255]);
  expect(getTextContent).toHaveBeenCalledOnce();
  return parsed;
}

it('hands the transferred copy directly to PDF.js while preserving original bytes for storage', async () => {
  const text = 'A full text layer needs no recognition.';
  expect((await upload(text)).fullText).toBe(text);
  expect(workerInput.byteLength).toBe(0);
  expect(workerResultSize).toBe(0);
  expect(open).toHaveBeenCalledOnce();
});

it('reopens the original for OCR without extracting the text layer twice', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D,
  );
  recognize.mockResolvedValue({ data: { text: 'Recognized scan' } });
  const result = await upload('');
  expect(result.fullText).toBe('Recognized scan');
  expect(result.ocrPagesRun).toBe(1);
  expect(workerResultSize).toBe(0);
  expect(open).toHaveBeenCalledTimes(2);
});

it('can still open the intact original if the worker fails after transfer', async () => {
  failWorker = true;
  expect((await upload('Fallback to main thread')).fullText).toBe('Fallback to main thread');
  expect(open).toHaveBeenCalledOnce();
});
