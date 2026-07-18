/**
 * Reads the mock replay + odds fixtures, runs them through the normalization
 * adapter, hashes the raw payloads deterministically, and prints a safe
 * summary. Updated for the CONTRACTS.md section 1 ScoreUpdate/OddsObservation
 * shapes (the adapter's previous NormalizedMatchUpdate stub predated the
 * frozen spec).
 *
 * Run with: pnpm txodds:mock   (plain `node` — Node 24 strips types natively)
 */
import { hashToPayloadHashBytes } from "../src/txodds/adapter";
import { loadMockOdds, loadMockReplay } from "../src/txodds/mock";

const { fixtureId, participant1, participant2, updates } = loadMockReplay();
const odds = loadMockOdds();

console.log(
  "mock replay (normalized ScoreUpdate[] — not a TxLINE payload shape)"
);
console.log(
  "--------------------------------------------------------------------"
);
console.log(`fixtureId    : ${fixtureId}`);
console.log(`participants : ${participant1} vs ${participant2}`);
console.log(`updates      : ${updates.length}`);
for (const u of updates) {
  console.log(
    `  seq ${u.sequence} | ${u.phase.padEnd(10)} | ${u.participant1Goals}-${
      u.participant2Goals
    } | ${u.action.padEnd(16)} | sha256:${u.rawPayloadHash.slice(0, 12)}...`
  );
}

const first = updates[0];
if (first) {
  const bytes = hashToPayloadHashBytes(first.rawPayloadHash);
  console.log(
    `first record payload_hash[32] : [${bytes.slice(0, 4).join(", ")}, ...] (${
      bytes.length
    } bytes)`
  );
}

console.log();
console.log("mock odds (normalized OddsObservation[])");
console.log("-----------------------------------------");
if (odds.length === 0) {
  console.log("  no totals market found -> fallback threshold mode");
} else {
  for (const o of odds) {
    console.log(
      `  line ${o.totalsLine} | over ${o.overImpliedPct}% / under ${
        o.underImpliedPct
      }% | |over-50| = ${Math.abs(o.overImpliedPct - 50).toFixed(1)}`
    );
  }
}
