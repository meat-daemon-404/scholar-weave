import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';

// Resolve the core matching the workspace's installed Tesseract.js. The
// library selects one engine at runtime, only when OCR is needed.
export function ocrAssets(webConfigUrl: string) {
  const fromTesseract = createRequire(createRequire(webConfigUrl).resolve('tesseract.js'));
  const core = dirname(fromTesseract.resolve('tesseract.js-core'));
  // Same integer LSTM language file selected by this worker by default.
  // Resolve at build time so PDF contents and OCR traffic stay on this origin.
  const eng = dirname(createRequire(webConfigUrl).resolve('@tesseract.js-data/eng'));
  const engines = [
    'tesseract-core-lstm.wasm.js',
    'tesseract-core-simd-lstm.wasm.js',
    'tesseract-core-relaxedsimd-lstm.wasm.js',
    'LICENSE',
  ].map((name) => ({ name, read: () => readFileSync(join(core, name)) }));
  return [
    ...engines,
    {
      name: 'eng.traineddata.gz',
      read: () => readFileSync(join(eng, '4.0.0_best_int', 'eng.traineddata.gz')),
    },
  ];
}

export function pdfCharacterMaps(url: string) {
  const dir = join(dirname(createRequire(url).resolve('pdfjs-dist/package.json')), 'cmaps');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.bcmap') || name === 'LICENSE')
    .map((name) => ({ name, read: () => readFileSync(join(dir, name)) }));
}
