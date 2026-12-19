import {
  IncompleteStream,
  modelData,
  retrySeconds,
  EVIDENCE_OPEN_MS,
  SYNTHESIS_OPEN_MS,
  CLIENT_GRACE_MS,
} from '../../shared/model-stream';

export interface ServiceIssue {
  label: string;
  until?: number;
}

export function issueFor(status: number, code?: unknown, retry?: unknown): ServiceIssue {
  if (code === 'model_access')
    return { label: '当前通道无此模型的使用权限，请切换已授权的模型或联系维护者' };
  const limited = status === 429 || code === 'provider_limit' || code === 'workspace_limit';
  const wait = retrySeconds(retry) ?? (limited ? 60 : 0);
  const label = limited
    ? code === 'workspace_limit'
      ? '共享通道请求过多'
      : '模型服务限流'
    : code === 'configuration' || status === 401 || status === 403
      ? '模型配置不可用，请检查连接设置'
      : status === 504 || code === 'timeout'
        ? '模型响应超时'
        : code === 'incomplete_stream'
          ? '模型输出中断，已丢弃不完整草稿'
          : status === 413
            ? '请求过长，请减少所选文献或缩短问题'
            : status === 0
              ? '网络连接中断'
              : '模型服务暂不可用';
  return { label, until: wait ? Date.now() + wait * 1000 : undefined };
}

export function explainIssue(issue: ServiceIssue) {
  const time = issue.until
    ? new Date(issue.until).toLocaleTimeString('zh-CN', { hour12: false })
    : '';
  return issue.label + (time ? '，' + time + ' 后可手动重试' : '') + '。';
}

interface AgentFrame {
  error?: string;
  retryAfter?: number;
  delta?: string;
  reasoning?: string;
  replace_draft?: boolean;
  attributionBlocked?: boolean;
  meta?: {
    mode: 'llm-grounded' | 'deterministic';
    model?: string;
    fallbackFrom?: string;
    providerReported?: boolean;
  };
  tool_event?: {
    name: string;
    status?: string;
    args?: unknown;
    observation?: string;
    ids?: number[];
  };
}

function parseFrame(data: string): AgentFrame {
  let event: AgentFrame;
  try {
    event = JSON.parse(data);
  } catch {
    throw new IncompleteStream();
  }
  if (!event || typeof event !== 'object') throw new IncompleteStream();
  const { error, delta, reasoning, replace_draft: replace, meta, tool_event: tool } = event;
  if (
    (error !== undefined && (typeof error !== 'string' || !error)) ||
    (delta !== undefined && typeof delta !== 'string') ||
    (reasoning !== undefined && typeof reasoning !== 'string') ||
    (event.attributionBlocked !== undefined && typeof event.attributionBlocked !== 'boolean') ||
    (replace !== undefined && typeof replace !== 'boolean') ||
    (meta !== undefined &&
      (!meta ||
        !['llm-grounded', 'deterministic'].includes(meta.mode) ||
        (meta.model !== undefined && typeof meta.model !== 'string') ||
        (meta.fallbackFrom !== undefined && typeof meta.fallbackFrom !== 'string') ||
        (meta.providerReported !== undefined && typeof meta.providerReported !== 'boolean'))) ||
    (tool !== undefined &&
      (!tool ||
        typeof tool.name !== 'string' ||
        !tool.name.trim() ||
        (tool.status !== undefined && typeof tool.status !== 'string') ||
        (tool.observation !== undefined && typeof tool.observation !== 'string') ||
        (tool.ids !== undefined &&
          (!Array.isArray(tool.ids) ||
            !tool.ids.every((id) => Number.isSafeInteger(id) && id > 0))))) ||
    (!error && !meta && !tool && !replace && delta === undefined && reasoning === undefined)
  )
    throw new IncompleteStream();
  return event;
}

export async function* agentFrames(body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  for await (const data of modelData(body, signal)) {
    if (data === '[DONE]') return;
    yield parseFrame(data);
  }
  throw new IncompleteStream();
}

// A new deadline for each request, restarted only by a substantive event.
// The caller's controller remains reusable for subsequent translation batches.
export function modelDeadline(
  parent?: AbortSignal,
  thinking = false,
  managedDeepSeek = false,
  evidence = false,
) {
  const controller = new AbortController();
  const cancel = () => controller.abort(parent?.reason);
  parent?.addEventListener('abort', cancel, { once: true });
  if (parent?.aborted) cancel();
  const timeout = () => controller.abort(new Error('模型响应超时，请稍后重试。'));
  const managedEvidence = managedDeepSeek && evidence;
  const startedAt = Date.now();
  let timer = setTimeout(
    timeout,
    managedEvidence
      ? EVIDENCE_OPEN_MS + CLIENT_GRACE_MS
      : thinking
        ? 45000
        : managedDeepSeek
          ? 38000
          : 30000,
  );
  return {
    signal: controller.signal,
    connected() {
      if (!managedEvidence) {
        this.progress();
        return;
      }
      // A gateway can return headers well before the first model token.
      clearTimeout(timer);
      timer = setTimeout(
        timeout,
        Math.max(25_000, EVIDENCE_OPEN_MS - (Date.now() - startedAt)) + CLIENT_GRACE_MS,
      );
    },
    progress(awaitingSynthesis = false) {
      clearTimeout(timer);
      timer = setTimeout(
        timeout,
        managedEvidence && awaitingSynthesis
          ? SYNTHESIS_OPEN_MS + CLIENT_GRACE_MS
          : thinking
            ? 45000
            : managedEvidence
              ? 25_000 + CLIENT_GRACE_MS
              : 25000,
      );
    },
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener('abort', cancel);
    },
  };
}
