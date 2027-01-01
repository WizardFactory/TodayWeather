export function integer(value: number, max: number): number {
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error('Invalid service limit');
  return value;
}

export function minuteBudget(limit: number) {
  const windows = new Map<string, { until: number; count: number }>();
  return (key: string) => {
    const now = performance.now();
    let window = windows.get(key);
    if (!window || window.until <= now) {
      for (const [caller, entry] of windows) if (entry.until <= now) windows.delete(caller);
      if (windows.size >= 1024) return false;
      window = { until: now + 60_000, count: 0 };
      windows.set(key, window);
    }
    if (window.count >= limit) return false;
    window.count++;
    return true;
  };
}

export async function withDeadline<T>(signal: AbortSignal, work: () => T | Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let cancel: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([Promise.resolve().then(() => { signal.throwIfAborted(); return work(); }), aborted]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export class HttpFailure extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

export async function readJson(request: Request, maxBytes: number, signal: AbortSignal): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '') ||
    !/^(?:identity)?$/i.test(request.headers.get('content-encoding') ?? '')) {
    throw new HttpFailure(415, 'unsupported_media_type');
  }
  if (Number(request.headers.get('content-length')) > maxBytes) throw new HttpFailure(413, 'body_too_large');
  if (!request.body) throw new HttpFailure(400, 'invalid_json');
  const reader = request.body.getReader();
  const data = new Uint8Array(maxBytes);
  let bytes = 0;
  let complete = false;
  try {
    while (!complete) {
      const chunk = await withDeadline(signal, () => reader.read());
      complete = chunk.done;
      if (chunk.done) break;
      if (bytes + chunk.value.byteLength > maxBytes) throw new HttpFailure(413, 'body_too_large');
      data.set(chunk.value, bytes);
      bytes += chunk.value.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, bytes))) as unknown;
  } catch (error) {
    if (error instanceof HttpFailure || signal.aborted) throw error;
    throw new HttpFailure(400, 'invalid_json');
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
