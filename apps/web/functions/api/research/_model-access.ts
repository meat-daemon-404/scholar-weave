import { safeFetch } from './_shared';

// Some gateways use HTTP 429 for model permissions. Never return any upstream
// diagnostic or wait indefinitely for a stalled error body.
export async function modelDenied(response: Response) {
  if (response.status !== 429 || !response.body) return false;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const timer = setTimeout(() => {
    void reader.cancel().catch(() => undefined);
  }, 1200);
  try {
    while (text.length < 4096) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value.subarray(0, 4096), { stream: true });
      if (/user has no access to this model\b|无权(?:使用|访问)(?:此|该)模型/i.test(text))
        return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => undefined);
  }
}

const WX = 'https://chatapi.weixin.qq.com/openai/v1';
const PRIMARY = 'Deepseek-v4-flash';
const BACKUP = 'GLM-5.2';
let verifiedUntil = 0;
let deniedUntil = 0;

// Restrict failover to the two project models on the same shared endpoint.
// Never retry quota limits, BYOK, cancellations or a partially streamed turn.
export async function requestModel(
  url: string,
  key: string,
  name: string,
  shared: boolean,
  send: (model: string) => Promise<Response>,
  signal?: AbortSignal,
  probe = false,
) {
  const eligible = shared && url === WX && name === PRIMARY;
  if (eligible && deniedUntil > Date.now()) return { model: name, denial: 'both_denied' };
  // Check primary recovery even during a cached failover.
  const model = eligible && !probe && verifiedUntil > Date.now() ? BACKUP : name;
  const response = await send(model);
  if (!(await modelDenied(response))) {
    if (eligible && probe && response.ok) verifiedUntil = 0;
    return { response, model };
  }
  if (!eligible || model === BACKUP || signal?.aborted) {
    if (eligible && model === BACKUP) verifiedUntil = 0;
    return { model, denial: 'model_access' };
  }
  // A synthetic connectivity check never contains evidence. Only repeat the
  // actual request when this same provider has confirmed a nonempty response.
  const test = await safeFetch(url + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model: BACKUP,
      stream: false,
      max_tokens: 128,
      temperature: 0,
      thinking: { type: 'disabled' },
      messages: [{ role: 'user', content: 'Reply with OK.' }],
    }),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(8000)])
      : AbortSignal.timeout(8000),
  });
  if (await modelDenied(test)) {
    deniedUntil = Date.now() + 60000;
    return { model: BACKUP, denial: 'both_denied' };
  }
  if (!test.ok) return { response: test, model: BACKUP };
  const result = (await test.json().catch(() => null)) as {
    choices?: { message?: { content?: string } }[];
  } | null;
  const text = result?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) return { model: BACKUP, denial: 'empty_probe' };
  verifiedUntil = Date.now() + 300000;
  if (probe || !signal) return { model: BACKUP, response: Response.json(result) };
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const retry = await send(BACKUP);
  if (await modelDenied(retry)) {
    verifiedUntil = 0;
    return { model: BACKUP, denial: 'model_access' };
  }
  return { response: retry, model: BACKUP };
}
