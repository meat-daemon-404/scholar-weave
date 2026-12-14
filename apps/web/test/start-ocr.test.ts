import { afterEach, expect, it, vi } from 'vitest';
import { startOcr } from '../src/lib/start-ocr';

const mocks = vi.hoisted(() => ({ createWorker: vi.fn(), terminate: vi.fn() }));
vi.mock('tesseract.js', () => ({ createWorker: mocks.createWorker }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('displays a useful wait notice and releases an OCR worker that arrives too late', async () => {
  vi.useFakeTimers();
  const progress = vi.fn();
  let finish!: () => void;
  mocks.createWorker.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ terminate: mocks.terminate });
      }),
  );
  const ready = startOcr(progress);
  await vi.dynamicImportSettled();
  expect(mocks.createWorker).toHaveBeenCalledWith(
    'eng',
    undefined,
    expect.objectContaining({ langPath: '/ocr', corePath: '/ocr' }),
  );
  await vi.advanceTimersByTimeAsync(6000);
  expect(progress).toHaveBeenCalledWith(expect.stringContaining('英文 OCR'));
  await vi.advanceTimersByTimeAsync(19000);
  expect(await ready).toBeNull();
  finish();
  await vi.advanceTimersByTimeAsync(10);
  expect(mocks.terminate).toHaveBeenCalledOnce();
});

it('lets the document open after a reported language loading failure', async () => {
  mocks.createWorker.mockImplementation((_language, _mode, { errorHandler }) => {
    errorHandler(new Error('language unavailable'));
    return new Promise(() => {});
  });
  expect(await startOcr()).toBeNull();
});
