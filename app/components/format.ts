import Decimal from "decimal.js";

export function formatNumber(value: string | number | undefined, digits = 4) {
  if (value === undefined) return "—";
  const number = new Decimal(value);
  const fractionDigits = !number.isZero() && number.abs().lt(1)
    ? Math.max(digits, Math.min(18, -number.e + 2))
    : digits;
  const [whole, fraction] = number.toFixed(fractionDigits).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fractionWithoutZeros = fraction?.replace(/0+$/, "");
  return fractionWithoutZeros ? `${grouped}.${fractionWithoutZeros}` : grouped;
}

export function formatUsd(value: string | undefined) {
  return value === undefined ? "—" : `$${formatNumber(value, 2)}`;
}

export function formatPercent(value: string | number | undefined, digits = 2) {
  return value === undefined ? "—" : `${formatNumber(value, digits)}%`;
}

export function shortAddress(address: string) {
  return `${address.slice(0, 5)}…${address.slice(-5)}`;
}

export function formatTime(value: number) {
  return new Date(value).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

export function formatAge(value: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - value) / 1000));
  return seconds < 60 ? `${seconds}s ago` : `${Math.floor(seconds / 60)}m ago`;
}
