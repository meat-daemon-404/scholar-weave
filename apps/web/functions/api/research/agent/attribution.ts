// Keep quoted translation payloads and ordinary conversation out of the
// numerical review path. The user's question is never proof of a cause.
export function needsAttributionCheck(goal: string, hasEvidence: boolean) {
  return (
    !/^\s*\[\s*\{/.test(goal) &&
    (hasEvidence ||
      /分歧|差异|差距|矛盾|冲突|准确率|延迟|原因|归因|为何|说明|推断|据此|[\d.]\s*[%％]|accuracy|discrepanc|difference|caus(?:e|al)|why\b/i.test(
        goal,
      ))
  );
}

export const attributionInstruction =
  '仅根据所给材料回答。仅回答所问内容，不额外列出背景数字。需要计算时先用独立一句给出可复算的结果和单位。不主动添加原因或推测。仅当用户问及原因且没有直接证据时另起一句，只说“现有材料无法确定原因”，不列举可能原因，不揣测哪处写错。若原文明确解释了原因，请逐字引用完整因果句并紧跟对应 [E编号]。问题中的猜测、数字同现和单纯相关性都不是因果证据。';

const inference =
  /(?:可能(?:是|与|因|由|为|存在|来自|出自|受|涉|采用|使用|误|把|将|有|在|的原)|或许|大概|疑似|推测|猜测|很可能|大概率|不排除|或因|或由|或为|或是|归因|源[自于]|缘于|造成|导致|引起|所致|因为|由于|取决于|解释为|说明了?[^。]{0,15}(?:错误|有误)|(?:原因|成因|诱因)(?:可能|或许)?(?:是|在于|为|包括|如下|有|[:：])|四舍五入|舍入误差|统计口径不同|笔误|录入错误|\b(?:may (?:be|reflect|result|arise|stem)|might|could (?:be|reflect|result|arise|stem)|possibly|likely|probably|presumably|because|caused by|due to|attribut\w+ to|result\w* from|explained by|rounding|typo|leads? to|causes? (?:of|the|this)|(?:possible|potential|likely) (?:explanations?|reasons?|causes?)|reasons? (?:is|are))\b)/i;
// Do not treat an explicit refusal to infer a cause as an assertion.
// A denial may repeat the proposed cause verbatim, but cannot introduce
// an alternative or turn the user's premise into proof.
function deniesPremise(line: string, goal: string) {
  const object = line.match(
    /^(?:仅凭(?:现有|这些|所给)?(?:数字|材料|数据|证据|读数)[，,]?)?(?:现有材料|这些数据|该差异|这)?(?:尚)?(?:无法|不能|不足以)(?:据此|直接)?(?:将(?:该|此)?差异)?(?:断定|认定|确定|推断|判断|归因于|归因给)(?:是|是否|为)?(?:由|因为)?([^，,。;；!！?？\n]{2,40}?)(?:造成|引起|导致|所致)?(?:的)?[。.!！]?$/,
  )?.[1];
  return !!object && !/但|而是|实际|可能|仍然|就是/.test(object) && goal.includes(object);
}
const uncertain =
  /^(?:(?:仅有读数|证据不足|仅凭上述材料)[，,]\s*)?(?:无法|不能|尚不能|未能|难以|不足以)(?:直接)?(?:确定原因|解释原因|归因|进行归因|判断具体原因|确定差异的原因)[。.!！]?$/;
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

// A token boundary can split "可能因为" or a citation. Hold only the current
// sentence; never publish an explanation and then try to retract it.
export function attributionFilter(
  fragments: readonly { text: string }[],
  goal: string,
  send: (text: string, blocked?: boolean) => void,
) {
  let pending = '';
  let warned = false;
  let list = false;
  function check(line: string) {
    const stripped = line.trim();
    if (!stripped) {
      send(line);
      return;
    }
    if (
      !list &&
      (!inference.test(stripped) ||
        uncertain.test(stripped) ||
        deniesPremise(stripped, goal) ||
        explicitSource(stripped, fragments))
    ) {
      send(line);
      return;
    }
    // Preserve a separately stated numerical finding even if an unjustified
    // explanation follows on the same line. Never reuse a citation after it.
    const fact = stripped.match(
      /^(.{1,200}?(?:\d+(?:\.\d+)?\s*(?:个百分点|毫秒|秒|%|ms|percentage points?))(?:\s*\[E\d+\])*)[，,；;]\s*/i,
    )?.[1];
    if (!list && fact && !inference.test(fact)) send(fact + '。');
    if (
      /[:：]\s*\**$/.test(stripped) ||
      /(?:如下|原因|成因|explanations?|reasons?|causes?)\s*\**$/i.test(stripped)
    )
      list = true;
    if (!warned) send('【证据检查】已隐藏缺少直接依据的归因，原因待核对。', true);
    warned = true;
  }
  return (part: string, flush = false) => {
    pending += part;
    // Keep a trailing boundary until the following piece arrives: a
    // closing quote and a reference may each be a separate SSE event.
    if (!flush && !/[。！？!?.\n]/.test(pending)) return;
    const sentences = pending.split(/(?<=[。！？!?\n])(?=[^\s”"」[])|(?<=\.\s)(?=[^\s[])/);
    pending = sentences.pop()!;
    for (const sentence of sentences) check(sentence);
    if (flush && pending) {
      check(pending);
      pending = '';
    }
  };
}
