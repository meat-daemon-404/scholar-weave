export type Change = { start: number; end: number };

// Match words, individual digits, ideographs and punctuation. Ignore differences
// in wrapping while retaining the offsets of each literal PDF string.
function tokenize(text: string) {
  return Array.from(text.matchAll(/[\p{Script=Latin}\p{M}]+|\S/gu), (m) => ({
    value: m[0],
    start: m.index,
    end: m.index + m[0].length,
  }));
}

type Token = ReturnType<typeof tokenize>[number];
function include(out: Change[], tokens: Token[], start: number, end: number) {
  if (end > start) out.push({ start: tokens[start]!.start, end: tokens[end - 1]!.end });
}

export function versionRanges(original: string, revision: string) {
  const left: Change[] = [];
  const right: Change[] = [];
  const a = tokenize(original);
  const b = tokenize(revision);
  let first = 0;
  let n = a.length;
  let m = b.length;
  while (first < n && first < m && a[first]!.value === b[first]!.value) first++;
  while (n > first && m > first && a[n - 1]!.value === b[m - 1]!.value) {
    n--;
    m--;
  }
  const width = m - first + 1;
  const cells = (n - first + 1) * width;
  // Bound the LCS table for unusually long OCR blocks. In that case keep
  // the common prefix and suffix and show the middle as a single change.
  if (n === first || m === first || cells > 250000) {
    include(left, a, first, n);
    include(right, b, first, m);
    return { left, right };
  }
  const lcs = new Uint16Array(cells);
  for (let i = n - 1; i >= first; i--) {
    for (let j = m - 1; j >= first; j--) {
      const pos = (i - first) * width + j - first;
      lcs[pos] =
        a[i]!.value === b[j]!.value
          ? 1 + lcs[pos + width + 1]!
          : Math.max(lcs[pos + width]!, lcs[pos + 1]!);
    }
  }
  let i = first,
    j = first,
    fromA = first,
    fromB = first;
  while (i < n && j < m) {
    if (a[i]!.value === b[j]!.value) {
      include(left, a, fromA, i);
      include(right, b, fromB, j);
      fromA = ++i;
      fromB = ++j;
    } else {
      const pos = (i - first) * width + j - first;
      if (lcs[pos + width]! >= lcs[pos + 1]!) i++;
      else j++;
    }
  }
  include(left, a, fromA, n);
  include(right, b, fromB, m);
  return { left, right };
}
