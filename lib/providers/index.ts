import type { Providers } from "../types";
import { fetchCoinGeckoPrices, fetchPoolDetails, fetchTopPools } from "./coingecko";
import { fetchJupiterQuote } from "./jupiter";
import { fetchSolanaBalances } from "./solana";

export { fetchCoinGeckoPrices, fetchPoolDetails, fetchTopPools, fetchJupiterQuote, fetchSolanaBalances };
export { ProviderError } from "./transport";

export const liveProviders: Providers = {
  fetchCoinGeckoPrices, fetchPoolDetails, fetchTopPools, fetchJupiterQuote, fetchSolanaBalances,
};
