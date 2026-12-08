const BASE_PERCENTAGES = [10n, 25n, 50n, 75n, 100n];

export function baseProbes(balance: bigint, eligible = balance): bigint[] {
  const amounts = BASE_PERCENTAGES.map((percent) => {
    const atoms = (balance * percent) / 100n;
    return atoms > eligible ? eligible : atoms;
  });
  return [...new Set(amounts.filter((amount) => amount > 0n))];
}

export function smallProbe(
  balance: bigint,
  eligible: bigint,
  tested: ReadonlySet<bigint>,
): bigint | null {
  const onePercent = balance / 100n || 1n;
  const amount = onePercent > eligible ? eligible : onePercent;
  return amount > 0n && amount * 10n < balance && !tested.has(amount) ? amount : null;
}

export type ProbeObservation = {
  atoms: bigint;
  qualifies: boolean | null;
};

export function largestQualifying<T extends ProbeObservation>(observations: readonly T[]): T | null {
  let largest: T | null = null;
  for (const observation of observations) {
    if (observation.qualifies && (!largest || observation.atoms > largest.atoms)) {
      largest = observation;
    }
  }
  return largest;
}

export function refinementProbe(observations: readonly ProbeObservation[]): bigint | null {
  const best = largestQualifying(observations);
  if (!best) return null;
  const larger = observations
    .filter(({ atoms }) => atoms > best.atoms)
    .toSorted((left, right) => (left.atoms < right.atoms ? -1 : 1));
  const nextFailure = larger.find(({ qualifies }) => qualifies === false);
  if (!nextFailure) return null;

  // An unknown sample can split an interval into untested gaps, but it
  // supplies no evidence about which side meets the limit.
  let lower = best.atoms;
  let largestGap = 1n;
  let candidate: bigint | null = null;
  for (const { atoms } of larger) {
    const gap = atoms - lower;
    if (gap > largestGap) {
      largestGap = gap;
      candidate = lower + gap / 2n;
    }
    if (atoms === nextFailure.atoms) break;
    lower = atoms;
  }
  return candidate;
}
