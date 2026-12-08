import { createHash } from "node:crypto";
import { z } from "zod";
import { isSolanaAddress } from "./address";
import { listDemos } from "./demos";
import { fixtureProviders } from "./fixture-providers";
import { ServiceError } from "./services";

const windowMs = 60_000;
const slots = new Map<string, { reset: number; reads: number; scans: number }>();
const maxClients = 2_000;
const maxBodyBytes = 2_048;
const responseHeaders = { "Cache-Control": "no-store" };

export function json(data: unknown, status = 200, headers?: Record<string, string>) {
  return Response.json(data, { status, headers: { ...responseHeaders, ...headers } });
}

export const walletInput = z.object({
  owner: z.string().trim().refine(isSolanaAddress, "Enter a valid Solana public address."),
  demoId: z.string().max(32).optional(),
}).strict();

export const scanInput = walletInput.extend({
  assetId: z.string().min(1).max(80),
  thresholdBps: z.number().int().min(0).max(10_000),
  scanId: z.uuid().optional(),
});

async function readBody(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new ServiceError(415, "Send a JSON request.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ServiceError(400, "Send a JSON request body.");
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) {
        await reader.cancel();
        throw new ServiceError(413, "Request body is too large.");
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(400, "Send a valid JSON request body.");
  } finally {
    reader.releaseLock();
  }
}

function reserveRequest(request: Request, kind: "reads" | "scans") {
  const header = process.env.EXITWATCH_CLIENT_IP_HEADER;
  const forwarded = header && request.headers.get(header)?.split(",")[0]?.trim();
  const key = forwarded ? createHash("sha256").update(forwarded).digest("base64url") : "unidentified";
  const now = Date.now();
  for (const [id, entry] of slots) {
    if (entry.reset <= now) slots.delete(id);
  }
  if (!slots.has(key) && slots.size >= maxClients) return 60;
  const slot = slots.get(key) ?? { reset: now + windowMs, reads: 0, scans: 0 };
  slots.set(key, slot);
  const limit = kind === "reads" ? 16 : 8;
  if (slot[kind] >= limit) return Math.ceil((slot.reset - now) / 1000);
  slot[kind]++;
  return 0;
}

export function demoOptions(input: { owner: string; demoId?: string; assetId?: string }) {
  if (!input.demoId) return undefined;
  const demo = listDemos().find((entry) => entry.id === input.demoId && entry.owner === input.owner);
  if (!demo || (demo.mode === "fixture" && input.assetId && input.assetId !== demo.assetId)) {
    throw new ServiceError(400, "This example does not match the selected wallet or holding.");
  }
  return demo.mode === "fixture" ? { mode: "fixture" as const, providers: fixtureProviders } : undefined;
}

export async function handleRequest<Schema extends z.ZodType>(
  request: Request,
  kind: "reads" | "scans",
  schema: Schema,
  callback: (input: z.output<Schema>) => Promise<unknown>,
) {
  const retryAfter = reserveRequest(request, kind);
  if (retryAfter) return json({ error: "Request limit reached. Try again shortly." }, 429, { "Retry-After": String(retryAfter) });
  try {
    const input = schema.safeParse(await readBody(request));
    if (!input.success) return json({ error: input.error.issues.find((issue) => issue.path[0] === "owner")?.message ?? "Check the request parameters." }, 400);
    return json(await callback(input.data));
  } catch (error) {
    if (error instanceof ServiceError) return json({ error: error.message }, error.status);
    return json({ error: "ExitWatch could not complete this request. Try again shortly." }, 502);
  }
}
