import type { OddsObservation } from "../txodds/types.ts";

export interface ThresholdSelection {
  n: number;
  oddsDerived: boolean;
  oddsLine?: number;
  overImpliedPct?: number;
}

/**
 * Threshold selection (MATCHPULSE_SPEC.md):
 *
 *   if a full-match totals market exists at halftime:
 *     take the line L whose over/under implied probabilities are nearest 50%
 *     N = ceil(L)
 *     odds_derived = true
 *   else:
 *     N = halftimeTotal + 2
 *     odds_derived = false
 *
 * Odds enhance the trigger; they are never a hard dependency. N must satisfy
 * N > halftimeTotal (otherwise the outcome would already be determined) — if
 * the odds-derived line violates this, fall back instead.
 */
export function selectThreshold(
  oddsObservations: OddsObservation[],
  halftimeTotal: number
): ThresholdSelection {
  const nearest = pickNearestToFiftyPercent(oddsObservations);

  if (nearest) {
    const n = Math.ceil(nearest.totalsLine);
    if (n > halftimeTotal) {
      return {
        n,
        oddsDerived: true,
        oddsLine: nearest.totalsLine,
        overImpliedPct: nearest.overImpliedPct,
      };
    }
    // Odds-derived line would not exceed the halftime total (outcome
    // already determined) — fall back per spec rather than use it.
  }

  return { n: halftimeTotal + 2, oddsDerived: false };
}

function pickNearestToFiftyPercent(
  observations: OddsObservation[]
): OddsObservation | undefined {
  if (observations.length === 0) return undefined;

  let best: OddsObservation | undefined;
  let bestDistance = Infinity;
  for (const obs of observations) {
    const distance = Math.abs(obs.overImpliedPct - 50);
    if (distance < bestDistance) {
      best = obs;
      bestDistance = distance;
    }
  }
  return best;
}
