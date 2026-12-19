import { architectureValues } from './architecture-fields';
// Compare typed values before generic number matching. Do not let another
// field containing the same number (e.g. 16 chips vs 16 devices) satisfy it.
type Binding = { key: string; value: string };
function optimizer(text: string, source: boolean): Binding[] {
  const normalized = text
    .replace(/[₁₂]/g, (c) => (c === '₁' ? '1' : '2'))
    .replace(
      /⁻([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g,
      (_, exp: string) => '^-' + Array.from(exp, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)).join(''),
    )
    .replace(/[−﹣－]/g, '-');
  const out: Binding[] = [];
  for (const m of normalized.matchAll(
    /(β\s*[12]|ϵ|ε|beta[_ ]?[12]|epsilon)\s*(?:为|是|=|:|：|is)\s*(10\s*\^?\s*-\s*\d+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?![\d%％]|\.\d)/gi,
  )) {
    const key = m[1]!.match(/[12]/)?.[0] ?? 'eps';
    const value = m[2]!.replace(/\s/g, '');
    // Only PDF extraction may flatten a raised exponent to "10 − 9".
    out.push({ key, value: value.replace(source ? /^10\^?-/ : /^10\^-/, '1e-') });
  }
  return out;
}
function expandFamily(text: string) {
  const heading = text.match(/^\s*BERT\s*(?:附录)?\s*[：:]\s*(?=(?:BASE|LARGE)\b)/i);
  if (!heading) return text;
  return text.slice(heading[0].length).replace(/(^|[；;])\s*(BASE|LARGE)\b/gi, '$1BERT $2');
}
function normalizeLabels(text: string) {
  return text.replace(
    /\b(Cloud TPUs?|TPU chips?)\s*(?:数量|总数)\s*[:：=为]\s*(\d+)\s*(?:个|台|颗)?/gi,
    '$2 $1',
  );
}
function hardware(text: string, phase?: 'training' | 'pretraining'): Binding[] {
  const out: Binding[] = [];
  const compact = normalizeLabels(text).replace(/\s+/g, ' ');
  for (const clause of compact.split(/(?<=[。.；;])\s*|[，,]\s*(?=BERT)/i)) {
    const variant = clause.match(
      /\bBERT\s*[-_]?\s*(BASE|LARGE)\b|\bBERT was performed (LARGE|BASE)\b/i,
    );
    const role = (variant?.[1] ?? variant?.[2] ?? '').toLowerCase();
    // Qualifiers must be supported by the device statement for this variant.
    // Some PDFs move LARGE after "was performed" and break "pre-training"
    // over a line. The following "Each pre-training ..." applies to both.
    if (phase) {
      const statement = clause.match(/\b(pre[- ]?)?training of BERT\b/i);
      if (!statement || !role || /\b(?:not|never|no)\b/i.test(clause)) continue;
      if (
        phase === 'pretraining' &&
        !statement[1] &&
        !/\bEach pre-?\s*training took\b/i.test(compact)
      )
        continue;
    }
    for (const m of clause.matchAll(
      /(?<![\w.-])(\d+)\s*(?:台|个|块|颗|张)?\s*(?:Pod 配置的\s*)?(Cloud\s+)?TPUs?\b(\s+chips?\b|芯片)?/gi,
    )) {
      const kind = m[3] ? 'chips' : m[2] ? 'cloud' : 'tpu';
      out.push({ key: role + ':' + kind, value: m[1]! });
    }
  }
  return out;
}
export function checkScientificBinding(line: string, sources: string[]) {
  const statement = line
    .replace(/\*\*/g, '')
    .replace(/\[E\d+\]/gi, '')
    .trim();
  // Single-digit counts are meaningful here even without a physical unit.
  // Do not let the encoder count and attention-head count trade places.
  const dimension = statement.match(
    /^[-•]?\s*(?:Transformer\s*(?:[（(]?base[）)]?)?\s*[:：]?\s*)?(编码器层数|(?:编码器)?(?:自)?注意力头数)\s*([Nh])?\s*(?:为|=|[:：])\s*(\d{1,3})\s*(?:层|个)?\s*[。.]?$/i,
  );
  if (dimension) {
    const field = dimension[1]!.endsWith('层数') ? '编码器层数' : '注意力头数';
    const value = dimension[3]!;
    const match =
      (!dimension[2] || dimension[2].toLowerCase() === (field === '编码器层数' ? 'n' : 'h')) &&
      sources.some((source) =>
        architectureValues(source).some((f) => !f.model && f.field === field && f.value === value),
      );
    return { match, values: [value], atomic: false };
  }
  const config = statement.match(
    /^[-•]?\s*([A-Za-z][\w-]{1,32})[ _-]+(BASE|LARGE)\s*[:：]?\s*(编码器层数|层数|(?:编码器)?(?:自)?注意力头数)\s*([LA])?\s*(?:为|=|[:：])\s*(\d{1,3})\s*[。.]?$/i,
  );
  if (config) {
    const model = (config[1] + ' ' + config[2]).toLowerCase();
    const depth = config[3]!.endsWith('层数');
    const value = config[5]!;
    const match =
      (!config[4] || config[4].toUpperCase() === (depth ? 'L' : 'A')) &&
      sources.some((source) =>
        architectureValues(source).some(
          (f) =>
            f.model === model &&
            f.field === (depth ? '编码器层数' : '注意力头数') &&
            f.value === value,
        ),
      );
    return { match, values: [value], atomic: true };
  }
  line = expandFamily(line);
  // A translated reading and its trailing verbatim quote are two checks.
  // Do not let a correct literal mask a swapped chip count in the reading.
  const attached = line.match(
    /^\s*(BERT\s*[-_]?\s*(?:BASE|LARGE)\b[^“”"[\]]+?)(?:[,，；;]\s*(?:原文|原句|引文)\s*[:：]?|(?<=训练)[:：])\s*[“"]([^“”"[\]]{12,})[”"]\s*\[E\d+\]\s*[。.]?\s*$/i,
  );
  if (attached) line = attached[1]!;
  const optimizerFields = optimizer(line, false);
  const devices = hardware(line);
  const requested = [...optimizerFields, ...devices];
  if (!requested.length) return;
  const match = sources.some((s) => {
    const phase = /预训练(?:使用|采用)|进行预训练/.test(line)
      ? 'pretraining'
      : /进行训练/.test(line)
        ? 'training'
        : undefined;
    if (attached) {
      const original = s
        .replace(/\s+/g, ' ')
        .replace(/\bBERT was performed (BASE|LARGE) on\b/g, 'BERT $1 was performed on');
      const quote = attached[2]!.trim().replace(/\s+/g, ' ');
      const quoted = hardware(quote);
      if (
        !original.includes(quote) ||
        !devices.length ||
        !devices.every((d) => quoted.some((q) => q.key === d.key && q.value === d.value))
      )
        return false;
      if (/\bPod configuration\b/i.test(line) && !/\bPod configuration\b/i.test(quote))
        return false;
    }
    const facts = [...optimizer(s, true), ...hardware(s, phase)];
    if (optimizerFields.length && /\bAdam\b/i.test(line) && !/\bAdam\b/i.test(s)) return false;
    return requested.every((b) =>
      facts.some(
        (f) =>
          f.value === b.value &&
          (f.key === b.key || (b.key.startsWith(':') && f.key.endsWith(b.key))),
      ),
    );
  });
  // Only fully parsed atomic fields may bypass free-form anchor proximity.
  // Any extra qualifier/number must also pass the normal verifier.
  const clean = normalizeLabels(line)
    .replace(/\bPod configuration\b/gi, (m) => (attached ? '' : m))
    .replace(/\[E\d+\]/gi, '')
    .replace(/\*\*/g, '')
    // Remove only a dimensionless field annotation. Adam still has to
    // occur in this source, and the key/value check runs before this step.
    .replace(
      /[（(]\s*(?:(?:Adam\s*)?(?:优化器)?超?参数\s*[,，、]?\s*)?(?:无量纲|dimensionless)\s*[）)](?=\s*[.。]?\s*$)/i,
      '',
    )
    .trim();
  // Repeated verbatim fields can be separated by punctuation in prose.
  // Require a fully consumed label/value grammar and one explicit subject.
  const deviceList =
    devices.length > 0 &&
    clean.split(/[；;]/).every(
      (clean) =>
        clean.match(/\bBERT\s*[-_]?\s*(?:BASE|LARGE)\b/gi)?.length === 1 &&
        !clean
          .replace(/^[-•]\s+/, '')
          .replace(/\bBERT\s*[-_]?\s*(?:BASE|LARGE)\b/i, '')
          .replace(
            /\d+\s*(?:台|个|块|颗|张)?\s*(?:Pod 配置的\s*)?(?:Cloud\s+)?TPUs?\b(?:\s+chips?\b|芯片)?/gi,
            '',
          )
          .replace(
            /\bin Pod configuration\b|\btotal\b|Pod 配置|训练设备|预?训练(?:使用|采用)|进行预?训练|使用|采用|总计|共|为|[｜|（）()，,。.“”":：\s]/gi,
            '',
          ),
    );
  // Accept a joined hardware comparison only when the complete list has
  // explicit subjects and every quoted segment also occurs in this source.
  const paired = clean.match(/^(?:BERT[:：]\s*)?(.+?)；原文[:：]\s*“([^”]+)”$/i);
  const quotedFields =
    !!paired &&
    paired[1]!
      .split(/[，,]\s*(?=BERT)/i)
      .every((part) =>
        /^BERT\s+(?:BASE|LARGE)\s*的训练在\s*\d+\s*个\s*Cloud TPUs?（(?:Pod 配置，)?合计\s*\d+\s*个\s*TPU chips）上进行$/i.test(
          part,
        ),
      ) &&
    sources.some((s) => {
      const pdf = s
        .replace(/\s+/g, ' ')
        .replace(/\bBERT was performed (BASE|LARGE) on\b/g, 'BERT $1 was performed on');
      return paired[2]!
        .split(/\s*…\s*/)
        .every((piece) => piece.length >= 20 && pdf.includes(piece));
    });
  const atomic =
    deviceList ||
    quotedFields ||
    /^(?:[-•]\s*)?(?:Adam\s*(?:的)?\s*)?(?:β\s*[12₁₂]|ϵ|ε|beta[_ ]?[12]|epsilon)\s*(?:为|是|=|:|：|is)\s*(?:10(?:\^[-−]\d+|⁻[⁰¹²³⁴⁵⁶⁷⁸⁹]+)|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*[。.]?$/i.test(
      clean,
    ) ||
    /^(?:[-•]\s*)?BERT\s*[-_]?\s*(?:BASE|LARGE)\s*(?:使用|采用|used)\s*\d+\s*(?:台|块|个)?\s*(?:Pod 配置的\s*)?(?:Cloud\s+)?TPUs?(?:\s+chips?)?(?:\s*[（(]共?\s*\d+\s*个?\s*TPU chips[）)])?\s*[。.]?$/i.test(
      clean,
    );
  return { match, atomic, values: requested.map((r) => r.value) };
}
