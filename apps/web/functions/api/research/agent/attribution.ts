// Keep quoted translation payloads and ordinary conversation out of the
// numerical review path. The user's question is never proof of a cause.
export function needsAttributionCheck(goal: string, hasEvidence: boolean) {
  return (
    !/^\s*\[\s*\{/.test(goal) &&
    (hasEvidence ||
      /分歧|差异|差距|矛盾|冲突|准确率|延迟|原因|归因|造成|导致|为何|说明|推断|据此|[\d.]\s*[%％]|accuracy|discrepanc|difference|caus(?:e|al)|why\b/i.test(
        goal,
      ))
  );
}

// For two comparable readings without a cited source, separate the
// calculation from the evidence limit. Do not ask for a cause to be named.
export function attributionInstruction(goal: string, hasEvidence: boolean) {
  const readings = goal.match(/\d+(?:\.\d+)?/g);
  const units = [...goal.matchAll(/\d\s*(%|％|毫秒|秒|分钟|小时|ms\b|s\b|BLEU\b)/gi)];
  const differenceOnly =
    !hasEvidence &&
    readings?.length === 2 &&
    units.length === 2 &&
    units[0]![1] === units[1]![1] &&
    /差多少|相差|差值|差几/.test(goal) &&
    /归因|造成|导致|因为|原因|所致/.test(goal) &&
    !/英文|英语|English|相对变化|倍数|增长率|换算|分别计算/i.test(goal);
  const guidance = hasEvidence
    ? baseGuidance + '若原文明确解释了原因，请逐字引用完整因果句并紧跟对应 [E编号]。'
    : baseGuidance + '本题没有编号引文。不得编造证据编号。';
  return differenceOnly
    ? '对于只有读数、没有因果证据的差值与归因问题，严格按两行作答。第一行只给两项读数的减法、结果和单位。第二行原样输出「现有材料无法确定原因。」不要复述问题中的备选原因，也不要解释每种猜测。' +
        guidance
    : guidance;
}

const baseGuidance =
  '仅根据所给材料回答。仅回答所问内容，不额外列出背景数字。需要计算时先用独立一句给出可复算的结果和单位。不主动添加原因或推测。仅当用户问及原因且没有直接证据时另起一句，只说“现有材料无法确定原因。”，不加标题，不重复假设，不列举可能原因，不揣测哪处写错。百分率相减的绝对差用“个百分点”表示。问题中的猜测、数字同现和单纯相关性都不是因果证据。';

const inference =
  /(?:可能(?:是|与|因|由|为|存在|来自|出自|受|涉|采用|使用|误|把|将|有|在|的原)|或许|大概|疑似|推测|猜测|很可能|大概率|不排除|或因|或由|或为|或是|归因|源[自于]|缘于|造成|导致|引起|所致|因为|由于|取决于|解释为|说明了?[^。]{0,15}(?:错误|有误)|(?:原因|成因|诱因)(?:可能|或许)?(?:是|在于|为|包括|如下|有|[:：])|四舍五入|舍入误差|统计口径不同|笔误|录入错误|\b(?:may (?:be|reflect|result|arise|stem)|might|could (?:be|reflect|result|arise|stem)|possibly|likely|probably|presumably|because|caused by|due to|attribut\w+ to|result\w* from|explained by|rounding|typo|leads? to|causes? (?:of|the|this)|(?:possible|potential|likely) (?:explanations?|reasons?|causes?)|reasons? (?:is|are))\b)/i;
// Strip presentation only for classification. Never remove references from
// what the user sees or from the separate numeric / citation checks.
function refusal(line: string, goal: string) {
  const text = line
    .replace(/\*\*|__/g, '')
    .replace(/\s*\[E\d+\]/gi, '')
    .trim()
    .replace(
      /^(?:[-•]\s*)?(?:归因(?:判断|分析)?|原因(?:分析)?|证据边界|结论|因果关系)\s*[:：]\s*/,
      '',
    )
    .replace(/[.。！!]$/, '')
    .trim();
  // A stated measurement can precede the denial. It must still go through
  // ordinary evidence checks and must not contain a second explanation.
  const parts = text.split(/[，,；;]\s*/);
  if (
    parts.length > 1 &&
    /^(?:相?差(?:值)?|两者相差|差异)(?:为|是)?\s*\d+(?:\.\d+)?\s*(?:个百分点|毫秒|秒|%|ms|BLEU)$/i.test(
      parts[0]!,
    )
  )
    parts.shift();
  const clause = parts.join('，');
  const normalized = clause
    .replace(/^(?:现有材料)?(?:无法|不能)确定原因，\s*/, '')
    .replace(
      /^(?:仅凭|根据|依据|从)?(?:上述|当前|现有|所给|已有|这些|该|这两个|这两项|这两条|仅有)?(?:读数|引文|材料|数据|数字|证据|信息|原文|节选|片段)(?:中|来看|不足(?!以))?[，\s]*/,
      '',
    );
  if (
    /^(?:尚|仍|暂)?(?:无法|不能|尚不能|未能|难以|不足以)(?:据此|直接)?(?:进行归因|归因|(?:确定|解释|判断|推断|得出)(?:具体|差异的|差异|分歧的|造成差异的)?(?:原因|成因|归因|因果关系))$/.test(
      normalized,
    )
  )
    return true;
  // Only allow an explicit refusal about a factor from this very question.
  // Reject continuations, extra hypotheses, double negatives and new factors.
  const zh = normalized.match(
    /^(?:尚|仍|暂)?(?:无法|不能|未能|不足以|不支持|没有证据|无证据)(?:仅凭(?:这些|上述|现有)?(?:材料|读数|数据|数字)|据此|直接|仅据此)?(?:将|把)?(?:该|此|这一|上述|该项)?(?:差异|差距|分歧|结果|分数|得分|变化|差值)?(?:断定|判定|认定|确定|说明|证明|认为|推断|判断|归因于|归因给)(?:该|此|这一)?(?:差异|差距|分歧|结果|分数|得分|变化|差值)?(?:一定是|是否|是|为)?(?:由|因为|因|归因于)?([^，,。;；:：!！?？\n]{2,50}?)(?:造成|引起|导致|所致)?(?:的)?$/,
  )?.[1];
  const en = clause.match(
    /^(?:the |this )?(?:gap|difference|discrepancy|score|result) (?:cannot|can not|can't) be (?:directly )?attributed to ([a-z0-9 -]{2,60})$/i,
  )?.[1];
  const factor = (zh ?? en)?.trim().toLowerCase();
  return (
    !!factor &&
    !/但|而是|实际|可能|仍然|就是|并非|并不|不排除|不是|\b(?:but|however|instead|because|actually|not)\b/i.test(
      factor,
    ) &&
    goal.toLowerCase().includes(factor)
  );
}
function plain(s: string) {
  return s
    .replace(/\[E\d+\]/gi, '')
    .replace(/[*“”"「」\s]/g, '')
    .replace(/[.。]+$/, '');
}
function explicitSource(line: string, fragments: readonly { text: string }[]) {
  const claim = plain(line);
  if (!claim || /[?？]/.test(line)) return false;
  return [...line.matchAll(/\[E(\d+)\]/gi)].some((m) => {
    const source = fragments[Number(m[1]) - 1];
    return source?.text.split(/(?<=[。！？])|(?<=[.!?])\s+|\n+/).some((s) => plain(s) === claim);
  });
}

// Format only an explicit standalone subtraction with the same two
// percentages in the question. Never infer a unit from a bare result.
function formatDifference(line: string, goal: string) {
  if (!/差多少|相差|差值|差几/.test(goal) || /相对|增幅|增长率|倍数/.test(goal)) return line;
  const amounts = [...goal.matchAll(/(?<![\d.+-])(\d{1,3}(?:\.\d{1,6})?)\s*[%％]/g)].map(
    (m) => m[1],
  );
  if (amounts.length !== 2) return line;
  const equation =
    /^(\s*)(\d{1,3}(?:\.\d{1,6})?)\s*[%％]\s*[−-]\s*(\d{1,3}(?:\.\d{1,6})?)\s*[%％]\s*=\s*(\d{1,3}(?:\.\d{1,6})?)\s*[%％]([。.]?\s*)$/;
  return line.replace(equation, (original, start, x, y, gap, end) => {
    if (
      ![x, y].every((n) => amounts.includes(n)) ||
      x === y ||
      Math.abs(Number(x) - Number(y) - Number(gap)) > 1e-9
    )
      return original;
    return start + x + '% 与 ' + y + '% 相差 ' + gap + ' 个百分点' + end;
  });
}

// A token boundary can split "可能因为" or a citation. Hold only the current
// sentence; never publish an explanation and then try to retract it.
export function attributionFilter(
  fragments: readonly { text: string }[],
  goal: string,
  send: (text: string, blocked?: boolean) => void,
) {
  let pending = '';
  let heading = '';
  let warned = false;
  let list = false;
  function publishFinding(line: string) {
    // [E#] is reserved for supplied evidence. Keep the text and
    // visibly flag dangling IDs rather than inventing a source.
    send(
      fragments.length
        ? line
        : formatDifference(line, goal).replace(/(?:\[E\d+\])+/gi, '【无对应引文】'),
    );
  }
  function check(line: string) {
    // A Markdown section label on its own line has no verdict. Classify it
    // with the next non-empty line, including when SSE splits the heading.
    if (
      !list &&
      !heading &&
      /^\s*(?:\*\*|__)?(?:原因|归因|归因分析)(?:\*\*|__)?\s*[:：]\s*$/.test(line)
    ) {
      heading = line;
      return;
    }
    if (heading) {
      if (!line.trim()) {
        heading += line;
        return;
      }
      line = heading + line;
      heading = '';
    }
    const stripped = line.trim();
    if (!stripped) {
      send(line);
      return;
    }
    if (
      !list &&
      ((!inference.test(stripped) &&
        !/^(?:\*\*|__)?(?:原因|归因|归因分析)(?:\*\*|__)?\s*[:：]/.test(stripped)) ||
        refusal(stripped, goal) ||
        explicitSource(stripped, fragments))
    ) {
      publishFinding(line);
      return;
    }
    // Preserve a separately stated numerical finding even if an unjustified
    // explanation follows on the same line. Never reuse a citation after it.
    // A score may follow its metric ("BLEU 为 28.4") or precede it.
    // Keep a separate, cited clause only. Never borrow the cause's [E].
    const score = stripped.match(
      /^([^，,；;]{0,180}?(?:BLEU\s*(?:分数|得分|score)?\s*(?:为|是|达到|of|is|[=:：])?\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*BLEU)(?:\s*\[E\d+\])+)\s*[，,；;]/i,
    )?.[1];
    const fact =
      score ??
      stripped.match(
        /^(.{1,200}?(?:\d+(?:\.\d+)?\s*(?:个百分点|毫秒|秒|%|ms|percentage points?))(?:\s*\[E\d+\])*)[，,；;]\s*/i,
      )?.[1];
    if (!list && fact && !inference.test(fact)) publishFinding(fact + '。');
    if (
      /[:：]\s*\**$/.test(stripped) ||
      /(?:如下|原因|成因|explanations?|reasons?|causes?)\s*\**$/i.test(stripped)
    )
      list = true;
    if (!warned) send('【证据检查】不能单凭读数确定原因。已隐藏缺少直接依据的归因。', true);
    warned = true;
  }
  return (part: string, flush = false) => {
    pending += part;
    // Keep a trailing boundary until the following piece arrives: a
    // closing quote and a reference may each be a separate SSE event.
    if (!flush && !/[。！？!?.\n]/.test(pending)) return;
    const sentences = pending.split(/(?<=[。！？!?\n])(?=[^\s”"」[])|(?<=[。！？!?.]\s)(?=[^\s[])/);
    pending = sentences.pop()!;
    for (const sentence of sentences) check(sentence);
    if (flush && pending) {
      check(pending);
      pending = '';
    }
    if (flush && heading && !warned) send('【证据检查】未提供可核对的原因。', true);
  };
}
