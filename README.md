# ExitWatch

ExitWatch helps Solana holders estimate how much of one wallet position they could sell for USDC at a discount they choose. It compares live, size-specific Jupiter quotes with a CoinGecko price reference, then highlights the largest **tested** size that fits the limit.

**Live demo:** [ExitWatch](http://exitwatch.129-159-234-10.sslip.io/) · [Open the public demo wallets](http://exitwatch.129-159-234-10.sslip.io/api/demos)

Live wallet scans can take about five seconds on the Oracle free tier. Provider response times vary. The current demo hostname is a free IP-based alias; the site currently uses HTTP.

## The problem

A wallet balance multiplied by a market price is only a mark. It does not show what a trader might receive for selling a particular amount into current liquidity. A small swap and a full-position sale can get different routes and prices, especially for a thinly traded token.

## The solution

Enter a public Solana address, choose a holding, and set a maximum discount from the CoinGecko reference. ExitWatch checks several exact sale sizes with Jupiter and compares each returned USDC quote against the marked value. The result shows the largest qualifying size that was actually tested, its estimated proceeds, and the evidence behind the calculation.

The app is read-only: it does not connect to a wallet, sign transactions, or execute swaps.

## How to use it

1. Paste a Solana mainnet public address or choose one of the live examples below.
2. Select a holding from the wallet list.
3. Review the tested quote sizes and the largest one within the default 2% discount limit.
4. Change the limit to update the result from the same observations, or use **Test more sizes** for a bounded refinement.
5. Open **Quote evidence** to inspect the balance, reference prices and timestamps, Jupiter route, fees and impact fields, and CoinGecko pool context.

The chart shows measured quotes as individual points. It does not imply that an untested size will receive an interpolated result.

## Architecture

```mermaid
flowchart LR
  UI[Browser UI<br/>Next.js / React] -->|GET /api/demos| DemoRoute[/Demo route/]
  UI -->|POST /api/wallet| WalletRoute[/Wallet route/]
  UI -->|POST /api/scan| ScanRoute[/Scan route/]
  WalletRoute --> WalletService[Wallet service]
  ScanRoute --> ScanService[Scan service]
  ScanService --> WalletService
  WalletService --> Solana[Solana JSON-RPC]
  WalletService --> CGPrice[CoinGecko on-chain prices]
  ScanService --> CGPrice
  ScanService --> CGPools[CoinGecko pool context]
  ScanService --> Jupiter[Jupiter Swap V2 quotes]
```

The browser talks only to ExitWatch's same-origin API routes. The Node.js server validates request bodies, loads wallet balances, chooses and checks quote sizes, calculates discounts, and normalizes provider responses. Provider credentials stay in server environment variables and are never sent to the browser.

The wallet service briefly caches wallet lookups and deduplicates in-flight requests. The scan service keeps short-lived refinement sessions, quote observations, and request limits in process memory. Run one application process per VM; multiple independent processes would not share that state or the provider budgets.

## Technology

| Area | Technology |
| --- | --- |
| Web app and API | Next.js App Router, React, TypeScript, Node.js route handlers |
| Input validation | Zod |
| Token and quote math | `decimal.js` and `BigInt` atomic-unit arithmetic |
| Chart | Recharts |
| Wallet data | Solana mainnet JSON-RPC: native SOL, SPL Token, and Token-2022 accounts |
| Price and pool context | CoinGecko on-chain API for Solana |
| Size-specific quotes | Jupiter Swap V2 exact-in orders to Solana USDC |
| Verification | Vitest, ESLint, TypeScript, and a production build |

## Calculation and risk handling

```text
token amount = input atomic units / 10^token decimals
marked USD = token amount × CoinGecko token price in USD
quoted USD = Jupiter USDC output / 10^6 × CoinGecko USDC price in USD
discount % = 100 × (marked USD − quoted USD) / marked USD
```

ExitWatch compares the quote with a CoinGecko mark; that discount is different from Jupiter's reported price impact, slippage threshold, and fees. Those values are labeled separately. Pool reserves and volume are context, not a promise of executable depth. Wallet-specific network fees and account creation costs are outside the proceeds estimate.

Each sale size can use a different route. Quotes expire, prices move, and an observed quote is not a guaranteed fill. Missing or stale reference prices leave discount eligibility unknown. The app reports no-route, provider-error, and skipped-size outcomes instead of treating them as zero proceeds. A negative discount means the quote is above the reference mark.

The wallet view covers liquid balances returned by the wallet's token accounts. Frozen balances and unsupported or transfer-affecting Token-2022 extensions are excluded from the scan ceiling. Assets deposited in protocols are not included. Native SOL is a theoretical sale ceiling because the wallet may need SOL for fees and account costs.

## Live examples

These addresses are public mainnet wallets; balances, prices, and routes change over time.

| Example | Wallet | Position |
| --- | --- | --- |
| Liquid control | [`H4yiPhdSsmSMJTznXzmZvdqWuhxDRzzkoQMEWXZ6agFZ`](https://explorer.solana.com/address/H4yiPhdSsmSMJTznXzmZvdqWuhxDRzzkoQMEWXZ6agFZ) | Native SOL |
| Thin position | [`7dD5QNHJnrXt2HyFKLLcbu7ogd1VQ7sHxDoKu1SKXTa4`](https://explorer.solana.com/address/7dD5QNHJnrXt2HyFKLLcbu7ogd1VQ7sHxDoKu1SKXTa4) | PQC Token-2022 |

## Screenshots

The screenshots use clearly labeled synthetic examples so the layout can be reviewed without relying on a particular market snapshot.

![Thin fixture with refined sale sizes and quote evidence](docs/screenshots/thin-desktop.png)

![Liquid fixture with the full position inside the 2% limit](docs/screenshots/liquid-desktop.png)

![Mobile fixture with the decision and threshold above the chart](docs/screenshots/thin-mobile.png)

## Data sources and attribution

CoinGecko on-chain prices provide the token and USDC USD references used in the discount calculation. CoinGecko pool data supplies top-pool context and exact-address matches where Jupiter exposes a compatible pool identifier. Attribution and source links appear in the app alongside the relevant data.

[CoinGecko on-chain price API](https://docs.coingecko.com/reference/onchain-simple-price) · [CoinGecko top pools](https://docs.coingecko.com/reference/top-pools-contract-address) · [Solana token-account RPC](https://solana.com/docs/rpc/http/gettokenaccountsbyowner) · [Jupiter Swap V2 order](https://developers.jup.ag/docs/api-reference/swap/order)

## Run locally

Use Node.js 22.16 or later and npm 10 or later. Development was verified with Node.js 24 and npm 11.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. In PowerShell, create the local environment file with `Copy-Item .env.example .env.local`.

| Environment variable | Purpose |
| --- | --- |
| `SOLANA_RPC_URL` | Solana mainnet JSON-RPC endpoint. Defaults to the public RPC endpoint for local use; use a provisioned endpoint for a public deployment. |
| `COINGECKO_API_KEY` | Server-side CoinGecko Pro key with the required Solana on-chain price and pool endpoints. |
| `JUPITER_API_KEY` | Optional server-side Jupiter Swap V2 key. The keyless API has a lower throughput budget. |
| `EXITWATCH_LIQUID_DEMO_OWNER`, `EXITWATCH_LIQUID_DEMO_ASSET` | Optional pair to override the liquid example. |
| `EXITWATCH_THIN_DEMO_OWNER`, `EXITWATCH_THIN_DEMO_ASSET` | Optional pair to override the thin example. |
| `EXITWATCH_ENABLE_FIXTURES` | Set to `1` to expose labeled synthetic examples for local UI and arithmetic checks. Keep disabled on the public app. |
| `EXITWATCH_CLIENT_IP_HEADER` | Optional header name supplied and overwritten by a trusted reverse proxy for per-client request limits. |

Asset IDs use `native` for SOL, `spl-token:<mint>` for classic SPL holdings, and `token-2022:<mint>` for Token-2022 holdings. Never commit `.env.local` or provider credentials. If CoinGecko access is unavailable or expires, Jupiter quotes can still be shown, but the app cannot calculate discount eligibility until a valid key with the needed endpoints is configured.

## Verify

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

With the app running, the probe independently checks normalized amounts and discount math:

```sh
npm run probe -- http://localhost:3000 --fixtures
npm run probe -- http://localhost:3000 --live-demos
npm run probe -- http://localhost:3000 WALLET_ADDRESS ASSET_ID
```

The live probe requires at least two quotes and a fresh CoinGecko snapshot. Add `--quotes-only` to verify wallet data and Jupiter quotes when CoinGecko access is unavailable. The probe avoids printing provider credentials and wallet addresses.

## Deploy on Oracle Cloud

Run the app on a Linux VM with Node.js 24 or later behind nginx. Install from the lockfile, configure the provider variables in a server-only environment file, build with `npm run build`, and run one `npm run start -- --hostname 127.0.0.1 --port 3000` process under systemd. Configure the service to start after boot and restart on failure. nginx should proxy to `127.0.0.1:3000`; expose only the required web ports publicly and restrict SSH to trusted addresses.

On the current VM, the systemd service reads `/etc/exitwatch.env`. Edit it on the server, keep it readable only by the service and administrators, then restart and check the app:

```sh
sudoedit /etc/exitwatch.env
sudo systemctl restart exitwatch
sudo systemctl is-active exitwatch nginx
curl -i http://127.0.0.1/api/demos
```

Keep one app process because rate limits, caches, in-flight request deduplication, and refinement sessions are in memory. For a public production deployment, use a domain with HTTPS and confirm both the cloud network rules and VM firewall allow the web traffic.
