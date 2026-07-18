import * as anchor from "@anchor-lang/core";
import { AnchorError, BN, Program } from "@anchor-lang/core";
import { assert } from "chai";
import { Matchpulse } from "../target/types/matchpulse";

// Status/outcome/prediction codes mirrored from the on-chain program.
const STATUS_OPEN = 0;
const STATUS_LOCKED = 1;
const STATUS_SETTLED = 2;

const OUTCOME_YES = 1;
const PREDICTION_NO = 0;
const PREDICTION_YES = 1;

const FIXTURE_ID = new BN(20260718);
const TEMPLATE_TOTAL_GOALS = 1;
const THRESHOLD = 4; // halftime total (1) + 2, per fallback rule
const HALFTIME_P1_GOALS = 1;
const HALFTIME_P2_GOALS = 0;
const OPENING_SEQUENCE = new BN(10);
const SETTLEMENT_SEQUENCE = new BN(42);
const STAKE_LAMPORTS = new BN(100_000_000); // 0.1 SOL

// Deterministic 32-byte test hashes.
const OPENING_PAYLOAD_HASH = Array.from(new Uint8Array(32).fill(1));
const SETTLEMENT_PROOF_HASH = Array.from(new Uint8Array(32).fill(2));

function marketPda(
  programId: anchor.web3.PublicKey,
  fixtureId: BN,
  templateId: number
) {
  // Seeds must byte-match the Rust side:
  // [b"market", fixture_id.to_le_bytes() (i64, 8 bytes), [template_id]]
  return anchor.web3.PublicKey.findProgramAddressSync(
    [
      Buffer.from("market"),
      fixtureId.toArrayLike(Buffer, "le", 8),
      Buffer.from([templateId]),
    ],
    programId
  );
}

function positionPda(
  programId: anchor.web3.PublicKey,
  market: anchor.web3.PublicKey,
  user: anchor.web3.PublicKey
) {
  return anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("position"), market.toBuffer(), user.toBuffer()],
    programId
  );
}

// Preflight failures can surface as SendTransactionError instead of a parsed
// AnchorError depending on the backend, so check both shapes.
function assertAnchorErrorCode(err: unknown, code: string) {
  if (err instanceof AnchorError) {
    assert.equal(err.error.errorCode.code, code);
    return;
  }
  const text = [
    (err as Error).message ?? "",
    ...((err as { transactionLogs?: string[] }).transactionLogs ?? []),
    ...((err as { logs?: string[] }).logs ?? []),
  ].join("\n");
  assert.include(text, `Error Code: ${code}`, `expected ${code}, got: ${text}`);
}

describe("matchpulse", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.matchpulse as Program<Matchpulse>;

  const authority = provider.wallet.publicKey;
  const walletA = anchor.web3.Keypair.generate();
  const walletB = anchor.web3.Keypair.generate();

  const [marketPdaAddr, marketBump] = marketPda(
    program.programId,
    FIXTURE_ID,
    TEMPLATE_TOTAL_GOALS
  );
  const [positionAAddr] = positionPda(
    program.programId,
    marketPdaAddr,
    walletA.publicKey
  );
  const [positionBAddr] = positionPda(
    program.programId,
    marketPdaAddr,
    walletB.publicKey
  );

  before("fund the keeper and demo wallets on the local backend", async () => {
    const latest = await provider.connection.getLatestBlockhash();
    for (const pubkey of [authority, walletA.publicKey, walletB.publicKey]) {
      const sig = await provider.connection.requestAirdrop(
        pubkey,
        10 * anchor.web3.LAMPORTS_PER_SOL
      );
      await provider.connection.confirmTransaction({
        signature: sig,
        ...latest,
      });
    }
  });

  it("rejects create_market when threshold does not exceed the halftime total", async () => {
    const badFixtureId = new BN(999999);
    const [badMarketPda] = marketPda(
      program.programId,
      badFixtureId,
      TEMPLATE_TOTAL_GOALS
    );

    try {
      await program.methods
        .createMarket(
          badFixtureId,
          TEMPLATE_TOTAL_GOALS,
          HALFTIME_P1_GOALS + HALFTIME_P2_GOALS, // threshold == halftime total
          false,
          OPENING_SEQUENCE,
          HALFTIME_P1_GOALS,
          HALFTIME_P2_GOALS,
          OPENING_PAYLOAD_HASH,
          STAKE_LAMPORTS,
          false
        )
        .accountsPartial({
          authority,
          market: badMarketPda,
        })
        .rpc();
      assert.fail("expected InvalidThreshold error");
    } catch (err) {
      assertAnchorErrorCode(err, "InvalidThreshold");
    }
  });

  it("creates a market", async () => {
    await program.methods
      .createMarket(
        FIXTURE_ID,
        TEMPLATE_TOTAL_GOALS,
        THRESHOLD,
        false,
        OPENING_SEQUENCE,
        HALFTIME_P1_GOALS,
        HALFTIME_P2_GOALS,
        OPENING_PAYLOAD_HASH,
        STAKE_LAMPORTS,
        false
      )
      .accountsPartial({
        authority,
        market: marketPdaAddr,
      })
      .rpc();

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.ok(market.authority.equals(authority));
    assert.ok(market.fixtureId.eq(FIXTURE_ID));
    assert.equal(market.templateId, TEMPLATE_TOTAL_GOALS);
    assert.equal(market.status, STATUS_OPEN);
    assert.equal(market.threshold, THRESHOLD);
    assert.equal(market.oddsDerived, false);
    assert.ok(market.openingSequence.eq(OPENING_SEQUENCE));
    assert.equal(market.halftimeParticipant1Goals, HALFTIME_P1_GOALS);
    assert.equal(market.halftimeParticipant2Goals, HALFTIME_P2_GOALS);
    assert.ok(market.openedAt.toNumber() > 0);
    assert.equal(market.lockedAt.toNumber(), 0);
    assert.deepEqual(
      Array.from(market.openingPayloadHash),
      OPENING_PAYLOAD_HASH
    );
    assert.equal(market.bump, marketBump);
  });

  it("rejects settle_market while the market is still Open", async () => {
    const openFixtureId = new BN(20260719);
    const [openMarketPda] = marketPda(
      program.programId,
      openFixtureId,
      TEMPLATE_TOTAL_GOALS
    );

    await program.methods
      .createMarket(
        openFixtureId,
        TEMPLATE_TOTAL_GOALS,
        THRESHOLD,
        false,
        OPENING_SEQUENCE,
        HALFTIME_P1_GOALS,
        HALFTIME_P2_GOALS,
        OPENING_PAYLOAD_HASH,
        STAKE_LAMPORTS,
        false
      )
      .accountsPartial({
        authority,
        market: openMarketPda,
      })
      .rpc();

    try {
      await program.methods
        .settleMarket(OUTCOME_YES, SETTLEMENT_SEQUENCE, SETTLEMENT_PROOF_HASH)
        .accountsPartial({
          authority,
          market: openMarketPda,
        })
        .rpc();
      assert.fail("expected MarketNotLocked error");
    } catch (err) {
      assertAnchorErrorCode(err, "MarketNotLocked");
    }
  });

  it("accepts a YES prediction from wallet A and a NO prediction from wallet B, transferring the stake", async () => {
    const marketLamportsBefore = await provider.connection.getBalance(
      marketPdaAddr
    );

    await program.methods
      .predict(PREDICTION_YES)
      .accountsPartial({
        user: walletA.publicKey,
        market: marketPdaAddr,
        position: positionAAddr,
      })
      .signers([walletA])
      .rpc();

    const marketLamportsAfterA = await provider.connection.getBalance(
      marketPdaAddr
    );
    assert.equal(
      marketLamportsAfterA - marketLamportsBefore,
      STAKE_LAMPORTS.toNumber(),
      "market account balance should increase by exactly one stake"
    );

    await program.methods
      .predict(PREDICTION_NO)
      .accountsPartial({
        user: walletB.publicKey,
        market: marketPdaAddr,
        position: positionBAddr,
      })
      .signers([walletB])
      .rpc();

    const marketLamportsAfterB = await provider.connection.getBalance(
      marketPdaAddr
    );
    assert.equal(
      marketLamportsAfterB - marketLamportsAfterA,
      STAKE_LAMPORTS.toNumber(),
      "market account balance should increase by exactly one stake"
    );

    const positionA = await program.account.position.fetch(positionAAddr);
    assert.ok(positionA.market.equals(marketPdaAddr));
    assert.ok(positionA.user.equals(walletA.publicKey));
    assert.equal(positionA.prediction, PREDICTION_YES);
    assert.equal(positionA.claimed, false);
    assert.ok(positionA.submittedAt.toNumber() > 0);

    const positionB = await program.account.position.fetch(positionBAddr);
    assert.ok(positionB.user.equals(walletB.publicKey));
    assert.equal(positionB.prediction, PREDICTION_NO);
    assert.equal(positionB.claimed, false);

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(market.yesCount, 1);
    assert.equal(market.noCount, 1);
    assert.ok(
      market.potLamports.eq(STAKE_LAMPORTS.mul(new BN(2))),
      "pot_lamports should equal both stakes"
    );
  });

  it("rejects a second prediction from the same wallet", async () => {
    try {
      await program.methods
        .predict(PREDICTION_NO)
        .accountsPartial({
          user: walletA.publicKey,
          market: marketPdaAddr,
          position: positionAAddr,
        })
        .signers([walletA])
        .rpc();
      assert.fail("expected the second predict to fail (PDA already in use)");
    } catch (err) {
      // Anchor's `init` constraint fails account creation directly (the
      // account already exists), which surfaces as a raw send error rather
      // than a program-defined AnchorError.
      const text = [
        (err as Error).message ?? "",
        ...((err as { transactionLogs?: string[] }).transactionLogs ?? []),
        ...((err as { logs?: string[] }).logs ?? []),
      ].join("\n");
      assert.match(text, /already in use|0x0|already been created/i);
    }
  });

  it("rejects lock_market from a non-authority wallet", async () => {
    try {
      await program.methods
        .lockMarket()
        .accountsPartial({
          authority: walletA.publicKey,
          market: marketPdaAddr,
        })
        .signers([walletA])
        .rpc();
      assert.fail("expected UnauthorizedAuthority error");
    } catch (err) {
      assertAnchorErrorCode(err, "UnauthorizedAuthority");
    }
  });

  it("locks the market", async () => {
    await program.methods
      .lockMarket()
      .accountsPartial({
        authority,
        market: marketPdaAddr,
      })
      .rpc();

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(market.status, STATUS_LOCKED);
    assert.ok(market.lockedAt.toNumber() > 0);
  });

  it("rejects a prediction after the market is locked", async () => {
    const walletC = anchor.web3.Keypair.generate();
    const sig = await provider.connection.requestAirdrop(
      walletC.publicKey,
      10 * anchor.web3.LAMPORTS_PER_SOL
    );
    const latest = await provider.connection.getLatestBlockhash();
    await provider.connection.confirmTransaction({ signature: sig, ...latest });

    const [positionCAddr] = positionPda(
      program.programId,
      marketPdaAddr,
      walletC.publicKey
    );

    try {
      await program.methods
        .predict(PREDICTION_YES)
        .accountsPartial({
          user: walletC.publicKey,
          market: marketPdaAddr,
          position: positionCAddr,
        })
        .signers([walletC])
        .rpc();
      assert.fail("expected MarketNotOpen error");
    } catch (err) {
      assertAnchorErrorCode(err, "MarketNotOpen");
    }
  });

  it("rejects settle_market from a non-authority wallet", async () => {
    try {
      await program.methods
        .settleMarket(OUTCOME_YES, SETTLEMENT_SEQUENCE, SETTLEMENT_PROOF_HASH)
        .accountsPartial({
          authority: walletA.publicKey,
          market: marketPdaAddr,
        })
        .signers([walletA])
        .rpc();
      assert.fail("expected UnauthorizedAuthority error");
    } catch (err) {
      assertAnchorErrorCode(err, "UnauthorizedAuthority");
    }
  });

  it("settles the market as YES", async () => {
    await program.methods
      .settleMarket(OUTCOME_YES, SETTLEMENT_SEQUENCE, SETTLEMENT_PROOF_HASH)
      .accountsPartial({
        authority,
        market: marketPdaAddr,
      })
      .rpc();

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(market.status, STATUS_SETTLED);
    assert.equal(market.outcome, OUTCOME_YES);
    assert.ok(market.settlementSequence.eq(SETTLEMENT_SEQUENCE));
    assert.deepEqual(
      Array.from(market.settlementProofHash),
      SETTLEMENT_PROOF_HASH
    );
  });

  it("rejects close_market before payouts are claimed (PayoutsOutstanding)", async () => {
    try {
      await program.methods
        .closeMarket()
        .accountsPartial({ authority, market: marketPdaAddr })
        .rpc();
      assert.fail("expected PayoutsOutstanding error");
    } catch (err) {
      assertAnchorErrorCode(err, "PayoutsOutstanding");
    }

    // Market must still exist and be untouched by the rejected close.
    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(market.status, STATUS_SETTLED);
  });

  it("pays winner A the full pot on claim (provider wallet cranks it, permissionless)", async () => {
    const marketBefore = await program.account.market.fetch(marketPdaAddr);
    const expectedPayout = marketBefore.potLamports.div(
      new BN(marketBefore.yesCount)
    );
    assert.ok(
      expectedPayout.eq(STAKE_LAMPORTS.mul(new BN(2))),
      "sole winner should receive both stakes (0.2 SOL)"
    );

    const walletABalanceBefore = await provider.connection.getBalance(
      walletA.publicKey
    );

    // The provider wallet (authority) is the fee payer/crank here, so
    // wallet A's own balance delta is exactly the payout (no fee deducted
    // from A).
    await program.methods
      .claim()
      .accountsPartial({
        signer: authority,
        market: marketPdaAddr,
        position: positionAAddr,
        user: walletA.publicKey,
      })
      .rpc();

    const walletABalanceAfter = await provider.connection.getBalance(
      walletA.publicKey
    );
    assert.equal(
      walletABalanceAfter - walletABalanceBefore,
      expectedPayout.toNumber(),
      "wallet A's balance should increase by exactly the payout"
    );

    const positionA = await program.account.position.fetch(positionAAddr);
    assert.equal(positionA.claimed, true);

    const marketAfter = await program.account.market.fetch(marketPdaAddr);
    assert.ok(marketAfter.claimedLamports.eq(expectedPayout));
  });

  it("rejects a claim from loser B with NothingToClaim", async () => {
    try {
      await program.methods
        .claim()
        .accountsPartial({
          signer: authority,
          market: marketPdaAddr,
          position: positionBAddr,
          user: walletB.publicKey,
        })
        .rpc();
      assert.fail("expected NothingToClaim error");
    } catch (err) {
      assertAnchorErrorCode(err, "NothingToClaim");
    }
  });

  it("rejects a second claim from winner A (already claimed)", async () => {
    try {
      await program.methods
        .claim()
        .accountsPartial({
          signer: authority,
          market: marketPdaAddr,
          position: positionAAddr,
          user: walletA.publicKey,
        })
        .rpc();
      assert.fail("expected NothingToClaim error on double-claim");
    } catch (err) {
      assertAnchorErrorCode(err, "NothingToClaim");
    }
  });

  it("closes positions and market after settlement, allowing re-creation", async () => {
    for (const [position, user] of [
      [positionAAddr, walletA.publicKey],
      [positionBAddr, walletB.publicKey],
    ] as const) {
      await program.methods
        .closePosition()
        .accountsPartial({ authority, market: marketPdaAddr, position, user })
        .rpc();
      assert.isNull(
        await provider.connection.getAccountInfo(position),
        "position account should be closed"
      );
    }

    await program.methods
      .closeMarket()
      .accountsPartial({ authority, market: marketPdaAddr })
      .rpc();
    assert.isNull(
      await provider.connection.getAccountInfo(marketPdaAddr),
      "market account should be closed"
    );

    // Same PDA can be re-initialized for a fresh run.
    await program.methods
      .createMarket(
        FIXTURE_ID,
        TEMPLATE_TOTAL_GOALS,
        THRESHOLD,
        false,
        OPENING_SEQUENCE,
        HALFTIME_P1_GOALS,
        HALFTIME_P2_GOALS,
        OPENING_PAYLOAD_HASH,
        STAKE_LAMPORTS,
        false
      )
      .accountsPartial({ authority, market: marketPdaAddr })
      .rpc();

    const market = await program.account.market.fetch(marketPdaAddr);
    assert.equal(market.status, STATUS_OPEN, "re-created market is open");
  });

  it("rejects close_market while the market is still Open", async () => {
    try {
      await program.methods
        .closeMarket()
        .accountsPartial({ authority, market: marketPdaAddr })
        .rpc();
      assert.fail("expected MarketStillActive error");
    } catch (err) {
      assertAnchorErrorCode(err, "MarketStillActive");
    }
  });
});
