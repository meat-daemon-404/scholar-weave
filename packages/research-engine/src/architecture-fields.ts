// Read only explicit settings. "N" in the decoder paragraph does not
// establish the depth of the encoder. Keep the literal PDF line for jumps.
export type ArchitectureField = '编码器层数' | '注意力头数';
export function architectureValues(text: string) {
  const result: { field: ArchitectureField; value: string; model: string; snippet: string }[] = [];
  const push = (field: ArchitectureField, value: string, at: number, model = '') => {
    const snippet = text
      .slice(text.lastIndexOf('\n', at) + 1)
      .split('\n')[0]!
      .trim();
    result.push({ field, value, model: model.toLowerCase(), snippet });
  };
  for (const m of text.matchAll(
    /\b([A-Z][\w-]{1,32})[ _-]+(BASE|LARGE)\s*\(\s*L\s*=\s*(\d+)\s*,\s*H\s*=\s*\d+\s*,\s*A\s*=\s*(\d+)\b/gi,
  )) {
    const model = m[1] + ' ' + m[2];
    push('编码器层数', m[3]!, m.index + m[0].indexOf('=') + 1, model);
    push('注意力头数', m[4]!, m.index + m[0].lastIndexOf('=') + 1, model);
  }
  for (const m of text.matchAll(
    /(?:\bencoder\b(?![^.!?。]{0,70}\bdecoder\b)[^.!?。\d]{0,72}?|编码器[^\d。]{0,14})(\d{1,3})\s*(?:(?:identical|transformer)\s+)?(?:layers?\b|层)/gi,
  )) {
    if (!/\b(?:not|without|fewer|more|than|at least)\b|未|不含/i.test(m[0]))
      push('编码器层数', m[1]!, m.index + m[0].indexOf(m[1]!));
  }
  for (const m of text.matchAll(
    /(?:\b[hH]\s*=\s*)?(\d{1,3})\s*(?:(?:parallel\s+)?(?:self[- ]?)?attention\s+(?:heads?\b|layers?,?\s+or\s+heads?\b)|个?(?:自)?注意力头)/gi,
  )) {
    if (
      !/(?:not|without|decoder|at least|more than|解码器)[^.!?。\d]{0,36}$/i.test(
        text.slice(Math.max(0, m.index - 48), m.index),
      )
    )
      push('注意力头数', m[1]!, m.index + m[0].indexOf(m[1]!));
  }
  return result;
}
