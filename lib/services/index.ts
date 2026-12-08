import { liveProviders, ProviderError } from "../providers";
import type { Mode, Providers, ScanInput } from "../types";
import { scanFor, ServiceError } from "./scan";
import { walletFor } from "./wallet";

export { ServiceError };

type ServiceOptions = { providers?: Providers; mode?: Mode };

export async function loadWallet(owner: string, { providers = liveProviders, mode = "live" }: ServiceOptions = {}) {
  try {
    return await walletFor(owner, mode, providers);
  } catch (error) {
    if (error instanceof ProviderError) {
      if (error.code === "config") throw new ServiceError(503, "Solana RPC access is unavailable.");
      if (error.code === "rate-limit") throw new ServiceError(429, "The Solana RPC request budget was reached. Try again shortly.");
      if (error.code === "timeout") throw new ServiceError(504, "The Solana RPC wallet lookup timed out.");
    }
    throw new ServiceError(502, "The Solana RPC wallet lookup failed.");
  }
}

export function runScan(input: ScanInput, options: ServiceOptions = {}) {
  const providers = options.providers ?? liveProviders;
  const mode = options.mode ?? "live";
  return scanFor(input, mode, providers, () => loadWallet(input.owner, options));
}
