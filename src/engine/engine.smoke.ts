/**
 * Engine smoke test — happy path only, per CONTRACTS.md section 6 direction
 * ("smoke tests only ... no exhaustive suites"). Runs the full mock replay
 * through the keeper with InMemoryChainClient and asserts:
 *
 *   - a market is created at HT with the expected N from mock odds
 *   - the market locks on the first H2 update
 *   - the market settles with the correct outcome
 *   - two predictions (wallets A and B) are recorded
 *
 * NOT under tests/ (that glob belongs to `anchor test`). Runnable via
 * `pnpm smoke:engine`. Plain Node assertions — no test framework needed for
 * a single happy-path script.
 */
import assert from "node:assert/strict";
import { loadMockOdds, loadMockReplay } from "../txodds/mock.ts";
import { Keeper } from "../keeper/keeper.ts";
import { InMemoryChainClient } from "../chain/memory.ts";

async function main(): Promise<void> {
  const { fixtureId, updates } = loadMockReplay("default");
  const odds = loadMockOdds();

  assert.equal(
    fixtureId,
    "60019900021",
    "smoke test expects the mock fixture id"
  );
  assert.ok(updates.length > 0, "mock replay must contain updates");

  const chain = new InMemoryChainClient();
  const keeper = new Keeper(chain, odds);

  for (const update of updates) {
    await keeper.handleUpdate(update);

    // Prediction window: submit both wallets right after the market opens
    // at HT, mirroring the demo sequence (both predictions land while the
    // market is still open, before the first H2 update locks it).
    if (update.phase === "HT") {
      await keeper.predict("A", "YES");
      await keeper.predict("B", "NO");
    }
  }

  const state = keeper.getState();

  // --- Market created at HT with expected N from mock odds ---
  assert.ok(state.trigger.fired, "trigger should have fired at HT");
  assert.ok(state.market, "market should have been created");
  assert.ok(state.threshold, "threshold should have been selected");
  assert.equal(
    state.threshold!.oddsDerived,
    true,
    "mock odds contain a totals market -> odds-derived"
  );
  assert.equal(
    state.threshold!.oddsLine,
    3.5,
    "nearest-to-50% totals line in mock odds is 3.5"
  );
  assert.equal(state.threshold!.n, 4, "N = ceil(3.5) = 4");
  assert.equal(state.halftimeParticipant1Goals, 1, "halftime score is 1-1");
  assert.equal(state.halftimeParticipant2Goals, 1, "halftime score is 1-1");

  // --- Locked at H2 kickoff ---
  assert.ok(
    state.lockedAtSequence !== undefined,
    "market should have locked on first H2 update"
  );

  // --- Settled with the correct outcome ---
  // Default mock replay finishes 2-1 (total 3) against N=4 -> NO.
  assert.equal(
    state.market!.status,
    "settled",
    "market should be settled after FINAL"
  );
  assert.equal(
    state.market!.outcome,
    "NO",
    "2-1 finish (total 3) vs N=4 settles NO"
  );
  assert.deepEqual(
    state.winners,
    ["B"],
    "wallet B predicted NO and should be the winner"
  );

  // --- Two predictions recorded ---
  assert.equal(state.positions.length, 2, "expected exactly two predictions");
  assert.deepEqual(
    state.positions.map((p) => p.wallet).sort(),
    ["A", "B"],
    "expected predictions from wallets A and B"
  );

  console.log("engine smoke test PASSED");
  console.log(
    `  threshold: N=${state.threshold!.n} (odds line ${
      state.threshold!.oddsLine
    }, over ${state.threshold!.overImpliedPct}%)`
  );
  console.log(
    `  market: ${state.market!.address} status=${
      state.market!.status
    } outcome=${state.market!.outcome}`
  );
  console.log(`  txs: ${JSON.stringify(state.market!.txs)}`);
  console.log(`  winners: ${state.winners.join(", ")}`);
}

main().catch((err) => {
  console.error("engine smoke test FAILED");
  console.error(err);
  process.exit(1);
});
