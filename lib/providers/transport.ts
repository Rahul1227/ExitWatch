type Provider = "Solana RPC" | "CoinGecko" | "Jupiter";
type ErrorCode = "config" | "rate-limit" | "timeout" | "network" | "response";

export class ProviderError extends Error {
  constructor(readonly provider: Provider, readonly code: ErrorCode) {
    const reason = {
      config: "configuration is unavailable",
      "rate-limit": "request limit was reached",
      timeout: "request timed out",
      network: "could not be reached",
      response: "returned an unexpected response",
    }[code];
    super(`${provider} ${reason}.`);
    this.name = "ProviderError";
  }
}

type Budget = { nextAt: number; blockedUntil: number; pending: number };
const budgets = new Map<Provider, Budget>();
const pendingLimit = 12;
const attemptTimeoutMs = 4_000;
const requestTimeoutMs = 8_000;

function retryAfter(value: string | null, now: number) {
  if (value && /^\d+(?:\.\d+)?$/.test(value)) return now + 1_000 * Number(value);
  const parsed = value && Date.parse(value);
  return parsed && parsed > now ? parsed : now + 1_000;
}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function reserve(budget: Budget, provider: Provider, spacingMs: number, deadline: number) {
  for (;;) {
    const now = Date.now();
    if (now >= deadline) throw new ProviderError(provider, "timeout");
    const nextAt = Math.max(budget.nextAt, budget.blockedUntil);
    if (nextAt <= now) {
      budget.nextAt = now + spacingMs;
      return;
    }
    if (nextAt >= deadline) throw new ProviderError(provider, "rate-limit");
    await wait(nextAt - now);
  }
}

export async function requestJson(
  provider: Provider,
  url: string | URL,
  init: RequestInit,
  options: { spacingMs: number; deadline?: number; accept?: number[]; parse?: (text: string) => unknown },
): Promise<{ status: number; payload: unknown }> {
  const deadline = Math.min(options.deadline ?? Infinity, Date.now() + requestTimeoutMs);
  const budget = budgets.get(provider) ?? { nextAt: 0, blockedUntil: 0, pending: 0 };
  budgets.set(provider, budget);
  if (budget.pending >= pendingLimit) throw new ProviderError(provider, "rate-limit");
  budget.pending += 1;
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await reserve(budget, provider, options.spacingMs, deadline);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new ProviderError(provider, "timeout");
      const signal = AbortSignal.timeout(Math.min(remaining, attemptTimeoutMs));
      let response: Response;
      try {
        response = await fetch(url, { ...init, cache: "no-store", redirect: "error", signal });
      } catch {
        throw new ProviderError(provider, signal.aborted ? "timeout" : "network");
      }
      if (response.status === 429) {
        budget.blockedUntil = Math.max(budget.blockedUntil, retryAfter(response.headers.get("retry-after"), Date.now()));
        void response.body?.cancel().catch(() => undefined);
        continue;
      }
      if (!response.ok && !options.accept?.includes(response.status)) {
        void response.body?.cancel().catch(() => undefined);
        throw new ProviderError(provider, "response");
      }
      try {
        const payload: unknown = (options.parse ?? JSON.parse)(await response.text());
        return { status: response.status, payload };
      } catch {
        throw new ProviderError(provider, signal.aborted ? "timeout" : "response");
      }
    }
    throw new ProviderError(provider, "rate-limit");
  } finally {
    budget.pending -= 1;
  }
}
