// Typed HTTP client with exponential backoff retry on 5xx

const MAX_RETRIES = 3;
const BASE_DELAY_MS = 2000;

export class FlyPushError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "FlyPushError";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export class HttpClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string
  ) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let lastError: FlyPushError | undefined;
    for (let i = 0; i < MAX_RETRIES; i++) {
      if (i > 0) await sleep(BASE_DELAY_MS * 2 ** (i - 1));

      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: body != null ? JSON.stringify(body) : undefined,
      });

      if (res.ok) return res.json() as Promise<T>;

      let errorBody: { error?: { code?: string; message?: string } } = {};
      try { errorBody = await res.json() as typeof errorBody; } catch { /* ignore */ }

      const err = new FlyPushError(
        res.status,
        errorBody.error?.code ?? "UNKNOWN_ERROR",
        errorBody.error?.message ?? `HTTP ${res.status}`
      );
      if (res.status < 500) throw err;
      lastError = err;
    }
    throw lastError!;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }

  post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("POST", path, body);
  }

  put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("PUT", path, body);
  }

  delete(path: string): Promise<void> {
    return this.request<void>("DELETE", path);
  }
}
