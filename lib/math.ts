import Decimal from "decimal.js";
import { USDC_MINT, type PriceSnapshot, type Sample } from "./types";

// Amounts originate as u64s and provider prices are decimal strings. Keep
// enough precision to multiply them without rounding at token scale.
const Quantity = Decimal.clone({ precision: 96 });

export function parsePrice(price: string | undefined | null): Decimal | null {
  if (!price || price.length > 80 || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(price)) return null;
  const value = new Quantity(price);
  return value.isFinite() && value.isPositive() && !value.isZero()
    && value.precision() <= 64 && Math.abs(value.e) <= 255 ? value : null;
}

export function atomicToDecimal(atoms: string | bigint, decimals: number): string {
  return new Quantity(`${atoms}e-${decimals}`).toFixed();
}

export function markedValue(atoms: string, decimals: number, priceUsd: string | null): string | null {
  const price = parsePrice(priceUsd);
  if (!price) return null;
  return new Quantity(atomicToDecimal(atoms, decimals)).mul(price).toFixed();
}

export function salePercent(inputAtoms: string, balanceAtoms: string): string {
  if (BigInt(balanceAtoms) === 0n) return "0";
  return new Quantity(inputAtoms).mul(100).div(balanceAtoms).toFixed();
}

export function calculateDiscount(markedUsd: string | null, quoteUsd: string | null): string | null {
  if (markedUsd === null || quoteUsd === null) return null;
  const mark = new Quantity(markedUsd);
  if (mark.isZero()) return null;
  return mark.minus(quoteUsd).mul(100).div(mark).toFixed();
}

export function meetsDiscountLimit(
  markedUsd: string,
  quoteUsd: string,
  thresholdBps: number,
): boolean {
  const mark = new Quantity(markedUsd);
  if (mark.isZero()) return false;
  // Cross multiplication avoids dividing a repeating decimal near the limit.
  return new Quantity(quoteUsd).mul(10_000).gte(mark.mul(10_000 - thresholdBps));
}

export function sampleQualifies(
  sample: Sample,
  reference: PriceSnapshot | undefined,
  thresholdBps: number,
): boolean | null {
  if (sample.status !== "quoted" || !sample.quotedUsdc || !sample.markedUsd) return null;
  const usdcPrice = parsePrice(reference?.prices[USDC_MINT]?.usd);
  if (!usdcPrice) return null;
  const quoteUsd = new Quantity(sample.quotedUsdc).mul(usdcPrice).toFixed();
  return meetsDiscountLimit(sample.markedUsd, quoteUsd, thresholdBps);
}
