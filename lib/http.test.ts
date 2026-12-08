import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as wallet } from "../app/api/wallet/route";
import { POST as scan } from "../app/api/scan/route";
import { fixtureOwners } from "./demos";
import { isSolanaAddress } from "./address";

afterEach(() => vi.unstubAllEnvs());

function request(body: unknown) {
  return new Request("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("wallet and scan API boundaries", () => {
  it("validates decoded address length without an on-curve restriction", () => {
    expect(isSolanaAddress("11111111111111111111111111111111")).toBe(true);
    expect(isSolanaAddress("1".repeat(33))).toBe(false);
    expect(isSolanaAddress("z".repeat(44))).toBe(false);
    expect(isSolanaAddress("0".repeat(32))).toBe(false);
  });

  it("rejects invalid addresses and threshold requests", async () => {
    const invalidWallet = await wallet(request({ owner: "not-an-address" }));
    expect(invalidWallet.status).toBe(400);
    expect(await invalidWallet.json()).toEqual({ error: "Enter a valid Solana public address." });
    expect((await scan(request({ owner: fixtureOwners.liquid, assetId: "native", thresholdBps: 200.5 }))).status).toBe(400);
  });

  it("rejects disabled and mismatched fixture shortcuts", async () => {
    vi.stubEnv("EXITWATCH_ENABLE_FIXTURES", "0");
    expect((await wallet(request({ owner: fixtureOwners.liquid, demoId: "fixture-liquid" }))).status).toBe(400);
    vi.stubEnv("EXITWATCH_ENABLE_FIXTURES", "1");
    expect((await wallet(request({ owner: fixtureOwners.thin, demoId: "fixture-liquid" }))).status).toBe(400);
    expect((await scan(request({ owner: fixtureOwners.liquid, demoId: "fixture-liquid", assetId: "unrelated", thresholdBps: 200 }))).status).toBe(400);
  });

  it("returns separately labeled fixture wallet data and quotable samples", async () => {
    vi.stubEnv("EXITWATCH_ENABLE_FIXTURES", "1");
    const input = { owner: fixtureOwners.liquid, demoId: "fixture-liquid" };
    const walletResponse = await wallet(request(input));
    expect(walletResponse.status).toBe(200);
    expect(await walletResponse.json()).toMatchObject({ mode: "fixture", assets: [{ id: "native", atoms: "100000000000" }] });
    const scanResponse = await scan(request({ ...input, assetId: "native", thresholdBps: 200 }));
    expect(scanResponse.status).toBe(200);
    const result = await scanResponse.json();
    expect(result.mode).toBe("fixture");
    expect(result.samples.filter((sample: { discountPct?: string }) => sample.discountPct !== undefined)).toHaveLength(5);
  });
});
