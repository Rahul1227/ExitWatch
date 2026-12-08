import type { Ref } from "react";
import { USDC_MINT, type Pool, type Sample, type Scan } from "../../lib/types";
import { formatAge, formatNumber, formatTime, formatUsd } from "./format";

export const SOLANA = "https://explorer.solana.com/address/";
const GECKO_TERMINAL = "https://www.geckoterminal.com/solana/pools/";

export function Timestamp({ value, now }: { value: number; now?: number }) {
  return <time dateTime={new Date(value).toISOString()} title={formatTime(value)}>{now === undefined ? formatTime(value) : formatAge(value, now)}</time>;
}

function PoolList({ pools, live }: { pools: Pool[]; live: boolean }) {
  return (
    <ul className="evidence-list">
      {pools.map((pool) => (
        <li key={pool.address}>
          {live ? <a href={GECKO_TERMINAL + pool.address} target="_blank" rel="noreferrer">{pool.name} ↗</a> : <strong>{pool.name} · </strong>}
          {pool.dex && <span>{pool.dex} · </span>}
          <span>USD reserve {formatUsd(pool.reserveUsd)} · 24h volume {formatUsd(pool.volume24hUsd)}</span>
          <div className="mono subtle">{pool.address}</div>
        </li>
      ))}
    </ul>
  );
}

export function Evidence({ scan, sample, owner, now, drawerRef }: {
  scan: Scan;
  sample?: Sample;
  owner: string;
  now: number;
  drawerRef: Ref<HTMLDetailsElement>;
}) {
  const quote = sample?.quote;
  const tokenPrice = scan.reference?.prices[scan.asset.mint];
  const usdcPrice = scan.reference?.prices[USDC_MINT];
  const exactMatches = scan.matchedPools.filter((pool) => quote?.route.some((hop) => hop.poolAddress === pool.address));

  return (
    <details className="panel evidence" ref={drawerRef}>
      <summary>Quote evidence</summary>
      <div className="evidence-content">
        <section>
          <h3>Solana balances</h3>
          <dl>
            {scan.mode === "live" && <>
              <dt>Wallet</dt><dd className="mono"><a href={SOLANA + owner} target="_blank" rel="noreferrer">{owner} ↗</a></dd>
              <dt>Input mint</dt><dd className="mono"><a href={SOLANA + scan.asset.mint} target="_blank" rel="noreferrer">{scan.asset.mint} ↗</a></dd>
            </>}
            <dt>Input decimals</dt><dd>{scan.asset.decimals}</dd>
            <dt>Wallet balance</dt><dd className="mono">{scan.asset.atoms} atomic units</dd>
            <dt>Scan ceiling</dt><dd className="mono">{scan.asset.eligibleAtoms} atomic units</dd>
            <dt>Frozen balance</dt><dd className="mono">{scan.asset.frozenAtoms} atomic units</dd>
            <dt>Source accounts</dt><dd>{scan.asset.accountCount}</dd>
          </dl>
        </section>
        <section>
          <h3>CoinGecko reference</h3>
          <dl>
            <dt>Input token</dt><dd>{tokenPrice ? `$${tokenPrice.usd} USD` : "Unavailable"}</dd>
            <dt>USDC</dt><dd>{usdcPrice ? `$${usdcPrice.usd} USD` : "Unavailable"}</dd>
            <dt>Retrieved</dt><dd>{scan.reference ? <><Timestamp value={scan.reference.retrievedAt} /> · <Timestamp value={scan.reference.retrievedAt} now={now} /></> : "Unavailable"}</dd>
            {tokenPrice?.upstreamAt !== undefined && <><dt>Input price updated</dt><dd><Timestamp value={tokenPrice.upstreamAt} /></dd></>}
            {usdcPrice?.upstreamAt !== undefined && <><dt>USDC price updated</dt><dd><Timestamp value={usdcPrice.upstreamAt} /></dd></>}
          </dl>
        </section>
        <section>
          <h3>Jupiter quote {sample && `· ${formatNumber(sample.inputTokens)} ${scan.asset.symbol ?? "tokens"}`}</h3>
          <p className="evidence-time">Scan completed <Timestamp value={scan.completedAt} />.</p>
          {quote ? (
            <>
              <dl>
                <dt>Exact input</dt><dd className="mono">{quote.inputAtoms} atomic units</dd>
                <dt>Exact output</dt><dd className="mono">{quote.outputAtoms} atomic units (6 decimals)</dd>
                <dt>Output mint</dt><dd className="mono"><a href={SOLANA + quote.outputMint} target="_blank" rel="noreferrer">{quote.outputMint} ↗</a></dd>
                <dt>Quote received</dt><dd><Timestamp value={quote.retrievedAt} /></dd>
                {quote.expiresAt !== undefined && <><dt>Provider expiration</dt><dd><Timestamp value={quote.expiresAt} /></dd></>}
                {quote.router && <><dt>Router</dt><dd>{quote.router}</dd></>}
                {quote.priceImpactPct !== undefined && <><dt>Jupiter price impact</dt><dd>{quote.priceImpactPct}%</dd></>}
                {quote.slippageBps !== undefined && <><dt>Slippage threshold</dt><dd>{quote.slippageBps} bps</dd></>}
                {quote.feeBps !== undefined && <><dt>Reported fee</dt><dd>{quote.feeBps} bps</dd></>}
                {quote.platformFeeAtoms !== undefined && <><dt>Platform fee amount</dt><dd>{quote.platformFeeAtoms} atomic units</dd></>}
                {quote.signatureFeeLamports !== undefined && <><dt>Signature fee estimate</dt><dd>{quote.signatureFeeLamports} lamports</dd></>}
                {quote.prioritizationFeeLamports !== undefined && <><dt>Priority fee estimate</dt><dd>{quote.prioritizationFeeLamports} lamports</dd></>}
                {quote.rentFeeLamports !== undefined && <><dt>Rent estimate</dt><dd>{quote.rentFeeLamports} lamports</dd></>}
              </dl>
              <p className="chart-caption">Proceeds use Jupiter’s quoted output. Wallet-specific network and account costs are outside this estimate.</p>
              <h3 className="route-heading">Route</h3>
              {quote.route.length > 0 ? (
                <ol className="evidence-list">
                  {quote.route.map((hop, index) => (
                    <li key={`${hop.poolAddress ?? hop.routeAddress ?? "unknown"}-${index}`}>
                      <strong>{hop.label ?? "Unlabeled venue"}</strong>
                      {hop.bps !== undefined && <> · {formatNumber(hop.bps / 100, 2)}% of route</>}
                      <div className="mono">
                        {hop.poolAddress && scan.mode === "live" ? <a href={SOLANA + hop.poolAddress} target="_blank" rel="noreferrer">{hop.poolAddress} ↗</a> : hop.poolAddress ?? "Pool identifier unavailable"}
                        {hop.poolAddress && !exactMatches.some((pool) => pool.address === hop.poolAddress) && <span className="subtle">CoinGecko match unknown</span>}
                      </div>
                      {hop.routeAddress && hop.routeAddress !== hop.poolAddress && <div className="mono subtle">Route ID {hop.routeAddress}</div>}
                      {hop.inputMint && hop.outputMint && <div className="mono subtle">{hop.inputMint} → {hop.outputMint}</div>}
                    </li>
                  ))}
                </ol>
              ) : <p className="small muted">Jupiter returned no published route hops.</p>}
            </>
          ) : <p className="small muted">{sample?.reason ?? "No valid Jupiter quote was returned for this sample."}</p>}
        </section>
        <section>
          <h3>Exact route pool matches</h3>
          {exactMatches.length > 0 ? <PoolList pools={exactMatches} live={scan.mode === "live"} /> : <p className="small muted">No verified CoinGecko pool match for this quote.</p>}
        </section>
        <section>
          <h3>CoinGecko top pools</h3>
          {scan.topPools.length > 0 ? <PoolList pools={scan.topPools} live={scan.mode === "live"} /> : <p className="small muted">CoinGecko top pool data is unavailable.</p>}
          <p className="chart-caption">Reported reserves describe pool size. Executable proceeds come from the Jupiter quote.</p>
        </section>
        <section>
          <h3>Calculation</h3>
          <p className="small muted">The marked value is token quantity × CoinGecko token price. The quoted USD value is Jupiter output in USDC × CoinGecko USDC price. Discount is the difference divided by the marked value. A negative discount is a quoted premium.</p>
          {sample?.markedUsd && <p className="chart-caption mono">Marked USD {sample.markedUsd} · Quoted USDC {sample.quotedUsdc ?? "—"} · Discount {sample.discountPct ?? "—"}{sample.discountPct !== undefined && "%"}</p>}
        </section>
        <div className="evidence-link-list">
          <a href="https://solana.com/docs/rpc/http/gettokenaccountsbyowner" target="_blank" rel="noreferrer">Solana RPC ↗</a>
          <a href="https://docs.coingecko.com/reference/onchain-simple-price" target="_blank" rel="noreferrer">CoinGecko API ↗</a>
          <a href="https://developers.jup.ag/docs/api-reference/swap/order" target="_blank" rel="noreferrer">Jupiter Swap API ↗</a>
        </div>
      </div>
    </details>
  );
}
