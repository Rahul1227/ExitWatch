import Decimal from "decimal.js";
import { fixtureMintByOwner, fixtureThinMint } from "./demos";
import { SOL_MINT, USDC_MINT, type Pool, type Providers, type RawBalance } from "./types";

const fixturePool: Pool = {
  address: "11111111111111111111111111111114",
  name: "Synthetic market / USDC",
  dex: "Fixture DEX",
  reserveUsd: "19200",
  volume24hUsd: "4850",
};

const fixtureBalances: Record<string, RawBalance> = {
  [SOL_MINT]: {
    id: "native", mint: SOL_MINT, program: "native", decimals: 9, atoms: "100000000000",
    eligibleAtoms: "100000000000", frozenAtoms: "0", accountCount: 1, status: "supported",
    notes: ["Native SOL is a theoretical input ceiling. A real wallet may need to reserve SOL for network and account costs."],
  },
  [fixtureThinMint]: {
    id: `spl-token:${fixtureThinMint}`, mint: fixtureThinMint, program: "spl-token", decimals: 6,
    atoms: "1000000000000", eligibleAtoms: "1000000000000", frozenAtoms: "0",
    accountCount: 2, status: "supported",
    notes: ["The balance spans two accounts. A quote does not verify how tokens could be sourced from those accounts."],
  },
};

const priceByMint: Record<string, string> = { [SOL_MINT]: "60.25", [fixtureThinMint]: "0.018", [USDC_MINT]: "0.9997" };

export const fixtureProviders: Providers = {
  async fetchSolanaBalances(owner) {
    const balance = fixtureBalances[fixtureMintByOwner[owner]];
    return { balances: balance ? [balance] : [], gaps: [], retrievedAt: Date.now() };
  },
  async fetchCoinGeckoPrices(mints) {
    const retrievedAt = Date.now();
    const prices = Object.fromEntries(
      mints.filter((mint) => priceByMint[mint]).map((mint) => [mint, { usd: priceByMint[mint], upstreamAt: retrievedAt }]),
    );
    return { prices, retrievedAt };
  },
  async fetchTopPools() {
    return [fixturePool];
  },
  async fetchPoolDetails(address) {
    return address === fixturePool.address ? fixturePool : null;
  },
  async fetchJupiterQuote(inputMint, inputAtoms) {
    const asset = fixtureBalances[inputMint];
    if (!asset) return null;
    const fraction = new Decimal(inputAtoms).div(asset.atoms);
    if (inputMint === fixtureThinMint && fraction.eq("0.75")) return null;
    const discount = inputMint === SOL_MINT
      ? fraction.times("0.008").plus("0.0005")
      : fraction.pow(2).times("0.21").plus("0.001");
    const outputAtoms = new Decimal(inputAtoms).div(new Decimal(10).pow(asset.decimals))
      .times(priceByMint[inputMint]).times(new Decimal(1).minus(discount))
      .div(priceByMint[USDC_MINT]).times(1_000_000).floor().toFixed(0);
    return {
      inputMint, outputMint: USDC_MINT, inputAtoms, outputAtoms, retrievedAt: Date.now(),
      route: [{ label: "Fixture DEX", poolAddress: fixturePool.address, inputMint, outputMint: USDC_MINT, bps: 10_000 }],
      router: "Fixture router", slippageBps: 50, priceImpactPct: discount.times(100).toString(),
    };
  },
};
