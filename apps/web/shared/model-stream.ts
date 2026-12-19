// Shared channel only. The browser allows a small margin for the edge to
// report a timeout and discard an incomplete draft before closing the pipe.
export const EVIDENCE_OPEN_MS = 48_000;
export const SYNTHESIS_OPEN_MS = 40_000;
export const CLIENT_GRACE_MS = 5_000;

// The provider and our agent both use one JSON object per data line. A bad
// frame could be a dropped negation or decimal point, not a keepalive.
export class IncompleteStream extends Error {
  constructor() {
    super('模型输出中断，已丢弃不完整草稿。');
  }
}

const maxLineLength = 256 * 1024;

export async function* modelData(body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  let pending = '';
  try {
    signal?.throwIfAborted();
    while (true) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) return;
      try {
        pending += decoder.decode(value, { stream: true });
      } catch {
        throw new IncompleteStream();
      }
      const lines = pending.split(/[\r\n]/);
      pending = lines.pop()!;
      if (pending.length > maxLineLength) throw new IncompleteStream();
      for (const raw of lines) {
        signal?.throwIfAborted();
        if (raw.length > maxLineLength) throw new IncompleteStream();
        const line = raw.trim();
        if (/^event:\s*(?:error|failure|response\.failed)\s*$/i.test(line))
          throw new IncompleteStream();
        if (!line || line.startsWith(':') || /^(event|id|retry):/.test(line)) continue;
        if (!line.startsWith('data:')) throw new IncompleteStream();
        const data = line.slice(5).trim();
        if (data) yield data;
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

// HTTP Retry-After may be a delay in seconds or an absolute HTTP date.
export function retrySeconds(value: unknown): number | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  const seconds =
    typeof value === 'number'
      ? value
      : /^\d+$/.test(text)
        ? Number(text)
        : /GMT$/i.test(text)
          ? (Date.parse(text) - Date.now()) / 1000
          : NaN;
  return Number.isFinite(seconds) ? Math.min(86400, Math.max(0, Math.ceil(seconds))) : undefined;
}
