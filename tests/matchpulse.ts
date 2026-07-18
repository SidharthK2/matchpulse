import * as anchor from "@anchor-lang/core";
import { AnchorError, BN, Program } from "@anchor-lang/core";
import { assert } from "chai";
import { Matchpulse } from "../target/types/matchpulse";

// Status codes mirrored from the on-chain program:
// 0 Scheduled, 1 Live, 2 Provisional, 3 Verified, 4 Settled, 5 Disputed.
const STATUS_SCHEDULED = 0;
const STATUS_PROVISIONAL = 2;
const STATUS_INVALID = 9;

const MATCH_ID = new BN(20260718);

// Deterministic 32-byte test hash: 0x01 repeated.
const TEST_RESULT_HASH = Array.from(new Uint8Array(32).fill(1));
const ZERO_HASH = Array.from(new Uint8Array(32));

function matchPda(programId: anchor.web3.PublicKey, matchId: BN) {
  // Seeds must byte-match the Rust side: [b"match", match_id.to_le_bytes()]
  return anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("match"), matchId.toArrayLike(Buffer, "le", 8)],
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

describe("settlement guard (matchpulse)", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace
    .matchpulse as Program<Matchpulse>;

  const [settlementPda, expectedBump] = matchPda(program.programId, MATCH_ID);

  before("fund the burner wallet on the local backend", async () => {
    const sig = await provider.connection.requestAirdrop(
      provider.wallet.publicKey,
      10 * anchor.web3.LAMPORTS_PER_SOL
    );
    const latest = await provider.connection.getLatestBlockhash();
    await provider.connection.confirmTransaction({ signature: sig, ...latest });
  });

  it("initializes a match settlement PDA", async () => {
    await program.methods
      .initializeMatch(MATCH_ID)
      .accountsPartial({
        authority: provider.wallet.publicKey,
        settlement: settlementPda,
      })
      .rpc();

    const state = await program.account.matchSettlement.fetch(settlementPda);
    assert.ok(state.authority.equals(provider.wallet.publicKey));
    assert.ok(state.matchId.eq(MATCH_ID));
    assert.equal(state.status, STATUS_SCHEDULED);
    assert.deepEqual(Array.from(state.resultHash), ZERO_HASH);
    assert.ok(state.updatedAt.toNumber() > 0, "updatedAt should be set");
    assert.equal(state.bump, expectedBump);
  });

  it("updates the settlement to provisional with a result hash", async () => {
    const before = await program.account.matchSettlement.fetch(settlementPda);

    await program.methods
      .updateSettlement(STATUS_PROVISIONAL, TEST_RESULT_HASH)
      .accountsPartial({
        authority: provider.wallet.publicKey,
        settlement: settlementPda,
      })
      .rpc();

    const state = await program.account.matchSettlement.fetch(settlementPda);
    assert.equal(state.status, STATUS_PROVISIONAL);
    assert.deepEqual(Array.from(state.resultHash), TEST_RESULT_HASH);
    assert.ok(
      state.updatedAt.gte(before.updatedAt),
      "timestamp must not go backwards"
    );
    assert.ok(state.matchId.eq(MATCH_ID), "matchId must be unchanged");
  });

  it("rejects an unsupported status value", async () => {
    try {
      await program.methods
        .updateSettlement(STATUS_INVALID, TEST_RESULT_HASH)
        .accountsPartial({
          authority: provider.wallet.publicKey,
          settlement: settlementPda,
        })
        .rpc();
      assert.fail("expected InvalidStatus error");
    } catch (err) {
      assertAnchorErrorCode(err, "InvalidStatus");
    }

    const state = await program.account.matchSettlement.fetch(settlementPda);
    assert.equal(state.status, STATUS_PROVISIONAL, "state must be unchanged");
  });

  it("rejects an update signed by a non-authority", async () => {
    const outsider = anchor.web3.Keypair.generate();

    try {
      await program.methods
        .updateSettlement(STATUS_PROVISIONAL, TEST_RESULT_HASH)
        .accountsPartial({
          authority: outsider.publicKey,
          settlement: settlementPda,
        })
        .signers([outsider])
        .rpc();
      assert.fail("expected UnauthorizedAuthority error");
    } catch (err) {
      assertAnchorErrorCode(err, "UnauthorizedAuthority");
    }
  });
});
