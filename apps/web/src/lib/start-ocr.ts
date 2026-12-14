import workerPath from 'tesseract.js/dist/worker.min.js?url';

// A slow first language download must not block an otherwise searchable
// PDF. Tesseract exposes terminate() only once its worker has started.
export async function startOcr(onProgress?: (message: string) => void) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const fallback = new Promise<null>((resolve) =>
    controller.signal.addEventListener('abort', () => resolve(null), { once: true }),
  );
  const timer = setTimeout(stop, 25000);
  const hint = setTimeout(
    () => onProgress?.('正在加载随应用提供的英文 OCR 资源，超时后可逐页重试。'),
    5500,
  );
  const pending = import('tesseract.js').then(({ createWorker }) =>
    createWorker('eng', undefined, {
      workerPath,
      corePath: '/ocr',
      langPath: '/ocr',
      workerBlobURL: false,
      errorHandler: stop,
    }),
  );
  const worker = await Promise.race([pending, fallback]).catch(() => null);
  clearTimeout(timer);
  clearTimeout(hint);
  if (!worker) void pending.then((late) => late.terminate()).catch(() => undefined);
  return worker;
}
