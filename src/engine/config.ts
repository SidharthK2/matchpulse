/**
 * Demo-fixture eligibility configuration.
 *
 * Per MATCHPULSE_SPEC.md's deterministic opportunity rule, a market is only
 * created for a fixture "explicitly configured as eligible for the demo" —
 * this is that explicit configuration. The mock fixture id below matches
 * fixtures/mock-replay*.json; a real captured fixture id would be added here
 * once integration replaces the mock fixtures.
 */
export const ELIGIBLE_FIXTURE_IDS: ReadonlySet<string> = new Set([
  "60019900021", // fixtures/mock-replay.json / mock-replay-yes.json
  "18237038", // fixtures/captured/ (real TxLINE fixture, France v Spain)
]);

export function isFixtureEligible(fixtureId: string): boolean {
  return ELIGIBLE_FIXTURE_IDS.has(fixtureId);
}

/**
 * Fixed stake per position (lamports) for demo markets — 0.1 SOL. The
 * keeper passes this to createMarket; the program enforces it on predict.
 */
export const STAKE_LAMPORTS = 100_000_000;
