import type { PdfPage } from '@scholarweave/research-engine';

export type SourceLine = {
  page: number;
  line: number;
  anchorLine: string;
  snippet: string;
  at: number;
  ocr: boolean;
};
const numberToken = /[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*[%％])?/g;
const norm = (s: string) => s.replace(/％/g, '%').replace(/\s/g, '');
const lines = (p: PdfPage) => p.text.split(/\r?\n/).map((s) => s.trim());
function readLine(p: PdfPage, raw: string, line: number, at: number, snippet: string): SourceLine {
  return { page: p.num, line, anchorLine: raw, at, snippet, ocr: p.ocrStatus === 'recognized' };
}
export function findMeasurements(pages: PdfPage[], input: string, withOcr = false) {
  const matches: SourceLine[] = [];
  const query = norm(input.trim());
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?%?$/.test(query)) return matches;
  for (const p of pages) {
    if (
      (p.ocrStatus && !(withOcr && p.ocrStatus === 'recognized')) ||
      !p.text.includes(query.replace(/%$/, ''))
    )
      continue;
    const seen = new Set<string>();
    for (const [line, raw] of lines(p).entries()) {
      if (seen.has(raw)) continue;
      seen.add(raw);
      for (const hit of raw.matchAll(numberToken)) {
        const value = norm(hit[0]);
        if (value === query || value === query + '%') {
          matches.push(readLine(p, raw, line, hit.index!, hit[0]));
          break;
        }
      }
    }
  }
  return matches;
}

// Store only positions and the PDF digest. A changed OCR transcript or a replaced
// file must not silently attach an old annotation to a different line.
function lineHash(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}
export function pairKey(digest: string, rows: SourceLine[]) {
  return [
    'sw-pair',
    digest,
    ...rows.map((r) => [r.page, r.line, r.at, Number(r.ocr), lineHash(r.anchorLine)].join('.')),
  ].join(':');
}
export function restorePair(pages: PdfPage[], digest: string, key: string) {
  const [type, id, ...coords] = key.split(':');
  if (type !== 'sw-pair' || !digest || id !== digest || coords.length > 2) return [];
  const found: SourceLine[] = [];
  for (const pos of coords) {
    const [num, index, offset, ocr, hash] = pos.split('.');
    const p = pages.find((t) => t.num === Number(num));
    if (
      !p ||
      (p.ocrStatus && p.ocrStatus !== 'recognized') ||
      Number(p.ocrStatus === 'recognized') !== Number(ocr)
    )
      return [];
    const text = lines(p)[Number(index)];
    if (!text || lineHash(text) !== hash) return [];
    const match = Array.from(text.matchAll(numberToken)).find((m) => m.index === Number(offset));
    if (!match) return [];
    found.push(readLine(p, text, Number(index), Number(offset), match[0]));
  }
  return found;
}
const isTable = (s: string) => /^(?:table|表)\s*[\dIVX]+\s*[:：.·]/i.test(s);
// A digit embedded in a metric name (e.g. F1) does not start a table cell.
const hasValues = (s: string) => (s.match(/(?<![\w.])\d+(?:\.\d+)?%?/g)?.length ?? 0) >= 2;
const metric =
  /\b(?:EM|F1|F-1|Accuracy|Acc|Recall|Precision|AUC|BLEU|Latency|Model|Dataset)\b|模型|准确率|召回率|数据集|精确率|延迟/i;
const clip = (s: string, n = 265) => (s.length <= n ? s : s.slice(0, n) + '…');

// A merged baseline can contain adjacent sub-tables. Only crop if a
// separate named row and a repeated EM/F1 header verify the boundary.
export function localTableRow(p: PdfPage, r: SourceLine) {
  const rows = lines(p);
  if (!rows.slice(Math.max(0, r.line - 24), r.line).some((s) => /^(?:EM F1 ){1,4}EM F1$/i.test(s)))
    return r.anchorLine;
  const last = r.anchorLine.match(
    /\d+\.\d+ ([\p{L}][\w -]{1,40} \((?:single|ensemble)\) \d+\.\d+ \d+\.\d+)$/iu,
  )?.[1];
  if (!last) return r.anchorLine;
  const boundary = r.anchorLine.length - last.length;
  return r.at >= boundary ? last : r.anchorLine.slice(0, boundary).trimEnd();
}

export function sourceContext(pages: PdfPage[], r: SourceLine) {
  const idx = pages.findIndex((p) => p.num === r.page);
  const p = pages[idx];
  if (!p || r.ocr) return [];
  const rows = lines(p),
    before = rows.slice(Math.max(0, r.line - 22), r.line);
  if (localTableRow(p, r) !== r.anchorLine) return ['并列表格 · EM / F1，请回原图核对分栏。'];
  const header = before.findLastIndex(isTable);
  const nearby = before.slice(header < 0 ? -6 : header);
  const hints: string[] = [];
  if (
    hasValues(r.anchorLine) &&
    !/[。.!?]$/.test(r.anchorLine) &&
    !/\b(?:achieved|scored|obtain(?:ed)?|reach(?:ed)?|respectively|we|with|than)\b|(?:达到|为|提高|降低)/i.test(
      r.anchorLine,
    ) &&
    /\d[%％)]?$/.test(r.anchorLine) &&
    nearby.some((t) => !isTable(t) && t.length < 110 && metric.test(t) && !hasValues(t))
  ) {
    const columns = nearby.filter((t) => !isTable(t) && !hasValues(t) && metric.test(t));
    const body = nearby.findIndex((l, i) => i > 0 && hasValues(l) && !metric.test(l));
    if (header >= 0)
      hints.push(
        '表注 · ' + clip(nearby.slice(0, body < 0 ? 6 : Math.min(6, body)).join(' '), 255),
      );
    if (columns.length) hints.push('表头候选 · ' + clip(columns.slice(-2).join('  '), 135));
    return hints;
  }
  const prev = pages[idx - 1];
  if (prev && !prev.ocrStatus && prev.num === p.num - 1 && r.line <= 12) {
    const tail = lines(prev)
      .filter((t) => t && !/^\d+(?:\s+\p{Lu}[\p{Ll}\s]{2,}.*)?$/u.test(t))
      .slice(-2);
    if (
      tail.length &&
      !/[.!?。！？]$/.test(tail.at(-1)!) &&
      !isTable(r.anchorLine) &&
      (r.line < 3 || rows.slice(Math.max(0, r.line - 3), r.line).some((t) => /^[a-z]/.test(t)))
    )
      hints.push('第 ' + prev.num + ' 页末 · ' + clip(tail.join(' '), 215));
  }
  const prior = before.slice(-2).filter((t) => !hasValues(t) && !isTable(t));
  if (
    prior.length &&
    (/^[a-z]/.test(r.anchorLine) || /^(?:in this|we |the |该|在此|其|此)/i.test(r.anchorLine))
  )
    hints.push('上文 · ' + clip(prior.join(' '), 212));
  const next = rows[r.line + 1];
  if (
    next &&
    !isTable(next) &&
    !/[。.!?！？]$/.test(r.anchorLine) &&
    (/(?:\b(?:and|or|of|with|for|was|the|on|to)|[,，、与和-])$/i.test(r.anchorLine) ||
      /^[a-z]/.test(next))
  )
    hints.push('下文 · ' + clip(next, 158));
  return hints;
}
export function manualNote(pages: PdfPage[], rows: SourceLine[]) {
  const literal = (s: string) => s.replace(/[\\\x60*_{}[\]()<>!|~]/g, (char) => '\\' + char);
  return [
    '手动对照 · 未经自动核验，请复核指标和条件。',
    ...rows.flatMap((r) => {
      const page = pages.find((p) => p.num === r.page);
      const cropped = page ? localTableRow(page, r) : r.anchorLine;
      const left = Math.max(0, r.at - 178),
        end = r.at + r.snippet.length + 178;
      const part =
        (left ? '…' : '') + r.anchorLine.slice(left, end) + (end < r.anchorLine.length ? '…' : '');
      return [
        '第 ' +
          r.page +
          ' 页 · ' +
          r.snippet +
          (r.ocr ? ' · OCR 候选，须对照原图' : '') +
          '　「' +
          literal(cropped === r.anchorLine ? part : cropped) +
          '」',
        ...sourceContext(pages, r).map(literal),
      ];
    }),
  ].join('\n');
}

export function savedSelection(pages: PdfPage[], digest?: string) {
  if (!digest) return [];
  try {
    return restorePair(pages, digest, sessionStorage.getItem('sw-picked:' + digest) ?? '');
  } catch {
    return [];
  }
}
