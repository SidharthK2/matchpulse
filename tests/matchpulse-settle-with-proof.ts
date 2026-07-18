/**
 * Smoke tests for `settle_market_with_proof` (CONTRACTS.md / MATCHPULSE_SPEC.md
 * "TxLINE proof target") against a REAL captured TxLINE Merkle proof —
 * fixtures/captured/proofs.json, fixture 18237038 (France v Spain), stat
 * keys 1 (participant1 goals) and 2 (participant2 goals) at seq 1026
 * (`game_finalised`), where the final total is 0 + 2 = 2 goals.
 *
 * This is the empirical experiment MATCHPULSE_SPEC.md's "Integration notes"
 * flags as open: does txoracle's `validate_stat_v2` return `false` on a
 * failed predicate, or does the whole transaction revert? Both semantics
 * are handled by the program (see settle_market_with_proof's doc comment
 * in programs/matchpulse/src/lib.rs), so this suite passes either way —
 * but the "settles as YES fails" test below logs which one was actually
 * observed.
 *
 * Requires the local validator to have cloned, from devnet
 * (see Anchor.toml's [test.validator] section):
 *   - the txoracle program: 6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J
 *   - its daily_scores_merkle_roots PDA for epoch_day 20648:
 *     FDU3RVD6u95iLNdVrTNpars2dM8XLyf1doNThPjY7ypm
 * `anchor test --validator legacy` wires this up automatically.
 *
 * The real match's odds-derived threshold (nearest-50% totals line 2.5,
 * see fixtures/captured/odds.json) is N = ceil(2.5) = 3 goals ("at least 3
 * goals"), which is what this suite uses as `threshold` — not the
 * fallback value 4 — since it is determinable from the real captured data.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as anchor from "@anchor-lang/core";
import { AnchorError, BN, Program } from "@anchor-lang/core";
import { assert } from "chai";
import { Matchpulse } from "../target/types/matchpulse";

const TXORACLE_PROGRAM_ID = new anchor.web3.PublicKey(
  "6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J"
);
const DAILY_SCORES_MERKLE_ROOTS = new anchor.web3.PublicKey(
  "FDU3RVD6u95iLNdVrTNpars2dM8XLyf1doNThPjY7ypm"
);

const TEMPLATE_TOTAL_GOALS = 1;
const STATUS_LOCKED = 1;
const STATUS_SETTLED = 2;
const OUTCOME_NO = 0;
const OUTCOME_YES = 1;

// Real captured values (fixtures/captured/README.md "Fixture identity").
const FIXTURE_ID = new BN(18237038);
const THRESHOLD = 3; // odds-derived: nearest-50% totals line 2.5 -> ceil -> 3
const HALFTIME_P1_GOALS = 0;
const HALFTIME_P2_GOALS = 1;
const OPENING_SEQUENCE = new BN(478); // halftime_finalised Seq, per README
const OPENING_PAYLOAD_HASH = Array.from(new Uint8Array(32).fill(9));
const STAKE_LAMPORTS = new BN(100_000_000); // 0.1 SOL

function marketPda(
  programId: anchor.web3.PublicKey,
  fixtureId: BN,
  templateId: number
) {
  return anchor.web3.PublicKey.findProgramAddressSync(
    [
      Buffer.from("market"),
      fixtureId.toArrayLike(Buffer, "le", 8),
      Buffer.from([templateId]),
    ],
    programId
  );
}

function mapProof(proof: Array<{ hash: number[]; isRightSibling: boolean }>) {
  return proof.map((node) => ({
    hash: Array.from(node.hash),
    isRightSibling: node.isRightSibling,
  }));
}

/** Builds the on-chain StatValidationInput shape from the captured proof JSON. */
function buildPayload() {
  const capturedPath = path.join(
    __dirname,
    "..",
    "fixtures",
    "captured",
    "proofs.json"
  );
  const captured = JSON.parse(fs.readFileSync(capturedPath, "utf8"));
  const r = captured.response;

  return {
    ts: new BN(r.ts),
    fixtureSummary: {
      fixtureId: new BN(r.summary.fixtureId),
      updateStats: {
        updateCount: r.summary.updateStats.updateCount,
        minTimestamp: new BN(r.summary.updateStats.minTimestamp),
        maxTimestamp: new BN(r.summary.updateStats.maxTimestamp),
      },
      eventsSubTreeRoot: Array.from(
        r.summary.eventStatsSubTreeRoot as number[]
      ),
    },
    fixtureProof: mapProof(r.subTreeProof),
    mainTreeProof: mapProof(r.mainTreeProof),
    eventStatRoot: Array.from(r.eventStatRoot as number[]),
    stats: r.statsToProve.map(
      (stat: { key: number; value: number; period: number }, i: number) => ({
        stat: { key: stat.key, value: stat.value, period: stat.period },
        statProof: mapProof(r.statProofs[i]),
      })
    ),
  };
}

// Preflight failures can surface as SendTransactionError instead of a parsed
// AnchorError depending on the backend, so check both shapes (mirrors
// tests/matchpulse.ts's helper).
function errorText(err: unknown): string {
  return [
    (err as Error).message ?? "",
    ...((err as { transactionLogs?: string[] }).transactionLogs ?? []),
    ...((err as { logs?: string[] }).logs ?? []),
  ].join("\n");
}

describe("matchpulse settle_market_with_proof (real TxLINE proof)", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.matchpulse as Program<Matchpulse>;
  const authority = provider.wallet.publicKey;

  const [marketPdaAddr] = marketPda(
    program.programId,
    FIXTURE_ID,
    TEMPLATE_TOTAL_GOALS
  );

  const computeBudgetIx = anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({
    units: 1_400_000,
  });

  const payload = buildPayload();

  before("create and lock the fixture-18237038 market", async () => {
    const latest = await provider.connection.getLatestBlockhash();
    const sig = await provider.connection.requestAirdrop(
      authority,
      10 * anchor.web3.LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction({ signature: sig, ...latest });

    // Sweep a leftover market from a previous run of this suite, mirroring
    // AnchorChainClient.sweepFinishedMarket in src/chain/anchor.ts.
    const existing = await provider.connection.getAccountInfo(marketPdaAddr);
    if (existing) {
      await program.methods
        .closeMarket()
        .accountsPartial({ authority, market: marketPdaAddr })
        .rpc();
    }

    await program.methods
      .createMarket(
        FIXTURE_ID,
        TEMPLATE_TOTAL_GOALS,
        THRESHOLD,
        true, // odds_derived
        OPENING_SEQUENCE,
        HALFTIME_P1_GOALS,
        HALFTIME_P2_GOALS,
        OPENING_PAYLOAD_HASH,
        STAKE_LAMPORTS,
        true // requires_proof: this market settles via settle_market_with_proof only
      )
      .accountsPartial({ authority, market: marketPdaAddr })
      .rpc();

    await program.methods
      .lockMarket()
      .accountsPartial({ authority, market: marketPdaAddr })
      .rpc();

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(
      market.status,
      STATUS_LOCKED,
      "market must be Locked before proof settlement"
    );
  });

  it("rejects the authority's settle_market fallback on a requires_proof market (ProofRequired)", async () => {
    try {
      await program.methods
        .settleMarket(
          OUTCOME_NO,
          new BN(1),
          Array.from(new Uint8Array(32).fill(3))
        )
        .accountsPartial({
          authority,
          market: marketPdaAddr,
        })
        .rpc();
      assert.fail("expected ProofRequired error");
    } catch (err) {
      if (err instanceof AnchorError) {
        assert.equal(err.error.errorCode.code, "ProofRequired");
      } else {
        assert.include(errorText(err), "Error Code: ProofRequired");
      }
    }

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(
      market.status,
      STATUS_LOCKED,
      "market must remain Locked after a rejected settle_market fallback"
    );
  });

  it("rejects a tampered proof (flipped byte in a stat proof hash)", async () => {
    // Rebuild fresh from the captured JSON (rather than deep-cloning
    // `payload`, which holds live BN instances) and flip one byte inside
    // the first stat's first proof-node hash.
    const tampered = buildPayload();
    tampered.stats[0].statProof[0].hash[0] ^= 0xff;

    try {
      await program.methods
        .settleMarketWithProof(OUTCOME_NO, tampered)
        .accountsPartial({
          settler: authority,
          market: marketPdaAddr,
          txoracleProgram: TXORACLE_PROGRAM_ID,
          dailyScoresMerkleRoots: DAILY_SCORES_MERKLE_ROOTS,
        })
        .preInstructions([computeBudgetIx])
        .rpc();
      assert.fail("expected the tampered proof to be rejected");
    } catch (err) {
      // eslint-disable-next-line no-console
      console.log(
        "[tampered proof] rejected as expected:",
        err instanceof AnchorError
          ? err.error.errorCode.code
          : errorText(err).slice(0, 300)
      );
    }

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(
      market.status,
      STATUS_LOCKED,
      "market must remain Locked after a rejected proof"
    );
  });

  it("rejects settling YES with the real proof (final total 2 does not exceed threshold-1=2) — records observed oracle semantics", async () => {
    try {
      await program.methods
        .settleMarketWithProof(OUTCOME_YES, payload)
        .accountsPartial({
          settler: authority,
          market: marketPdaAddr,
          txoracleProgram: TXORACLE_PROGRAM_ID,
          dailyScoresMerkleRoots: DAILY_SCORES_MERKLE_ROOTS,
        })
        .preInstructions([computeBudgetIx])
        .rpc();
      assert.fail(
        "expected settling YES with this proof to fail (2 goals does not exceed 2)"
      );
    } catch (err) {
      if (
        err instanceof AnchorError &&
        err.error.errorCode.code === "InvalidProof"
      ) {
        // eslint-disable-next-line no-console
        console.log(
          "[YES settlement] OBSERVED SEMANTICS: validate_stat_v2 returned `false` " +
            "for the failed GreaterThan predicate (CPI succeeded, our require! " +
            "rejected it with InvalidProof) — it does NOT revert on a false predicate."
        );
      } else {
        // eslint-disable-next-line no-console
        console.log(
          "[YES settlement] OBSERVED SEMANTICS: the CPI itself failed/reverted " +
            "(txoracle raised an error rather than returning `false`):",
          errorText(err).slice(0, 300)
        );
      }
    }

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(
      market.status,
      STATUS_LOCKED,
      "market must remain Locked after a rejected YES settlement"
    );
  });

  it("settles NO with the real proof (final total 2 < threshold 3)", async () => {
    await program.methods
      .settleMarketWithProof(OUTCOME_NO, payload)
      .accountsPartial({
        settler: authority,
        market: marketPdaAddr,
        txoracleProgram: TXORACLE_PROGRAM_ID,
        dailyScoresMerkleRoots: DAILY_SCORES_MERKLE_ROOTS,
      })
      .preInstructions([computeBudgetIx])
      .rpc();

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(market.status, STATUS_SETTLED);
    assert.equal(market.outcome, OUTCOME_NO);
    assert.ok(market.settlementSequence.toNumber() > 0);
    assert.notDeepEqual(
      Array.from(market.settlementProofHash),
      new Array(32).fill(0),
      "settlement_proof_hash must be a real sha256 digest, not zeroed"
    );
  });
});
