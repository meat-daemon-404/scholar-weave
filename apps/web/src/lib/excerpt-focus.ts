// Present the same hits and evidence ids as the engine. All highlights
// preserve the literal text and only reference terms from the user's query.
const filler = new Set(
  'what where which how was were the with that and this from have does are for about when can please you'.split(
    ' ',
  ),
);

export function focusTerms(question: string) {
  return new Set(
    (
      question
        .toLowerCase()
        .match(/[a-z][a-z0-9_-]{1,40}|\d+(?:\.\d+)?|[\p{Script=Han}]{2,12}/gu) ?? []
    )
      .filter((word) => !filler.has(word))
      .slice(0, 24),
  );
}

export function excerptRanges(text: string, terms: Set<string>) {
  const ranges: { start: number; end: number; measure: boolean }[] = [];
  for (const token of text.matchAll(/[a-z][a-z0-9_-]*|\d+(?:\.\d+)?|[\p{Script=Han}]+/giu)) {
    const word = token[0].toLowerCase();
    if (!terms.has(word)) continue;
    const at = token.index;
    if ((ranges.at(-1)?.end ?? 0) > at) continue;
    // Keep a value together with its unit when the question names that unit.
    const value = /^[a-z]/.test(word)
      ? text.slice(Math.max(0, at - 30), at).match(/(?<![\w.+-])[-+−]?\d+(?:\.\d+)?%?[ \t]*$/u)?.[0]
      : undefined;
    // The other common form is "BLEU score of 28.4". Keep the metric
    // and number on the same line and preserve the intervening words.
    const end = at + word.length;
    let trailing =
      !value && /^[a-z]/.test(word)
        ? text
            .slice(end, end + 48)
            .match(
              /^(?:[ \t]+(?:score|rate|value))?(?:[ \t]+(?:of|is|was)[ \t]+|[ \t]*[:=：][ \t]*)[+−-]?\d+(?:\.\d+)?%?(?![\w%]|[.,]\d)/iu,
            )?.[0]
        : undefined;
    // In "the score is 28.4 BLEU", prefer the explicit 28.4 + BLEU
    // over the more generic "score is 28.4" which would swallow its unit.
    if (trailing) {
      const unit = text.slice(end + trailing.length).match(/^[ \t]+([a-z][a-z0-9_-]*)/i)?.[1];
      if (unit && terms.has(unit.toLowerCase())) trailing = undefined;
    }
    const start = at - (value?.length ?? 0);
    if (value && ranges.length && ranges.at(-1)!.end > start) ranges.pop();
    ranges.push({
      start,
      end: end + (trailing?.length ?? 0),
      measure: (!!value && end - start < 22) || !!trailing,
    });
  }
  return ranges;
}

// Never reassemble a sentence from different rows. The reader must be
// able to locate the chosen text literally on a line of the source page.
export function focusLine(text: string, terms: Set<string>) {
  const lines = text
    .slice(0, 1150)
    .split(/\n+/)
    .map((t) => t.trim())
    .filter(Boolean);
  let best = lines.find((line) => line.length >= 15) ?? lines[0] ?? '';
  let score = 0,
    offset = 0,
    measurement = false;
  for (const line of lines) {
    const ranges = excerptRanges(line, terms);
    const weight = ranges.reduce((sum, r) => sum + (r.measure ? 6 : 1), 0);
    if (weight <= score) continue;
    best = line;
    score = weight;
    const quantity = ranges.find((r) => r.measure);
    measurement = !!quantity;
    offset = (quantity ?? ranges[0])!.start;
  }
  if (measurement) {
    const parts = best.split(/(?<=[.?!。！？])\s+/u);
    let from = 0;
    for (const sentence of parts) {
      const start = best.indexOf(sentence, from);
      from = start + sentence.length;
      if (start <= offset && offset < from && sentence.length <= 300) return sentence;
    }
  }
  if (best.length <= 300) return best;
  const start = Math.max(0, Math.min(offset - 85, best.length - 300));
  const window = best.slice(start, start + 300);
  return (
    window
      .replace(/^\S+\s+/, (first) => (start ? '' : first))
      .replace(/\s+\S+$/, (last) => (start + 300 < best.length ? '' : last))
      .trim() || window
  );
}

// A long retrieved chunk may begin hundreds of characters before the line
// we open. Preserve the source verbatim and indicate both clipped ends.
export function excerptWindow(text: string, snippet: string) {
  const source = text.trim();
  const limit = 480;
  if (source.length <= limit) return source;
  const at = source.indexOf(snippet);
  if (at < 0 || at + snippet.length <= limit) return source.slice(0, limit) + '…';
  const start = Math.max(0, Math.min(at - 80, source.length - limit));
  const nextBreak = source.indexOf(' ', start);
  const from = nextBreak >= start && nextBreak < at ? nextBreak + 1 : start;
  const excerpt = source.slice(from, from + limit);
  return (from ? '…' : '') + excerpt + (from + limit < source.length ? '…' : '');
}
