import { z } from "zod";
import { SOL_MINT, USDC_MINT, type BalanceResult, type RawBalance } from "../types";
import { ProviderError, requestJson } from "./transport";

const provider = "Solana RPC";
const maxToken2022Mints = 100;
const programs = {
  "spl-token": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "token-2022": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
} as const;
type TokenProgram = keyof typeof programs;
const publicKey = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const u64 = z.string().regex(/^(?:0|[1-9]\d{0,19})$/).pipe(z.string().refine((atoms) => BigInt(atoms) <= 18_446_744_073_709_551_615n));
const decimalsSchema = z.number().int().min(0).max(255);
const extensionsSchema = z.array(z.object({ extension: z.string() })).optional();
const safeMintExtensions = new Set(["metadataPointer", "tokenMetadata"]);
const safeAccountExtensions = new Set(["immutableOwner"]);
const rpcEnvelope = z.object({ jsonrpc: z.literal("2.0"), id: z.literal(1), result: z.object({ value: z.unknown() }) });
const accountSchema = z.object({
  pubkey: publicKey,
  account: z.object({
    owner: publicKey,
    data: z.object({
      parsed: z.object({
        type: z.literal("account"),
        info: z.object({
          mint: publicKey,
          owner: publicKey,
          state: z.enum(["initialized", "frozen", "uninitialized"]),
          tokenAmount: z.object({ amount: u64, decimals: decimalsSchema }),
          extensions: z.unknown().optional(),
        }),
      }),
    }),
  }),
});
const token2022MintSchema = z.object({
  owner: z.literal(programs["token-2022"]),
  executable: z.literal(false),
  data: z.object({ parsed: z.object({
    type: z.literal("mint"),
    info: z.object({ decimals: decimalsSchema, isInitialized: z.literal(true), extensions: z.unknown().optional() }),
  }) }),
});

// RPC's getBalance sends lamports as a JSON integer. Recover the exact literal before using it.
function parseRpc(text: string): unknown {
  return JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) => {
    if (key === "value" && typeof value === "number") return context?.source;
    return value;
  });
}

async function rpcValue(method: string, params: unknown[]) {
  const configuredUrl = process.env.SOLANA_RPC_URL?.trim();
  const url = configuredUrl || "https://api.mainnet-beta.solana.com";
  const { payload } = await requestJson(provider, url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }, { parse: parseRpc, spacingMs: configuredUrl ? 250 : 500 });
  const result = rpcEnvelope.safeParse(payload);
  if (!result.success) throw new ProviderError(provider, "response");
  return result.data.result.value;
}

type Group = { atoms: bigint; frozen: bigint; eligible: bigint; decimals: number; accounts: number };

function makeTokenBalance(mint: string, program: TokenProgram, totals: Group): RawBalance {
  const output = mint === USDC_MINT && program === "spl-token";
  const status = totals.atoms === totals.frozen ? "frozen"
    : totals.eligible === 0n ? "unsupported"
    : output ? "output-asset" : "supported";
  const notes: string[] = [];
  if (output) notes.push("Already held in the mainnet USDC output asset.");
  if (totals.frozen > 0n) notes.push("Frozen token accounts are excluded from the scan ceiling.");
  if (program === "token-2022" && totals.eligible > 0n) notes.push("Token-2022 quote inputs use initialized accounts with verified standard or metadata-only mint extensions.");
  if (program === "token-2022" && totals.atoms > totals.frozen + totals.eligible) notes.push("Token-2022 amounts with unsupported or unverified mint or account extensions, or uninitialized accounts, are excluded from the scan ceiling.");
  if (totals.atoms > totals.frozen + totals.eligible && program === "spl-token") notes.push("Uninitialized token accounts are excluded from the scan ceiling.");
  if (totals.accounts > 1) notes.push("Balance spans multiple token accounts. Quote-only routing does not verify that one swap can draw from all accounts.");
  if (mint === SOL_MINT) notes.push("Wrapped SOL is held in a token account. Jupiter quotes use the shared SOL mint and do not verify wallet-specific handling.");
  return {
    id: `${program}:${mint}`, mint, program, decimals: totals.decimals, atoms: totals.atoms.toString(),
    eligibleAtoms: totals.eligible.toString(), frozenAtoms: totals.frozen.toString(), accountCount: totals.accounts, status, notes,
  };
}

function supportsExtensions(value: unknown, allowed: ReadonlySet<string>): boolean {
  const result = extensionsSchema.safeParse(value);
  return result.success && (result.data ?? []).every(({ extension }) => allowed.has(extension));
}

export function normalizeTokenAccounts(value: unknown, owner: string, program: TokenProgram, verifiedMints?: ReadonlyMap<string, number>) {
  if (!Array.isArray(value)) throw new ProviderError(provider, "response");
  const groups = new Map<string, Group>();
  const invalidMints = new Set<string>();
  const seen = new Set<string>();
  let incomplete = false;
  for (const entry of value) {
    const result = accountSchema.safeParse(entry);
    if (!result.success) {
      incomplete = true;
      continue;
    }
    const { account, pubkey } = result.data;
    const info = account.data.parsed.info;
    if (info.owner !== owner || account.owner !== programs[program] || seen.has(pubkey)) {
      incomplete = true;
      continue;
    }
    seen.add(pubkey);
    const atoms = BigInt(info.tokenAmount.amount);
    if (atoms === 0n) continue;
    const decimals = info.tokenAmount.decimals;
    const totals = groups.get(info.mint) ?? { atoms: 0n, frozen: 0n, eligible: 0n, decimals, accounts: 0 };
    if (totals.decimals !== decimals) {
      incomplete = true;
      invalidMints.add(info.mint);
      continue;
    }
    totals.atoms += atoms;
    totals.accounts += 1;
    if (info.state === "frozen") totals.frozen += atoms;
    const supported = program === "spl-token" || (verifiedMints?.get(info.mint) === decimals && supportsExtensions(info.extensions, safeAccountExtensions));
    if (supported && info.state === "initialized") totals.eligible += atoms;
    groups.set(info.mint, totals);
  }
  const balances = Array.from(groups, ([mint, totals]) => invalidMints.has(mint) ? null : makeTokenBalance(mint, program, totals));
  return { incomplete, balances: balances.filter((balance) => balance !== null) };
}

async function verifyToken2022Mints(value: unknown, owner: string): Promise<{ verified: Map<string, number>; gaps: string[] }> {
  if (!Array.isArray(value)) throw new ProviderError(provider, "response");
  const candidates = new Set<string>();
  for (const entry of value) {
    const result = accountSchema.safeParse(entry);
    if (!result.success || result.data.account.owner !== programs["token-2022"]) continue;
    const info = result.data.account.data.parsed.info;
    if (info.owner === owner && info.state === "initialized" && info.tokenAmount.amount !== "0" && supportsExtensions(info.extensions, safeAccountExtensions)) {
      candidates.add(info.mint);
    }
  }
  const verified = new Map<string, number>();
  const gaps: string[] = [];
  const batch = [...candidates].slice(0, maxToken2022Mints);
  if (!batch.length) return { verified, gaps };
  if (candidates.size > batch.length) gaps.push("Token-2022 mint verification reached the wallet request budget.");
  try {
    const mints = await rpcValue("getMultipleAccounts", [batch, { encoding: "jsonParsed", commitment: "confirmed" }]);
    if (!Array.isArray(mints) || mints.length !== batch.length) throw new ProviderError(provider, "response");
    let incomplete = false;
    for (const [index, rawMint] of mints.entries()) {
      const result = token2022MintSchema.safeParse(rawMint);
      if (!result.success) {
        incomplete = true;
        continue;
      }
      const info = result.data.data.parsed.info;
      if (supportsExtensions(info.extensions, safeMintExtensions)) verified.set(batch[index], info.decimals);
    }
    if (incomplete) gaps.push("One or more Token-2022 mints could not be verified from Solana RPC.");
  } catch {
    gaps.push("Token-2022 mint verification is unavailable. Affected amounts are excluded from the scan ceiling.");
  }
  return { verified, gaps };
}

async function getNative(owner: string): Promise<RawBalance[]> {
  const result = u64.safeParse(await rpcValue("getBalance", [owner, { commitment: "confirmed" }]));
  if (!result.success) throw new ProviderError(provider, "response");
  if (result.data === "0") return [];
  return [{
    id: "native", mint: SOL_MINT, program: "native", decimals: 9, atoms: result.data,
    eligibleAtoms: result.data, frozenAtoms: "0", accountCount: 1, status: "supported",
    notes: ["Native SOL balance is a theoretical input ceiling. The wallet may need SOL for network fees and account costs."],
  }];
}

async function getTokenBalances(owner: string, program: TokenProgram) {
  const value = await rpcValue("getTokenAccountsByOwner", [owner, { programId: programs[program] }, { encoding: "jsonParsed", commitment: "confirmed" }]);
  const mintCoverage = program === "token-2022" ? await verifyToken2022Mints(value, owner) : undefined;
  return { ...normalizeTokenAccounts(value, owner, program, mintCoverage?.verified), gaps: mintCoverage?.gaps ?? [] };
}

export async function fetchSolanaBalances(owner: string): Promise<BalanceResult> {
  const [native, spl, token2022] = await Promise.allSettled([getNative(owner), getTokenBalances(owner, "spl-token"), getTokenBalances(owner, "token-2022")]);
  if (native.status === "rejected" && spl.status === "rejected" && token2022.status === "rejected") throw native.reason;
  const gaps: string[] = [];
  const balances: RawBalance[] = [];
  if (native.status === "fulfilled") balances.push(...native.value);
  else gaps.push("Native SOL balance is unavailable.");
  for (const [label, result] of [["SPL Token", spl], ["Token-2022", token2022]] as const) {
    if (result.status === "rejected") gaps.push(`${label} balances are unavailable.`);
    else {
      balances.push(...result.value.balances);
      gaps.push(...result.value.gaps);
      if (result.value.incomplete) gaps.push(`${label} balances omit accounts with incomplete or inconsistent RPC data.`);
    }
  }
  return { balances, gaps, retrievedAt: Date.now() };
}
