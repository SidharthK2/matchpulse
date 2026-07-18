/**
 * Engine smoke test — REAL captured TxLINE data path (fixtures/captured/,
 * see fixtures/captured/README.md for provenance). Mirrors engine.smoke.ts's
 * mock-fixture happy path but exercises the real-payload adapter
 * (src/txodds/captured.ts + the captured-* functions in src/txodds/adapter.ts)
 * instead, over the downsampled real France v Spain replay.
 *
 * Runs the downsampled real replay through the keeper with
 * InMemoryChainClient and asserts:
 *
 *   - a market is created at the real halftime_finalised record (Seq=478),
 *     with N derived from the real captured odds (fixtures/captured/odds.json)
 *   - the market locks on the first real H2-phase record (Seq=479)
 *   - the market settles at the real game_finalised record (Seq=1026) with
 *     the outcome implied by the real final total (2) vs N
 *   - two predictions (wallets A and B) are recorded, and the winner set is
 *     consistent with the settled outcome
 *
 * NOT under tests/ (that glob belongs to `anchor test`). Runnable via
 * `pnpm smoke:engine` (runs after engine.smoke.ts). Plain Node assertions —
 * no test framework needed for a single happy-path script.
 */
import assert from "node:assert/strict";
import { loadCapturedOdds, loadCapturedReplay } from "../txodds/captured.ts";
import { Keeper } from "../keeper/keeper.ts";
import { InMemoryChainClient } from "../chain/memory.ts";

async function main(): Promise<void> {
  const { fixtureId, participant1, participant2, updates } =
    loadCapturedReplay();
  const odds = loadCapturedOdds();

  assert.equal(
    fixtureId,
    "18237038",
    "smoke test expects the real captured fixture id (France v Spain)"
  );
  assert.equal(participant1, "France", "expected real participant1 name");
  assert.equal(participant2, "Spain", "expected real participant2 name");

  // Downsampled for the demo (task target: ~60-100 of the real 1027
  // records), but never renumbered — sequences stay the original TxLINE Seq
  // values, strictly increasing.
  assert.ok(
    updates.length >= 60 && updates.length <= 100,
    `expected ~60-100 downsampled records, got ${updates.length}`
  );
  let prevSequence = -1;
  for (const update of updates) {
    assert.ok(
      update.sequence > prevSequence,
      "downsampled sequences must stay strictly increasing (original TxLINE Seq values)"
    );
    prevSequence = update.sequence;
  }

  const chain = new InMemoryChainClient();
  const keeper = new Keeper(chain, odds);

  for (const update of updates) {
    await keeper.handleUpdate(update);

    // Prediction window: submit both wallets right after the market opens
    // at HT, mirroring engine.smoke.ts's mock-fixture sequence.
    if (update.phase === "HT") {
      await keeper.predict("A", "YES");
      await keeper.predict("B", "NO");
    }
  }

  const state = keeper.getState();

  // --- Market created at the real halftime_finalised record (Seq=478) ---
  assert.ok(state.trigger.fired, "trigger should have fired at HT");
  assert.equal(
    state.trigger.firedAtSequence,
    478,
    "trigger should fire exactly at the real halftime_finalised record, Seq=478"
  );
  assert.ok(state.market, "market should have been created");
  assert.ok(state.threshold, "threshold should have been selected");
  assert.equal(state.openingSequence, 478, "market should open at Seq=478");
  assert.equal(
    state.halftimeParticipant1Goals,
    0,
    "real halftime score is France 0"
  );
  assert.equal(
    state.halftimeParticipant2Goals,
    1,
    "real halftime score is Spain 1"
  );

  // --- Threshold derived from the real captured odds ---
  // fixtures/captured/odds.json's OVERUNDER_PARTICIPANT_GOALS lines at
  // halftime are 2 (over 77.340%), 2.5 (over 53.937%), 3 (over 35.881%)
  // (2.25 and 2.75 are present but de-margined "NA" and correctly skipped).
  // Line 2.5 is nearest 50% (|53.937 - 50| = 3.937, the smallest distance),
  // so N = ceil(2.5) = 3.
  assert.equal(
    state.threshold!.oddsDerived,
    true,
    "real captured odds contain a totals market -> odds-derived"
  );
  assert.equal(
    state.threshold!.oddsLine,
    2.5,
    "nearest-to-50% real totals line at halftime is 2.5"
  );
  assert.equal(
    state.threshold!.overImpliedPct,
    53.937,
    "real de-margined over-implied pct for line 2.5"
  );
  assert.equal(state.threshold!.n, 3, "N = ceil(2.5) = 3");

  // --- Locked at the first real H2-phase record (Seq=479) ---
  assert.equal(
    state.lockedAtSequence,
    479,
    "market should lock on the first real H2 record, Seq=479"
  );

  // --- Settled at the real game_finalised record (Seq=1026) ---
  // Real final score is France 0 - Spain 2 (total 2) vs N=3 -> total < N -> NO.
  assert.equal(
    state.market!.status,
    "settled",
    "market should be settled after the real FINAL record"
  );
  assert.equal(
    state.market!.outcome,
    "NO",
    "real final total 2 vs N=3 settles NO"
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

  console.log("engine-captured smoke test PASSED (real TxLINE data)");
  console.log(`  fixture: ${fixtureId} (${participant1} v ${participant2})`);
  console.log(`  downsampled: ${updates.length} of 1027 real records`);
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
  console.error("engine-captured smoke test FAILED");
  console.error(err);
  process.exit(1);
});
