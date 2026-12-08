# ExitWatch build plan

**Event:** CoinGecko × Superteam Long Tail Solana Hackathon  
**Track:** Trading & Financial Markets  
**Build window:** December 1–15, 2026. Check the exact closing time on the listing and aim to submit by December 14.  
**Analyst API claim deadline:** December 12 at 23:59 UTC, or December 13 at 5:29 a.m. IST. Access runs through December 31. [Claim access](https://tally.so/r/4arjxO).

## 1. Product and scope

**Pitch:** Paste a Solana wallet, pick a token, and see the largest tested amount you could sell for USDC within a discount you choose.

**Primary user:** A Solana trader holding a thinly traded token who needs to raise USDC and wants to size the sale before opening a swap app.

A wallet's displayed value is the balance multiplied by a reference price. A trader selling a large position into thin liquidity may get substantially less per token. ExitWatch shows how the proceeds and discount change with size. A wallet-wide exit valuation already exists in products such as [Zaexa](https://zaexa.com/exit) and [Before It Rugs](https://beforeitrugs.com/exit-value/). Lead with size selection against a user-defined limit and show the exact live quote that supports the result.

### Required release

- Paste a public Solana mainnet address and load its liquid wallet holdings.
- Select one position and see its CoinGecko reference price, balance, and marked value.
- Get live Jupiter quotes into Solana USDC for 10%, 25%, 50%, 75%, and 100% of the selected position where the balance and routing permit. Add a smaller probe and limited refinement as described below.
- Change the maximum discount, defaulting to 2%. Highlight the largest tested qualifying size, its quoted proceeds, and how much of the position that size represents.
- Show the route, quote timestamps, CoinGecko reference and pool context, and coverage gaps.
- Provide public demo wallet shortcuts with a liquid control and a thinly traded position. Use real discovered examples. Allow judges to paste their own address.
- Publish a live app, public repo, README, and public demo video.

Keep the release read-only. Alerts, signing, automatic trading, AI commentary, positions locked in DeFi, and a wallet-wide liquidation total are outside the release. Independent token quotes can use the same liquidity, so a sum of those quotes would misrepresent a combined sale.

## 2. Official judging criteria and our evidence

The [official Trading listing](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data) lists five criteria. It also asks whether a Trading entry gets the numbers right and makes risk visible.

| Criterion | What ExitWatch delivers | Evidence for judges |
| --- | --- | --- |
| Usefulness | A trader can size a sale from a real wallet against a limit they set. | Two live positions produce different outcomes for the same limit. A trial user can find the result and explain what it means without help. |
| CoinGecko data at work | CoinGecko prices drive the baseline, the discount calculation, and which quotes qualify. Its pool data gives market context. | Trace a result to the displayed reference price, USDC price, quote amount and timestamp. |
| Execution | The complete flow runs from a public link and can be reproduced using the README. | A clean clone, working deployed flow, focused tests, and clear states for unavailable data. |
| Solana integration | Read live wallet balances by mint from Solana mainnet and request routes for those mints in Solana liquidity pools. | Show the wallet, mint, and route with explorer or pool links. A transaction is optional under the rules. |
| Design and demo | A clear decision card, a readable size comparison, and an evidence drawer. | A judge changes the threshold and understands the result in seconds. The public video is under three minutes. |

**Trading track checks:** Use exact token units, label quoted proceeds as estimates, separate market discount from slippage, expose stale and unquoted data, and show what the app actually checked.

## 3. User experience

### Wallet view

- Give the user an address field, an **Analyze wallet** button, and two labeled demo shortcuts. Validate a Solana public key without requiring it to be on curve.
- Show token name or mint fallback, balance, CoinGecko-marked value where available, and supported status. Link exact mints to a mainnet explorer. Sort priced holdings by marked value and keep unpriced holdings accessible.
- Change to the position view when the user selects a holding. Run only one position scan at a time.

### Position view

- Lead with **Largest tested within your limit**, showing token units, percent of holding, expected USDC, and discount. Add a snapshot timestamp and refresh action.
- Place a 2% default input near the result. Adjust the result immediately from the latest valid samples when the limit changes. Offer **Test more sizes** for explicit targeted refinement while the current scan remains fresh.
- Plot tested sale size on the x-axis and discount to the reference on the y-axis. Show the limit as a labeled line. Keep unknown points out of the plotted numeric series and list them in the table. Use markers for measured sizes and avoid suggesting that connecting lines guarantee an intermediate result.
- Include a responsive table with size, marked USD, quoted USDC, discount, and status. Provide an evidence drawer for raw inputs, route, matching pools, source links, and time.
- Provide explicit states for scanning, empty wallet, invalid address, unsupported asset, missing reference price, no route, provider error, stale result, no tested size within limit, and full position within limit. Preserve partial data and explain what is missing. On mobile, keep the decision card and threshold above the chart.

## 4. Data and architecture

Default stack for a new repo: Next.js App Router, TypeScript, a small chart library, Zod at API boundaries, decimal.js or equivalent for decimal arithmetic, Vitest, and a deploy target that supports Node route handlers. Reuse existing project conventions if the repo already provides these capabilities. A database and wallet adapter are unnecessary for the core flow.

| Provider | Use | Implementation |
| --- | --- | --- |
| Solana RPC | Native SOL and wallet token balances | Use [getBalance](https://solana.com/docs/rpc/http/getbalance) and [getTokenAccountsByOwner](https://solana.com/docs/rpc/http/gettokenaccountsbyowner). Query the SPL Token and Token-2022 programs, request parsed data, and group by mint and program. Keep atomic units as strings across the API boundary and BigInt for arithmetic. |
| CoinGecko Analyst REST | USD baseline and selected-token pool context | Batch [on-chain price lookups](https://docs.coingecko.com/reference/onchain-simple-price) by exact mint on network `solana`, including output USDC and the wrapped SOL mint for SOL pricing. Use [top pools](https://docs.coingecko.com/reference/top-pools-contract-address) and [pool details](https://docs.coingecko.com/reference/pool-address) for reserves, volume and exact route matches where possible. |
| Jupiter Swap V2 | Live size-specific quotes | Use [GET /swap/v2/order](https://developers.jup.ag/docs/api-reference/swap/order) with `inputMint`, mainnet USDC `outputMint`, and exact-in atomic `amount`. Omit `taker` for quote-only requests. Verify returned mint and amounts, and normalize only documented response fields. Use the provider key server-side. |

- Use `POST /api/wallet` with a validated owner address. Return balances, asset statuses, reference prices and freshness metadata. Return partial results if one provider or token-program lookup fails and disclose incomplete coverage.
- Use `POST /api/scan` with owner, selected asset, and threshold in basis points. Resolve the selected asset and balance from the server-side wallet lookup or short-lived cache. The server chooses probe sizes and fixes the output mint. Reject unrelated mints and invalid request parameters. The same scan service can handle explicit refinement using bounded, fresh scan inputs and server-validated observations.
- Keep provider clients, quantity/discount math, and probe selection in separate modules. Add `SOLANA_RPC_URL`, `COINGECKO_API_KEY`, and `JUPITER_API_KEY` placeholders to `.env.example`. Keep all credentials server-side, ignore local env files, and redact credentials and wallet addresses from logs.
- Represent native SOL and wrapped SOL as separate rows. Use the wrapped SOL mint for native SOL quotes. Label the native SOL balance a theoretical input ceiling because a wallet may need SOL for fees and account costs. Label USDC as already in the output asset and omit a USDC-to-USDC quote.
- Exclude zero balances and keep frozen or known nontransferable amounts out of the scan ceiling. List them with their status. For Token-2022 extensions, wrapped or staked assets, and holdings spread across accounts, distinguish wallet balance and quote-only market estimates from verified spendability. Defer unsupported extensions explicitly. Never claim to enumerate positions deposited in other protocols.
- Match route pools by exact address when Jupiter exposes a compatible pool identifier. An unmatched pool remains unknown. Show the token's top pools separately as context, and use reported USD reserves as context rather than treating them as sell-side depth. Holder concentration and mint authority can appear as optional risk flags if verified, independent of the quote discount.
- Bound concurrent scans and quote requests to the provisioned API quota, with a public per-client request limit and a provider-wide budget. Use a shared limiter if the deployed app runs on multiple instances. Deduplicate in-flight requests, honor `Retry-After`, cap retries and timeouts, and stop expanding a scan when its request or time budget is exhausted. Surface partial completion rather than blocking the whole result.

## 5. Calculation and quote selection

Use exact mint decimals from RPC, and decode output using the configured mainnet USDC mint decimals. Compute with unrounded decimal values. Round only for presentation.

```text
inputTokens = inputAtoms / 10^inputDecimals
quotedUSDC = outputAtoms / 10^usdcDecimals
markedUSD = inputTokens × coingeckoTokenPriceUSD
quoteUSD = quotedUSDC × coingeckoUSDCPriceUSD
discountPct = 100 × (markedUSD - quoteUSD) / markedUSD
```

- Use a single CoinGecko reference snapshot for comparisons within one scan. Store when it was retrieved and show an upstream timestamp where supplied. Where USDC or token pricing is missing or stale, show the raw USDC quote and mark discount and eligibility unknown. A negative discount is a quoted premium.
- The discount compares a quote to the CoinGecko mark. Jupiter's reported price impact, applied slippage threshold, and fee estimates are distinct fields. Display them separately when reliable, include units, and explain whether the displayed proceeds include wallet-specific network or account costs. Do not subtract a fee twice.
- Fetch the base five sizes. Convert fractions to atomic units by rounding down, skip zero, deduplicate identical sizes, and cap at the eligible balance. If no base size qualifies, try 1% or the smallest positive representable size below 10% if available.
- If a qualifying size has a larger tested failing neighbor, sample up to two or three additional sizes in that interval, subject to rate and time budgets. A larger failed request with unknown status is not a confirmed failing neighbor. Routes may change between sizes, so select the largest qualifying observed sample across **all** valid samples. Never claim a mathematical maximum or infer a quote at an untested size.
- For stale data, an overall deadline, or a size with no valid quote, display the reason. Mark results partial whenever planned sizes were skipped due to provider failures or limits. Show **No tested size met the limit** only when there are valid measured discounts and none qualifies. If there are zero valid discounts, show that eligibility could not be calculated.
- Initial settings to verify against real provider behavior: mark a completed quote scan stale 30 seconds after its oldest successful sample, or sooner if a documented expiration applies. Keep the reference age visible and start with a 60-second freshness limit for the price snapshot. Do not combine expired samples with fresh ones for the headline result. Freeze a distinct replay mode only if needed, show original capture times and label it **Recorded snapshot** throughout.

## 6. Build order and checkpoints

| Date | Work | Exit condition |
| --- | --- | --- |
| Dec 8 | Claim CoinGecko access, set up Jupiter and RPC, build a thin integration probe. Find candidate wallets and positions. | One real mint has a CoinGecko price and multiple valid Jupiter quotes. Confirm response schemas and rate limits with actual requests. |
| Dec 9 | Implement provider adapters, wallet loading, math and scan selection. | One command or API request returns a traceable result for a real liquid and thin position. Tests cover unit conversions and missing data. |
| Dec 10 | Build the wallet and position screens, chart, result card, and evidence drawer. | End-to-end live flow in the browser. Threshold changes update the result and unknown values stay visible. |
| Dec 11 | Add coverage states, request budgets, and source attribution. Deploy a preview. | Working public URL. Mobile and desktop flows pass. A new visitor can use both examples without credentials. |
| Dec 12 | Test the demo against current liquidity and get one trader or teammate to try it. Fix confusing labels or slow states. | Demo wallets are real and reliable, comparisons are reproducible, and the result is understandable without coaching. |
| Dec 13–14 | Finish the README, capture screenshots, record the demo, and run submission checks. | Public repo, working public app, accessible video under three minutes, and submission ready before the official close. |

If key access or the initial thin-token example is delayed, implement and test with clearly labeled fixtures while locating a replacement. Preserve genuine live integration as the release requirement. Cut optional pool overlays and extra refinement before cutting source timestamps, missing-data states, or the two working examples.

## 7. Verification and definition of done

- **Calculation tests:** 6- and 9-decimal assets, very large atomic values, duplicate fractional sizes, 2% inclusive boundary, negative discount, USDC away from $1, invalid or missing price, and out-of-order or non-monotonic quotes.
- **Provider tests:** Schema changes, mismatched input or output, incomplete and frozen balances, no route, missing pool matches, stale observations, timeouts and HTTP 429. Exercise a partial scan with a larger unknown result and a smaller observed qualifying result.
- **Reproducibility:** A fresh clone can install and run with documented Node/package-manager versions, scripts, and its own keys. Run lint, typecheck, unit tests, and production build. Verify the hosted demo in an incognito browser and on mobile. Check provider budgets under two simultaneous scans.
- **Evidence:** Capture two genuine comparison scans and spot-check the displayed discount against the recorded inputs. A fixture can prove calculations in tests and a recorded snapshot can demonstrate a past run when labeled. The public live path must still work. Document any coverage deliberately excluded.
- **Secrets:** Check staged files, history and public build output for exposed tokens before making the repo public. Avoid dumping upstream headers, credentials or raw provider error bodies into the browser or README.

## 8. Demo and submission

| Time | Demo story |
| --- | --- |
| 0:00–0:25 | Open with the problem and load a real Solana wallet. Pick the thin token and show its displayed value. |
| 0:25–1:15 | Run the live scan. Show the gap between small and full-size quotes, then adjust the discount limit and show how the qualifying size changes. |
| 1:15–1:50 | Run the liquid control to show the same workflow on a deeper market. |
| 1:50–2:30 | Open the evidence drawer. Point out CoinGecko's reference price and pool context, Solana balances, Jupiter quotes, and what happens when a quote is missing. |
| 2:30–2:50 | Close with the decision the trader can make, the live URL, and the repo. |

- [ ] Submit only to Trading & Financial Markets. Use work built in the event window. If reusing an existing project, document the distinct feature built from December 1 onward.
- [ ] Include a public live app URL, public GitHub repository, and public-link YouTube, Loom or X demo video of at most three minutes.
- [ ] Include setup steps, `.env.example`, separate **How CoinGecko API is used** and **How Solana is used** README sections, and two to four real screenshots or GIFs.
- [ ] Attribute CoinGecko wherever its data is displayed. Follow the [official attribution guide](https://brand.coingecko.com/).
- [ ] Confirm the deadline and all three URLs on the [Trading submission page](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data). Recheck them from a signed-out browser before submission.
- [ ] Document what happens when the complimentary Analyst key expires and which credentials a judge or maintainer needs for a fresh deployment.

## 9. First instruction for Codex

Read this plan and inspect the current repo. Start with the December 8 integration checkpoint. Build a small probe using server-side credentials, normalize one real response from each provider, and verify the discount calculation against the documented units. Then implement the wallet-to-position flow before polishing the interface. Use labeled test fixtures when credentials are unavailable and state which live checks remain. Keep a short implementation checklist in this file, run the verification commands before marking an item complete, and report the real evidence behind each finished milestone.

### Implementation checklist

- [x] Discover and probe real example holdings. The local production build verified the native SOL and six-decimal PQC demo holdings on December 8. At 10% and 100%, SOL quoted 1,092.330384 and 10,924.835718 USDC. PQC quoted 137.301164 and 1,274.518373 USDC. For PQC, the mint and token account passed the metadata-only Token-2022 compatibility checks.
- [x] Exercise the wallet and scan APIs through both labeled fixtures. The independent probe checked five liquid and six thin discounts from raw amounts and a shared fixture reference. At 2%, it selected 100% and 25% of those fixture positions. The thin scan preserved an unquoted 75% row.
- [x] Verify the full live app against an authenticated CoinGecko Analyst snapshot. The December 8 probe at 11:20 UTC independently checked five SOL and seven PQC discounts. The full SOL holding qualified at the 2% limit, quoting 10,971.273959 USDC. The largest qualifying PQC sample was 21.25% of the holding, quoting 289.171883 USDC at a 1.82% discount. The browser showed 20 CoinGecko top pools for each position and updated eligibility when the discount limit changed.
- [x] Run a clean dependency install, lint, typecheck, 34 automated tests, and a production build. Repeat the desktop and mobile fixture flow after fixing raw-decimal overflow in the evidence drawer. Verify threshold changes, refinement, no-route visibility, and quote expiry. Verify both real shortcuts in Chromium with raw quotes and missing-reference disclosure. Capture three fixture-labeled screenshots for the README.
- [x] Publish the repository and make the public Oracle HTTP endpoint reachable. On December 9, the VM had nginx bound to `0.0.0.0:80`, but INPUT allowed only loopback and SSH before a blanket REJECT. Adding `-p tcp --dport 80 -j ACCEPT` ahead of the REJECT changed the public `/api/demos` check from timeout to HTTP 200. The firewall rule is currently active; persistence across reboot still needs confirmation.
- [x] Configure the existing `COINGECKO_API_KEY` in `/etc/exitwatch.env` on OCI and restart `exitwatch`. The service reported `active`. The December 9 public probe independently verified five fresh SOL discounts and seven fresh PQC discounts against the CoinGecko token and USDC prices. At a 2% limit, the full 181.998878985 SOL position qualified; the largest qualifying PQC sample was 7,386,159.449957 tokens (37.5% of the wallet balance), quoting 561.544885 USDC at a 1.49% discount. The scan correctly remains marked partial because some Jupiter route hops have no exact CoinGecko pool match; the SOL wallet also has an unrelated holding with no fresh CoinGecko price.
- [ ] Add a provisioned `SOLANA_RPC_URL` and `JUPITER_API_KEY` to `/etc/exitwatch.env` if public-provider capacity requires them. Both examples currently returned valid live balances and quotes using the configured fallbacks.
- [ ] Add a domain and TLS, confirm firewall rule persistence, test the public app in a signed-out browser and on mobile, capture two genuine live comparison screenshots, and get a trader or teammate to try the comparison.
- [ ] Record and publish the public demo video (three minutes maximum), then submit the app, repo, and video links to Trading & Financial Markets before the official close.
