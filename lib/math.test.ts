import { describe, expect, it } from "vitest";
import { atomicToDecimal, calculateDiscount, markedValue, meetsDiscountLimit } from "./math";
import { baseProbes, largestQualifying, refinementProbe, smallProbe } from "./probes";

describe("atomic quantity and discount", () => {
  it("preserves 6- and 9-decimal atomic units above Number.MAX_SAFE_INTEGER", () => {
    expect(atomicToDecimal("18446744073709551615", 6)).toBe("18446744073709.551615");
    expect(atomicToDecimal("18446744073709551615", 9)).toBe("18446744073.709551615");
    expect(markedValue("18446744073709551615", 9, "2.125")).toBe("39199331156.632797181875");
  });

  it("classifies the inclusive 2% boundary using unrounded inputs", () => {
    expect(calculateDiscount("100", "98")).toBe("2");
    expect(meetsDiscountLimit("100", "98", 200)).toBe(true);
    expect(meetsDiscountLimit("100", "97.999999999999999999999", 200)).toBe(false);
    expect(meetsDiscountLimit("100", "98.000000000000000000001", 200)).toBe(true);
  });

  it("uses the observed USDC reference and preserves a quoted premium", () => {
    expect(calculateDiscount("100", markedValue("100000000", 6, "0.98"))).toBe("2");
    expect(calculateDiscount("100", markedValue("100000000", 6, "1.001"))).toBe("-0.1");
  });

  it("keeps missing or invalid marks unknown", () => {
    for (const invalid of [null, "", "0", "-4", "NaN", "Infinity", "2e-1000"]) {
      expect(markedValue("1000", 6, invalid)).toBeNull();
    }
    expect(calculateDiscount(null, "1")).toBeNull();
    expect(calculateDiscount("1", null)).toBeNull();
    expect(calculateDiscount("0", "0")).toBeNull();
  });
});

describe("atomic probe selection", () => {
  it("rounds down, deduplicates, excludes zero, and caps at the available balance", () => {
    expect(baseProbes(3n)).toEqual([1n, 2n, 3n]);
    expect(baseProbes(100n, 36n)).toEqual([10n, 25n, 36n]);
    expect(baseProbes(12n, 0n)).toEqual([]);
    expect(smallProbe(30n, 30n, new Set())).toBe(1n);
    expect(smallProbe(30n, 30n, new Set([1n]))).toBeNull();
    expect(smallProbe(10n, 10n, new Set())).toBeNull();
  });

  it("selects the largest observed passing size across unsorted and non-monotonic quotes", () => {
    const sizes = [
      { atoms: 100n, qualifies: null },
      { atoms: 75n, qualifies: true },
      { atoms: 25n, qualifies: true },
      { atoms: 50n, qualifies: false },
    ];
    expect(largestQualifying(sizes)?.atoms).toBe(75n);
    expect(refinementProbe(sizes)).toBeNull();
  });

  it("refines around a confirmed failure while leaving unknown amounts unclassified", () => {
    const sizes = [
      { atoms: 100n, qualifies: false },
      { atoms: 25n, qualifies: true },
      { atoms: 50n, qualifies: null },
    ];
    expect(refinementProbe(sizes)).toBe(75n);
  });
});
