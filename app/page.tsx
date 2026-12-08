"use client";

import Decimal from "decimal.js";
import { Activity, ArrowDown, ArrowDownRight, ArrowRight, ChartNoAxesCombined, ExternalLink, RefreshCw, Wallet as WalletIcon } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isSolanaAddress } from "../lib/address";
import { atomicToDecimal, sampleQualifies } from "../lib/math";
import { largestQualifying, refinementProbe } from "../lib/probes";
import { type Asset, type Demo, type Sample, type Scan, type Wallet } from "../lib/types";
import { Evidence, SOLANA, Timestamp } from "./components/evidence";
import { formatNumber, formatPercent, formatUsd, shortAddress } from "./components/format";
import { QuoteChart } from "./components/quote-chart";

const DEFAULT_THRESHOLD = "2";
const subscribeToHydration = () => () => {};
const clientHydration = () => true;
const serverHydration = () => false;
const STATUS: Record<Asset["status"], string> = {
  supported: "Quote eligible",
  "output-asset": "Already in USDC",
  frozen: "Frozen balance",
  unsupported: "Unsupported asset",
};
const ASSET_NOTICE: Record<Exclude<Asset["status"], "supported">, string> = {
  "output-asset": "This position is already in the output asset.",
  frozen: "Frozen accounts have no balance eligible for a sale probe.",
  unsupported: "This holding is outside supported token or transfer types.",
};
const SAMPLE_STATUS: Record<Exclude<Sample["status"], "quoted">, string> = {
  "no-route": "No route",
  "provider-error": "Provider error",
  budget: "Skipped by budget",
  "missing-reference": "Missing price",
  "stale-reference": "Stale reference",
};

async function post<T>(path: string, request: object): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(typeof data?.error === "string" ? data.error : "Request unavailable. Try again in a moment.");
  }
  return data as T;
}

function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

function thresholdBps(value: string) {
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const pct = new Decimal(value);
  return pct.lte(100) ? pct.mul(100).toNumber() : null;
}

function assetName(asset: Asset) {
  return asset.name === asset.mint ? shortAddress(asset.mint) : asset.name;
}

function WalletHoldings({ wallet, selectedId, available, onSelect }: {
  wallet: Wallet;
  selectedId?: string;
  available: boolean;
  onSelect: (asset: Asset) => void;
}) {
  return (
    <section id="holdings" className="panel" tabIndex={-1} aria-label="Wallet holdings">
      <div className="holdings-header panel-head">
        <div>
          <h2>Holdings</h2>
          <p>{wallet.mode === "fixture" ? "Illustrative wallet" : <a className="mono" href={SOLANA + wallet.owner} target="_blank" rel="noreferrer" title={wallet.owner}>{shortAddress(wallet.owner)} ↗</a>}</p>
        </div>
        <span className="badge neutral">{wallet.assets.length} assets</span>
      </div>
      {wallet.assets.length === 0 ? (
        <div className="coverage">{wallet.gaps.length > 0 ? "No holdings could be confirmed from the available lookups." : "This wallet has no nonzero liquid balances."}</div>
      ) : (
        <div className="holding-list">
          {wallet.assets.map((asset) => (
            <div key={asset.id} className={`holding-row${selectedId === asset.id ? " selected" : ""}`}>
              <button type="button" className="holding-button" aria-pressed={selectedId === asset.id} disabled={!available} onClick={() => onSelect(asset)}>
                <span className="token-mark" aria-hidden="true">{(asset.symbol ?? asset.name).slice(0, 2).toUpperCase()}</span>
                <span className="clip">
                  <strong>{assetName(asset)}</strong>
                  <span className="holding-detail muted">{formatNumber(atomicToDecimal(asset.atoms, asset.decimals))}{asset.symbol ? ` ${asset.symbol}` : ""} · {STATUS[asset.status]}</span>
                </span>
              </button>
              <div className="holding-value">
                <div>{formatUsd(asset.markedUsd)}</div>
                {wallet.mode === "live" && <a href={SOLANA + asset.mint} target="_blank" rel="noreferrer" title={asset.mint} aria-label={`Open ${assetName(asset)} mint in Solana Explorer`}>Mint ↗</a>}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="coverage">
        <p>Balances read <Timestamp value={wallet.retrievedAt} />.</p>
        {wallet.referenceAt !== undefined && wallet.mode === "live" && <p><a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Powered by CoinGecko API</a></p>}
        {wallet.gaps.length > 0 && <ul>{wallet.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}
      </div>
    </section>
  );
}

function EmptyPosition({ wallet, loading }: { wallet: Wallet | null; loading: boolean }) {
  let title = "Your exit analysis starts here";
  let description = "Analyze a public wallet to find a position, then compare its marked value against size-specific USDC quotes.";
  if (loading) {
    title = "Loading wallet holdings";
    description = "Checking Solana balances and CoinGecko prices.";
  } else if (wallet?.assets.length) {
    title = "Select a position";
    description = "Choose a holding to see its tested sale sizes and expected USDC proceeds.";
  } else if (wallet) {
    title = wallet.gaps.length > 0 ? "Wallet coverage is incomplete" : "No liquid holdings found";
    description = wallet.gaps.length > 0 ? "Check the reported coverage or retry the wallet lookup." : "Analyze another address to compare an exit.";
  }

  return (
    <section className="panel empty-panel" aria-live="polite">
      <div className="empty-visual">
        <div>
          <div className="empty-icon">{loading ? <Spinner /> : <ChartNoAxesCombined aria-hidden="true" size={25} strokeWidth={1.7} />}</div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </div>
      <div className="sources" aria-label="Data sources">
        <span className="source"><strong>Solana</strong>Wallet balances</span>
        <span className="source"><strong>CoinGecko</strong>USD reference</span>
        <span className="source"><strong>Jupiter</strong>USDC quotes</span>
      </div>
    </section>
  );
}

function quoteStatus(sample: Sample, stale: boolean, qualifies: boolean, validThreshold: boolean) {
  if (sample.status !== "quoted") return SAMPLE_STATUS[sample.status];
  if (stale) return "Stale quote";
  if (!validThreshold) return "Quoted";
  return qualifies ? "Within limit" : "Over limit";
}

function QuoteTable({ scan, chosen, isQualified, stale, validThreshold, onEvidence }: {
  scan: Scan;
  chosen?: string;
  isQualified: (sample: Sample) => boolean;
  stale: boolean;
  validThreshold: boolean;
  onEvidence: (sample: Sample) => void;
}) {
  return (
    <section className="panel panel-body" aria-labelledby="tested-title">
      <div className="panel-head">
        <div><h2 id="tested-title">Tested sale sizes</h2><p>Quoted USDC is an estimate at the time of each request.</p></div>
        {scan.partial && <span className="badge warn">Partial scan</span>}
      </div>
      <div className="table-wrap" tabIndex={0}>
        <table aria-label="Tested sale sizes and quote outcomes">
          <thead><tr><th scope="col">Size</th><th scope="col">Marked USD</th><th scope="col">Quoted USDC</th><th scope="col">Discount</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {scan.samples.map((sample) => {
              const qualifies = isQualified(sample);
              return (
                <tr key={sample.inputAtoms} className={sample.inputAtoms === chosen ? "current" : undefined}>
                  <td title={`${sample.inputTokens} tokens`}><strong>{formatPercent(sample.sizePct)}</strong><div className="subtle">{formatNumber(sample.inputTokens)}</div></td>
                  <td>{formatUsd(sample.markedUsd)}</td>
                  <td>{formatNumber(sample.quotedUsdc, 2)}</td>
                  <td className={sample.discountPct === undefined || stale || !validThreshold ? "muted" : qualifies ? "green" : "orange"}>{formatPercent(sample.discountPct)}</td>
                  <td>
                    <button type="button" title={sample.reason ?? "View quote evidence"} onClick={() => onEvidence(sample)} aria-label={`View evidence for ${formatPercent(sample.sizePct)} · ${quoteStatus(sample, stale, qualifies, validThreshold)}`}>
                      {quoteStatus(sample, stale, qualifies, validThreshold)}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {scan.gaps.length > 0 && (
        <div className="scan-gaps"><strong>Coverage</strong><ul>{scan.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul></div>
      )}
    </section>
  );
}

export default function Home() {
  const hydrated = useSyncExternalStore(subscribeToHydration, clientHydration, serverHydration);
  const [owner, setOwner] = useState("");
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [demos, setDemos] = useState<Demo[]>([]);
  const [demoId, setDemoId] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>();
  const [scan, setScan] = useState<Scan | null>(null);
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD);
  const [busy, setBusy] = useState<"wallet" | "scan" | "refine">();
  const [walletError, setWalletError] = useState("");
  const [demoNotice, setDemoNotice] = useState("");
  const [scanError, setScanError] = useState("");
  const [evidenceAtoms, setEvidenceAtoms] = useState<string>();
  const [now, setNow] = useState(0);
  const drawer = useRef<HTMLDetailsElement>(null);
  const position = useRef<HTMLElement>(null);
  const requestInFlight = useRef(false);

  useEffect(() => {
    const signal = new AbortController();
    fetch("/api/demos", { signal: signal.signal })
      .then((response) => response.ok ? response.json() : { demos: [] })
      .then((data: { demos?: Demo[] }) => setDemos(data.demos ?? []))
      .catch(() => {});
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      signal.abort();
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (selectedId && window.matchMedia("(max-width: 690px)").matches) position.current?.focus();
  }, [selectedId]);

  const bps = thresholdBps(threshold);
  const currentAsset = scan?.asset ?? wallet?.assets.find((asset) => asset.id === selectedId);
  const stale = scan?.expiresAt !== undefined && now >= scan.expiresAt;
  const observations = scan?.samples.map((sample) => ({
    sample,
    atoms: BigInt(sample.inputAtoms),
    qualifies: bps !== null ? sampleQualifies(sample, scan.reference, bps) : null,
  })) ?? [];
  const qualifying = new Set(observations.filter(({ qualifies }) => qualifies).map(({ sample }) => sample.inputAtoms));
  const isQualified = (sample: Sample) => qualifying.has(sample.inputAtoms);
  const chosen = stale ? undefined : largestQualifying(observations)?.sample;
  const measured = scan?.samples.filter((sample) => sample.discountPct !== undefined) ?? [];
  const evidenceSample = scan?.samples.find((sample) => sample.inputAtoms === evidenceAtoms) ?? chosen
    ?? scan?.samples.find((sample) => sample.quote) ?? scan?.samples[0];
  const canRefine = scan?.canRefine && !stale && bps !== null && refinementProbe(observations) !== null;
  const mode = scan?.mode ?? wallet?.mode;
  const routeLimit = bps === null ? null : bps / 100;

  async function loadScan(source: Wallet, asset: Asset, sourceDemo?: string, refine = false) {
    setSelectedId(asset.id);
    setScanError("");
    if (!refine && scan?.asset.id !== asset.id) {
      setScan(null);
      setEvidenceAtoms(undefined);
    }
    if (asset.status !== "supported") return;
    const limit = thresholdBps(threshold) ?? 200;
    setBusy(refine ? "refine" : "scan");
    try {
      const result = await post<Scan>("/api/scan", {
        owner: source.owner,
        assetId: asset.id,
        thresholdBps: limit,
        demoId: sourceDemo,
        scanId: refine ? scan?.id : undefined,
      });
      setScan(result);
      setNow(Date.now());
    } catch (error) {
      setScanError(error instanceof Error ? error.message : "Could not load the position scan.");
    } finally {
      setBusy(undefined);
    }
  }

  async function loadWallet(rawOwner: string, example?: Demo) {
    if (requestInFlight.current) return;
    const address = rawOwner.trim();
    setWalletError("");
    setDemoNotice("");
    if (!address) {
      setWalletError("Enter a public Solana address.");
      return;
    }
    if (!isSolanaAddress(address)) {
      setWalletError("Enter a valid Solana public address.");
      return;
    }
    requestInFlight.current = true;
    setOwner(example?.mode === "fixture" ? "" : address);
    setBusy("wallet");
    setWallet(null);
    setScan(null);
    setSelectedId(undefined);
    setDemoId(example?.id);
    setScanError("");
    setEvidenceAtoms(undefined);
    try {
      const result = await post<Wallet>("/api/wallet", { owner: address, demoId: example?.id });
      setWallet(result);
      const preset = example?.assetId && result.assets.find((asset) => asset.id === example.assetId);
      if (preset) await loadScan(result, preset, example.id);
      else if (example?.assetId) setDemoNotice("The example position was absent from the wallet lookup. Choose an available holding or try another wallet.");
    } catch (error) {
      setWalletError(error instanceof Error ? error.message : "Could not load the wallet.");
    } finally {
      requestInFlight.current = false;
      setBusy(undefined);
    }
  }

  async function selectAsset(asset: Asset, refine = false) {
    if (!wallet || requestInFlight.current) return;
    requestInFlight.current = true;
    try {
      await loadScan(wallet, asset, demoId, refine);
    } finally {
      requestInFlight.current = false;
    }
  }

  function showEvidence(sample: Sample) {
    setEvidenceAtoms(sample.inputAtoms);
    if (drawer.current) {
      drawer.current.open = true;
      drawer.current.querySelector("summary")?.focus({ preventScroll: true });
      drawer.current.scrollIntoView({ block: "start" });
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void loadWallet(owner);
  }

  let resultMessage = "Run a scan to find an eligible size";
  if (busy === "scan") resultMessage = "Scanning sale sizes…";
  else if (stale) resultMessage = "Quotes are stale";
  else if (bps === null) resultMessage = "Enter a discount limit";
  else if (scan && measured.length === 0) resultMessage = "Eligibility could not be calculated";
  else if (scan) resultMessage = "No tested size met the limit";

  const displayReferenceAt = scan ? scan.reference?.retrievedAt : wallet?.referenceAt;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand" href="/" aria-label="ExitWatch home"><span className="brand-mark"><ArrowDownRight aria-hidden="true" size={20} strokeWidth={2.5} /></span>ExitWatch</Link>
          <p className="topbar-note"><span className="dot" />Solana mainnet</p>
        </div>
      </header>
      <main className="frame">
        <div className="intro">
          <span className="eyebrow">Solana liquidity analysis</span>
          <h1>Size your exit<span>.</span></h1>
          <p>Find the largest tested sale that fits your discount limit using wallet balances, CoinGecko marks, and Jupiter quotes into USDC.</p>
        </div>
        <div className={`workspace${currentAsset ? " position-open" : ""}`}>
          <aside className="sidebar" aria-label="Wallet lookup">
            <section className="panel panel-body">
              <div className="panel-head">
                <div><h2>Analyze a wallet</h2><p>Read-only · no wallet connection</p></div>
                <WalletIcon className="green" size={20} strokeWidth={1.7} aria-hidden="true" />
              </div>
              <form className="wallet-form" onSubmit={onSubmit}>
                <label className="field-label" htmlFor="wallet-address">Public Solana address</label>
                <input className="text-input" id="wallet-address" type="text" placeholder="Paste wallet address" value={owner} onChange={(event) => { setOwner(event.target.value); setWalletError(""); }} disabled={!hydrated} spellCheck={false} autoComplete="off" autoCapitalize="none" maxLength={60} aria-invalid={Boolean(walletError) && !isSolanaAddress(owner.trim())} aria-describedby={walletError ? "wallet-error" : undefined} />
                <button type="submit" className="button primary" disabled={!hydrated || Boolean(busy)}>
                  {!hydrated ? "Loading wallet tools…" : busy === "wallet" ? <><Spinner /> Loading wallet</> : <>Analyze wallet <ArrowRight aria-hidden="true" size={15} /></>}
                </button>
              </form>
              <p className="render-note">On the Oracle free tier, live wallet scans can take about 5 seconds. Provider response times vary.</p>
              {walletError && <p className="alert form-error" role="alert" id="wallet-error">{walletError}</p>}
              {demoNotice && <p className="alert form-error" role="status">{demoNotice}</p>}
              {demos.length > 0 && (
                <div className="examples">
                  <div className="field-label">Try an example</div>
                  <div className="example-grid">
                    {demos.map((example) => (
                      <button className="example" type="button" key={example.id} title={example.description} disabled={Boolean(busy)} onClick={() => void loadWallet(example.owner, example)}>
                        <span className={`example-dot${example.mode === "fixture" ? " fixture" : ""}`} aria-hidden="true" />
                        <span>{example.label}{example.mode === "fixture" && <span className="example-fixture"> · Test fixture</span>}</span>
                        <ArrowRight className="arrow" size={13} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
            {wallet && <WalletHoldings wallet={wallet} selectedId={selectedId} available={!busy} onSelect={(asset) => void selectAsset(asset)} />}
          </aside>
          <div className="main-column">
            {mode === "fixture" && <p className="alert" role="status"><strong>Test fixture.</strong> This example uses illustrative balances, prices, and quotes.</p>}
            {currentAsset ? (
              <>
                <section className="panel panel-body position" ref={position} tabIndex={-1} aria-label="Position result" aria-busy={busy === "scan" || busy === "refine"}>
                  <div className="panel-head">
                    <div>
                      <div className="scan-label">
                        <h2 className="position-asset">{assetName(currentAsset)}</h2>
                        {currentAsset.symbol && currentAsset.symbol !== assetName(currentAsset) && <span className="badge neutral">{currentAsset.symbol}</span>}
                      </div>
                      <div className="position-reference">
                        <span>{currentAsset.program === "native" ? "Native SOL" : currentAsset.program === "token-2022" ? "Token-2022" : "SPL token"}</span>
                        {mode === "live" && <a className="mint-link" href={SOLANA + currentAsset.mint} target="_blank" rel="noreferrer">Mint {shortAddress(currentAsset.mint)} <ExternalLink size={11} aria-hidden="true" /></a>}
                        {scan && <span title={new Date(scan.completedAt).toISOString()}>Snapshot <Timestamp value={scan.completedAt} now={now} /></span>}
                        <a className="holding-jump" href="#holdings">Wallet holdings <ArrowDown size={11} aria-hidden="true" /></a>
                      </div>
                    </div>
                    <span className={`badge${stale ? " warn" : " neutral"}`}>
                      {stale ? "Refresh required" : mode === "fixture" ? "Fixture" : busy ? "Working" : "Quote only"}
                    </span>
                  </div>
                  <div className="position-metrics">
                    <div className="position-stat"><span className="kicker">Wallet balance</span><strong className="mono">{formatNumber(atomicToDecimal(currentAsset.atoms, currentAsset.decimals))}</strong></div>
                    <div className="position-stat"><span className="kicker">CoinGecko price</span><strong className="mono">{formatUsd(currentAsset.reference?.usd)}</strong></div>
                    <div className="position-stat"><span className="kicker">Wallet mark</span><strong className="mono">{formatUsd(currentAsset.markedUsd)}</strong></div>
                    {displayReferenceAt !== undefined && <span className="small muted">Price <Timestamp value={displayReferenceAt} now={now} /></span>}
                  </div>
                  {currentAsset.status === "supported" ? (
                    <>
                      <div className={`result${chosen ? "" : " result-empty"}`} aria-live="polite">
                        <h3 className="result-title">Largest tested within your limit</h3>
                        {chosen ? (
                          <>
                            <div className="result-value">{formatNumber(chosen.quotedUsdc, 2)} <span>USDC est.</span></div>
                            <p className="result-text">{formatNumber(chosen.inputTokens)} {currentAsset.symbol ?? "tokens"} · {formatPercent(chosen.sizePct)} of holding · {formatPercent(chosen.discountPct)} discount</p>
                            {chosen.inputAtoms === currentAsset.atoms && <p className="result-text green">Full position within limit</p>}
                            {chosen.inputAtoms === currentAsset.eligibleAtoms && chosen.inputAtoms !== currentAsset.atoms && <p className="result-text green">Full eligible balance within limit</p>}
                          </>
                        ) : (
                          <>
                            <p className="result-state">{resultMessage}</p>
                            {stale && <p className="result-text">Refresh to compare current quotes against your limit.</p>}
                            {busy === "scan" && <p className="result-text">Requesting Jupiter quotes and a CoinGecko reference snapshot.</p>}
                          </>
                        )}
                      </div>
                      <div className="position-actions">
                        <div className="threshold-group">
                          <label htmlFor="threshold">Maximum discount</label>
                          <div className="threshold-input">
                            <input className="text-input" id="threshold" type="text" inputMode="decimal" value={threshold} onChange={(event) => setThreshold(event.target.value)} maxLength={6} aria-invalid={bps === null} aria-describedby={bps === null ? "threshold-error" : undefined} />
                            <span aria-hidden="true">%</span>
                          </div>
                        </div>
                        <div className="inline-actions">
                          <button className="button" type="button" disabled={Boolean(busy) || bps === null} onClick={() => void selectAsset(currentAsset)}>{scan && busy === "scan" ? <><Spinner /> Refreshing</> : <><RefreshCw aria-hidden="true" size={13} /> Refresh</>}</button>
                          <button className="button" type="button" disabled={Boolean(busy) || !canRefine} onClick={() => void selectAsset(currentAsset, true)}>{busy === "refine" ? <><Spinner /> Testing sizes</> : "Test more sizes"}</button>
                        </div>
                      </div>
                      {bps === null && <p id="threshold-error" className="small orange form-error">Enter a percentage from 0 to 100 with up to two decimal places.</p>}
                    </>
                  ) : (
                    <div className="result result-empty"><h3 className="result-state">{STATUS[currentAsset.status]}</h3><p className="result-text">{ASSET_NOTICE[currentAsset.status]}</p></div>
                  )}
                  {currentAsset.notes.map((note) => <p className="chart-caption" key={note}>{note}</p>)}
                </section>
                {scanError && <p role="alert" className="alert">{scanError}</p>}
                {scan && (
                  <>
                    <QuoteChart points={measured.map((sample) => ({ inputAtoms: sample.inputAtoms, size: Number(sample.sizePct), discount: Number(sample.discountPct), qualifies: bps === null ? null : isQualified(sample) }))} limitPct={routeLimit} chosen={chosen?.inputAtoms} stale={stale} />
                    <QuoteTable scan={scan} chosen={chosen?.inputAtoms} stale={stale} validThreshold={bps !== null} isQualified={isQualified} onEvidence={showEvidence} />
                    <Evidence scan={scan} sample={evidenceSample} owner={wallet?.owner ?? owner} now={now} drawerRef={drawer} />
                  </>
                )}
              </>
            ) : <EmptyPosition wallet={wallet} loading={busy === "wallet"} />}
          </div>
        </div>
        <footer className="footer">
          <span className="scan-label"><Activity size={13} aria-hidden="true" /> Public Solana balances and quote-only USDC estimates.</span>
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Powered by CoinGecko API ↗</a>
        </footer>
      </main>
    </>
  );
}
