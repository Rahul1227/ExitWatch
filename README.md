# ExitWatch

ExitWatch estimates how much of one Solana wallet holding you could sell for USDC within a discount you choose. Paste a public mainnet address, select a holding, and compare size-specific Jupiter quotes with a CoinGecko USD reference. The decision card shows the largest qualifying amount the app actually tested. It updates immediately when you change the limit.

## Hackathon build and demo status

The distinct feature built for the CoinGecko × Superteam Long Tail Solana Hackathon is wallet-to-position exit sizing: live Solana balances are priced with CoinGecko’s on-chain API, then checked against exact-size Jupiter quotes into USDC. The project history records the implementation beginning December 8, 2026, within the stated December 1–15 build window.

- Live app: [ExitWatch on Oracle Cloud](http://129.159.234.10/). The public `/api/demos` endpoint returned HTTP 200 on December 9, 2026. The app currently uses HTTP; add a domain and TLS before treating this URL as production-grade.
- Demo video: pending.
- User trial and genuine live screenshots: pending. Screenshots below are labeled synthetic fixtures and are not evidence of current market results.

This is a read-only estimate, not an executed trade or a promise that a route remains available. Each displayed sale size is an observed quote, and providers, liquidity, and prices can change.

## Screenshots

These captures show the local app using labeled synthetic examples.

![Thin fixture with refined sale sizes and quote evidence](docs/screenshots/thin-desktop.png)

![Liquid fixture with the full position inside the 2% limit](docs/screenshots/liquid-desktop.png)

![Mobile fixture with the decision and threshold above the chart](docs/screenshots/thin-mobile.png)

## Run locally

Use Node.js 22.16 or later and npm 10 or later. Development was verified on Node.js 24 and npm 11.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. On PowerShell, use `Copy-Item .env.example .env.local` to create the local configuration.

| Environment variable | Purpose |
| --- | --- |
| `SOLANA_RPC_URL` | Solana mainnet JSON-RPC endpoint. Defaults to Solana's public endpoint for local use. Set a provisioned endpoint for a public deployment. |
| `COINGECKO_API_KEY` | Pro key with on-chain Analyst access. Set it server-side to calculate the discount and load pool context. |
| `JUPITER_API_KEY` | Server-side Swap V2 key. The keyless API has a lower throughput budget. |
| `EXITWATCH_LIQUID_DEMO_OWNER`, `EXITWATCH_LIQUID_DEMO_ASSET` | Override the liquid shortcut with a verified public wallet and asset ID. |
| `EXITWATCH_THIN_DEMO_OWNER`, `EXITWATCH_THIN_DEMO_ASSET` | Override the thin shortcut with a verified public wallet and asset ID. |
| `EXITWATCH_ENABLE_FIXTURES` | Set to `1` to run labeled synthetic examples locally. |
| `EXITWATCH_CLIENT_IP_HEADER` | Client-IP header overwritten by your trusted reverse proxy. With no header configured, requests share the anonymous bucket. |

Asset IDs are `native` for SOL, `spl-token:<mint>` for classic SPL holdings, and `token-2022:<mint>` for Token-2022 holdings. Synthetic fixtures are useful for checking the UI and arithmetic without credentials. The wallet address field always uses live data unless a fixture shortcut was explicitly selected. On the Oracle free tier, live wallet scans can take about 5 seconds; provider response times vary.

The built-in live shortcuts load native SOL and PQC from public Solana addresses. Results vary as holdings, prices, and liquidity change. [SOL wallet](https://explorer.solana.com/address/H4yiPhdSsmSMJTznXzmZvdqWuhxDRzzkoQMEWXZ6agFZ) · [PQC wallet](https://explorer.solana.com/address/7dD5QNHJnrXt2HyFKLLcbu7ogd1VQ7sHxDoKu1SKXTa4)

## How CoinGecko API is used

The server batches exact Solana mint lookups in CoinGecko's on-chain price endpoint. Each scan uses one reference snapshot for the input token and output USDC. It uses the actual CoinGecko USDC/USD price in the comparison. CoinGecko pool results supply 24-hour volume and reported USD reserves as context. The evidence view identifies exact pool-address matches where Jupiter exposes a compatible identifier.

```text
marked USD = input atoms / 10^input decimals × token reference USD
quoted USD = output atoms / 10^6 × USDC reference USD
discount % = 100 × (marked USD − quoted USD) / marked USD
```

The app keeps atomic quantities as strings when crossing API boundaries and uses BigInt and decimal arithmetic before formatting values. If the complimentary Analyst key expires, set `COINGECKO_API_KEY` to a replacement plan key with the required on-chain endpoints. Without access, valid Jupiter proceeds can still appear and discount eligibility is unknown.

[CoinGecko on-chain price API](https://docs.coingecko.com/reference/onchain-simple-price) · [CoinGecko pool API](https://docs.coingecko.com/reference/top-pools-contract-address)

## How Solana is used

The server queries Solana mainnet for native lamports and both token-account programs. It combines accounts by mint and program and displays native SOL separately from wrapped SOL. The scan uses Jupiter Swap V2 quote-only exact-in orders into the Solana USDC mint. It probes 10%, 25%, 50%, 75%, and 100% of the eligible balance where representable, with one small probe or bounded refinement when applicable. Each quote has its own route and time.

Frozen accounts are excluded from the eligible balance. Token-2022 holdings are quote-eligible when both the mint and account have verified compatible extensions. Quote eligibility covers mints with token metadata and metadata pointers, and accounts with immutable owners. Unknown or transfer-affecting extensions and unavailable mint details are excluded. Assets deposited in protocols are outside wallet coverage. A native SOL balance is a theoretical ceiling because a wallet may need SOL for fees and account costs. Quote proceeds are estimates and can differ from execution. Jupiter's price impact, quote slippage and fee fields are separate from discount to the CoinGecko mark.

[Solana token account RPC](https://solana.com/developers/docs/rpc/http/gettokenaccountsbyowner) · [Jupiter Swap V2 order](https://developers.jup.ag/docs/api-reference/swap/order)

## Verify

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

With the server running, verify normalized balances, orders, and discount math independently against both examples or a live wallet:

```sh
npm run probe -- http://localhost:3000 --fixtures
npm run probe -- http://localhost:3000 --live-demos
npm run probe -- http://localhost:3000 WALLET_ADDRESS ASSET_ID
```

The live probe requires at least two successful quotes and a fresh price snapshot for both assets. Append `--quotes-only` to check RPC balances and raw Jupiter quotes when Analyst access is unavailable. The probe prints atomic balance and normalized quote evidence while keeping credentials and wallet addresses out of output.

## Deployment

### Oracle Cloud Infrastructure

Deploy ExitWatch on an OCI Linux compute instance with Node.js 24 or later. Clone the repository, install dependencies, set the three provider credentials in `.env.local`, build, then run `npm run start -- --hostname 0.0.0.0` behind a TLS reverse proxy. The start process reads `PORT` through Next.js when provided by the deployment environment. Keep the instance to one application process for in-memory request limits, provider budgets, cache, and refinement state. Configure the OCI subnet security list and operating system firewall to allow public HTTPS traffic to the reverse proxy. Keep SSH restricted to your trusted source addresses.

Configure a systemd service so Next.js starts at boot and restarts after failure. Set `WorkingDirectory` to the cloned repository and set the environment file to its `.env.local`. Set the service user to a dedicated non-root account.

For Oracle's Always Free eligible instance types, confirm current account, region, and capacity eligibility in the OCI console before provisioning. [OCI Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
