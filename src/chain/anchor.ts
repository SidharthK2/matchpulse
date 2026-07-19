import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as anchor from "@anchor-lang/core";
import { BN, Program } from "@anchor-lang/core";
import type { Idl } from "@anchor-lang/core";
import { hashToPayloadHashBytes } from "../txodds/adapter.ts";
import type {
  ChainClient,
  ChainMarket,
  TxLineProofNode,
  TxLineStatValidationResponse,
} from "./types.ts";
export type { TxLineProofNode, TxLineStatValidationResponse } from "./types.ts";

/**
 * ChainClient implementation against the deployed matchpulse program
 * (CONTRACTS.md section 2 for the on-chain interface, section 3 for the
 * ChainClient contract). Talks to a local validator at localhost:8899.
 *
 * Keeper authority = `.keys/hackathon-devnet.json` (signs create/lock/
 * settle/void). Demo wallets "A"/"B" = `.keys/demo-wallet-a.json` /
 * `.keys/demo-wallet-b.json`, generated on first use if missing (that
 * directory is gitignored).
 *
 * Funding on first use is cluster-aware: against a local validator all
 * three keys are topped up via requestAirdrop; against a public cluster
 * (MATCHPULSE_RPC_URL, e.g. devnet) airdrops are rate-limited and small,
 * so the demo wallets are instead funded by transfer from the authority,
 * which must already hold a little SOL (faucet.solana.com).
 */

const RPC_URL = process.env.MATCHPULSE_RPC_URL ?? "http://localhost:8899";
const IS_LOCAL_CLUSTER =
  RPC_URL.includes("localhost") || RPC_URL.includes("127.0.0.1");
const TEMPLATE_TOTAL_GOALS = 1;

// TxODDS' txoracle program (devnet) — see docs/MATCHPULSE_SPEC.md's "TxLINE
// proof target" / Anchor.toml's [test.validator] section for provenance.
const TXORACLE_PROGRAM_ID = new anchor.web3.PublicKey(
  "6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J"
);
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const STATUS_OPEN = 0;
const STATUS_LOCKED = 1;
const STATUS_SETTLED = 2;
const STATUS_VOID = 3;

const OUTCOME_NO = 0;
const OUTCOME_YES = 1;
const OUTCOME_VOID = 2;

const MIN_LAMPORTS = 5 * anchor.web3.LAMPORTS_PER_SOL;
const AIRDROP_LAMPORTS = 10 * anchor.web3.LAMPORTS_PER_SOL;

// Public-cluster funding (transfers from the authority, not airdrops):
// enough for the 0.1 SOL stake + fees + position rent, with headroom.
const PUBLIC_WALLET_MIN_LAMPORTS = 0.15 * anchor.web3.LAMPORTS_PER_SOL;
const PUBLIC_WALLET_TOPUP_LAMPORTS = 0.2 * anchor.web3.LAMPORTS_PER_SOL;
const PUBLIC_AUTHORITY_MIN_LAMPORTS = 0.1 * anchor.web3.LAMPORTS_PER_SOL;

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const keysDir = join(repoRoot, ".keys");
const idlPath = join(repoRoot, "target", "idl", "matchpulse.json");

/** Reads a keypair saved as a JSON secret-key array, generating + saving one if missing. */
function loadOrCreateKeypair(filename: string): anchor.web3.Keypair {
  const path = join(keysDir, filename);
  if (existsSync(path)) {
    chmodSync(path, 0o600);
    const secret = Uint8Array.from(JSON.parse(readFileSync(path, "utf8")));
    return anchor.web3.Keypair.fromSecretKey(secret);
  }
  const keypair = anchor.web3.Keypair.generate();
  mkdirSync(keysDir, { recursive: true, mode: 0o700 });
  chmodSync(keysDir, 0o700);
  writeFileSync(path, JSON.stringify(Array.from(keypair.secretKey)), {
    mode: 0o600,
  });
  return keypair;
}

/** Seeds must byte-match the Rust side: [b"market", fixture_id LE i64 (8 bytes), [template_id]]. */
function marketPda(
  programId: anchor.web3.PublicKey,
  fixtureId: InstanceType<typeof BN>
): anchor.web3.PublicKey {
  const [pda] = anchor.web3.PublicKey.findProgramAddressSync(
    [
      Buffer.from("market"),
      fixtureId.toArrayLike(Buffer, "le", 8),
      Buffer.from([TEMPLATE_TOTAL_GOALS]),
    ],
    programId
  );
  return pda;
}

function positionPda(
  programId: anchor.web3.PublicKey,
  market: anchor.web3.PublicKey,
  user: anchor.web3.PublicKey
): anchor.web3.PublicKey {
  const [pda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("position"), market.toBuffer(), user.toBuffer()],
    programId
  );
  return pda;
}

function statusToString(status: number): ChainMarket["status"] {
  switch (status) {
    case STATUS_OPEN:
      return "open";
    case STATUS_LOCKED:
      return "locked";
    case STATUS_SETTLED:
      return "settled";
    case STATUS_VOID:
      return "void";
    default:
      throw new Error(`AnchorChainClient: unknown market status ${status}`);
  }
}

function mapTxLineProof(proof: TxLineProofNode[]) {
  return proof.map((node) => ({
    hash: Array.from(node.hash),
    isRightSibling: node.isRightSibling,
  }));
}

/**
 * Transforms a captured/fetched TxLINE `stat-validation` response into the
 * on-chain `StatValidationInput` shape `settle_market_with_proof` expects
 * (matches txoracle's IDL type of the same name — see
 * `programs/matchpulse/idls/txoracle.json` and
 * `programs/matchpulse/src/lib.rs`'s `settle_market_with_proof`). The
 * keeper passes the captured proof through settleMarketWithProof below;
 * this module never fetches from TxLINE itself.
 */
export function buildStatValidationInputFromTxLineProof(
  response: TxLineStatValidationResponse
) {
  return {
    ts: new BN(response.ts),
    fixtureSummary: {
      fixtureId: new BN(response.summary.fixtureId),
      updateStats: {
        updateCount: response.summary.updateStats.updateCount,
        minTimestamp: new BN(response.summary.updateStats.minTimestamp),
        maxTimestamp: new BN(response.summary.updateStats.maxTimestamp),
      },
      eventsSubTreeRoot: Array.from(response.summary.eventStatsSubTreeRoot),
    },
    fixtureProof: mapTxLineProof(response.subTreeProof),
    mainTreeProof: mapTxLineProof(response.mainTreeProof),
    eventStatRoot: Array.from(response.eventStatRoot),
    stats: response.statsToProve.map((stat, i) => ({
      stat: { key: stat.key, value: stat.value, period: stat.period },
      statProof: mapTxLineProof(response.statProofs[i]),
    })),
  };
}

/**
 * Derives txoracle's `daily_scores_merkle_roots` PDA covering a given
 * TxLINE batch timestamp (seeds `["daily_scores_roots", epoch_day_le_u16]`
 * under the txoracle program id — derived per
 * `tx-on-chain`'s `examples/devnet/scripts/subscription_scores_v3c.ts` and
 * confirmed against a real devnet account in
 * `Anchor.toml`'s `[test.validator]` section).
 */
export function dailyScoresMerkleRootsPda(
  batchTimestampMs: number
): anchor.web3.PublicKey {
  const epochDay = Math.floor(batchTimestampMs / MS_PER_DAY);
  const epochDayBuf = Buffer.alloc(2);
  epochDayBuf.writeUInt16LE(epochDay, 0);
  const [pda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("daily_scores_roots"), epochDayBuf],
    TXORACLE_PROGRAM_ID
  );
  return pda;
}

function outcomeToString(outcome: number): "YES" | "NO" | "VOID" {
  switch (outcome) {
    case OUTCOME_NO:
      return "NO";
    case OUTCOME_YES:
      return "YES";
    case OUTCOME_VOID:
      return "VOID";
    default:
      throw new Error(`AnchorChainClient: unknown outcome ${outcome}`);
  }
}

export class AnchorChainClient implements ChainClient {
  private readonly connection: anchor.web3.Connection;
  private readonly authority: anchor.web3.Keypair;
  private readonly walletA: anchor.web3.Keypair;
  private readonly walletB: anchor.web3.Keypair;
  private readonly program: Program;

  private fundingPromise: Promise<void> | undefined;
  private marketAddress: anchor.web3.PublicKey | undefined;
  private txs: ChainMarket["txs"] = {};
  private stakeLamports = 0;
  private potLamports = 0;

  constructor() {
    this.authority = loadOrCreateKeypair("hackathon-devnet.json");
    this.walletA = loadOrCreateKeypair("demo-wallet-a.json");
    this.walletB = loadOrCreateKeypair("demo-wallet-b.json");

    this.connection = new anchor.web3.Connection(RPC_URL, "confirmed");
    const wallet = new anchor.Wallet(this.authority);
    const provider = new anchor.AnchorProvider(this.connection, wallet, {
      commitment: "confirmed",
      preflightCommitment: "confirmed",
    });

    const idl = JSON.parse(readFileSync(idlPath, "utf8")) as Idl;
    this.program = new Program(idl, provider);
  }

  /** Funds authority + demo wallets A/B on first use, cluster-aware (see
   * module doc): airdrops locally, transfers from the authority on public
   * clusters. */
  private async ensureFunded(): Promise<void> {
    if (!this.fundingPromise) {
      this.fundingPromise = IS_LOCAL_CLUSTER
        ? this.fundAllLocal()
        : this.fundAllPublic();
    }
    return this.fundingPromise;
  }

  private async fundAllLocal(): Promise<void> {
    for (const keypair of [this.authority, this.walletA, this.walletB]) {
      const balance = await this.connection.getBalance(keypair.publicKey);
      if (balance >= MIN_LAMPORTS) continue;
      const sig = await this.connection.requestAirdrop(
        keypair.publicKey,
        AIRDROP_LAMPORTS
      );
      const latestBlockhash = await this.connection.getLatestBlockhash();
      await this.connection.confirmTransaction(
        { signature: sig, ...latestBlockhash },
        "confirmed"
      );
    }
  }

  private async fundAllPublic(): Promise<void> {
    const authorityBalance = await this.connection.getBalance(
      this.authority.publicKey
    );
    if (authorityBalance < PUBLIC_AUTHORITY_MIN_LAMPORTS) {
      throw new Error(
        `AnchorChainClient: authority ${this.authority.publicKey.toBase58()} ` +
          `holds ${authorityBalance / anchor.web3.LAMPORTS_PER_SOL} SOL on ` +
          `${RPC_URL} — top it up (e.g. faucet.solana.com on devnet) so it ` +
          `can fund the demo wallets and pay fees.`
      );
    }
    for (const keypair of [this.walletA, this.walletB]) {
      const balance = await this.connection.getBalance(keypair.publicKey);
      if (balance >= PUBLIC_WALLET_MIN_LAMPORTS) continue;
      const transferIx = anchor.web3.SystemProgram.transfer({
        fromPubkey: this.authority.publicKey,
        toPubkey: keypair.publicKey,
        lamports: PUBLIC_WALLET_TOPUP_LAMPORTS,
      });
      const tx = new anchor.web3.Transaction().add(transferIx);
      await anchor.web3.sendAndConfirmTransaction(this.connection, tx, [
        this.authority,
      ]);
    }
  }

  /**
   * A Market PDA is deterministic per (fixture, template), so re-running the
   * demo against the same validator collides with the previous run's market.
   * If a market already exists at the PDA: an Open/Locked one is an orphan
   * from a restarted run whose keeper is gone and can never settle — void it
   * (the documented failure path; stakes become refundable). Then claim any
   * unclaimed payout/refund for each position (funds go to the position's
   * user), close the positions, and close the market so create_market can
   * re-init.
   */
  private async sweepFinishedMarket(
    market: anchor.web3.PublicKey
  ): Promise<void> {
    const existing = await this.connection.getAccountInfo(market);
    if (!existing) return;

    const marketAccounts = this.program.account as unknown as {
      market: {
        fetch(address: anchor.web3.PublicKey): Promise<{ status: number }>;
      };
    };
    const { status } = await marketAccounts.market.fetch(market);
    if (status === STATUS_OPEN || status === STATUS_LOCKED) {
      await this.program.methods
        .voidMarket()
        .accountsPartial({ authority: this.authority.publicKey, market })
        .rpc();
      // eslint-disable-next-line no-console
      console.log(
        `AnchorChainClient: voided orphaned ${
          status === STATUS_OPEN ? "open" : "locked"
        } market ${market.toBase58()} from an aborted run (stakes refundable)`
      );
    }

    for (const keypair of [this.walletA, this.walletB]) {
      const position = positionPda(
        this.program.programId,
        market,
        keypair.publicKey
      );
      const positionInfo = await this.connection.getAccountInfo(position);
      if (!positionInfo) continue;
      // Claim any unclaimed payout first (permissionless crank; funds go to
      // the position's user) — close_position rejects unclaimed winners.
      try {
        await this.program.methods
          .claim()
          .accountsPartial({
            signer: this.authority.publicKey,
            market,
            position,
            user: keypair.publicKey,
          })
          .rpc();
      } catch {
        // NothingToClaim (loser) or already claimed — either way closable.
      }
      await this.program.methods
        .closePosition()
        .accountsPartial({
          authority: this.authority.publicKey,
          market,
          position,
          user: keypair.publicKey,
        })
        .rpc();
    }

    await this.program.methods
      .closeMarket()
      .accountsPartial({
        authority: this.authority.publicKey,
        market,
      })
      .rpc();
    // eslint-disable-next-line no-console
    console.log(
      `AnchorChainClient: swept finished market ${market.toBase58()} from a previous run`
    );
  }

  private requireMarket(action: string): anchor.web3.PublicKey {
    if (!this.marketAddress) {
      throw new Error(`AnchorChainClient: cannot ${action}, no market exists`);
    }
    return this.marketAddress;
  }

  async createMarket(args: {
    fixtureId: string;
    threshold: number;
    oddsDerived: boolean;
    openingSequence: number;
    halftimeParticipant1Goals: number;
    halftimeParticipant2Goals: number;
    openingPayloadHash: string;
    stakeLamports: number;
    requiresProof: boolean;
  }): Promise<ChainMarket> {
    await this.ensureFunded();

    const fixtureIdBN = new BN(args.fixtureId);
    const market = marketPda(this.program.programId, fixtureIdBN);
    await this.sweepFinishedMarket(market);
    const openingPayloadHash = hashToPayloadHashBytes(args.openingPayloadHash);

    const tx = await this.program.methods
      .createMarket(
        fixtureIdBN,
        TEMPLATE_TOTAL_GOALS,
        args.threshold,
        args.oddsDerived,
        new BN(args.openingSequence),
        args.halftimeParticipant1Goals,
        args.halftimeParticipant2Goals,
        openingPayloadHash,
        new BN(args.stakeLamports),
        args.requiresProof
      )
      .accountsPartial({
        authority: this.authority.publicKey,
        market,
      })
      .rpc();

    this.marketAddress = market;
    this.txs = { create: tx };
    this.stakeLamports = args.stakeLamports;
    this.potLamports = 0;

    return {
      address: market.toBase58(),
      status: "open",
      stakeLamports: this.stakeLamports,
      potLamports: this.potLamports,
      txs: { ...this.txs },
    };
  }

  async predict(
    wallet: "A" | "B",
    prediction: "YES" | "NO"
  ): Promise<{ positionAddress: string; tx: string }> {
    await this.ensureFunded();
    const market = this.requireMarket("predict");
    const keypair = wallet === "A" ? this.walletA : this.walletB;
    const position = positionPda(
      this.program.programId,
      market,
      keypair.publicKey
    );
    const predictionValue = prediction === "YES" ? 1 : 0;

    const tx = await this.program.methods
      .predict(predictionValue)
      .accountsPartial({
        user: keypair.publicKey,
        market,
        position,
      })
      .signers([keypair])
      .rpc();

    this.potLamports += this.stakeLamports;
    return { positionAddress: position.toBase58(), tx };
  }

  /**
   * Claims wallet A/B's payout. On-chain this is a permissionless crank —
   * the authority signs as fee payer and the program pays the position's
   * recorded user, so measuring the user's balance delta (they pay no fee)
   * gives the exact payout.
   */
  async claim(
    wallet: "A" | "B"
  ): Promise<{ tx: string; payoutLamports: number }> {
    const market = this.requireMarket("claim");
    const keypair = wallet === "A" ? this.walletA : this.walletB;
    const position = positionPda(
      this.program.programId,
      market,
      keypair.publicKey
    );

    const before = await this.connection.getBalance(keypair.publicKey);
    const tx = await this.program.methods
      .claim()
      .accountsPartial({
        signer: this.authority.publicKey,
        market,
        position,
        user: keypair.publicKey,
      })
      .rpc();
    const after = await this.connection.getBalance(keypair.publicKey);

    return { tx, payoutLamports: after - before };
  }

  async lockMarket(): Promise<{ tx: string }> {
    const market = this.requireMarket("lockMarket");
    const tx = await this.program.methods
      .lockMarket()
      .accountsPartial({
        authority: this.authority.publicKey,
        market,
      })
      .rpc();
    this.txs = { ...this.txs, lock: tx };
    return { tx };
  }

  async settleMarket(args: {
    outcome: "YES" | "NO";
    settlementSequence: number;
    settlementProofHash: string;
  }): Promise<{ tx: string }> {
    const market = this.requireMarket("settleMarket");
    const outcomeValue = args.outcome === "YES" ? OUTCOME_YES : OUTCOME_NO;
    const settlementProofHash = hashToPayloadHashBytes(
      args.settlementProofHash
    );

    const tx = await this.program.methods
      .settleMarket(
        outcomeValue,
        new BN(args.settlementSequence),
        settlementProofHash
      )
      .accountsPartial({
        authority: this.authority.publicKey,
        market,
      })
      .rpc();
    this.txs = { ...this.txs, settle: tx };
    return { tx };
  }

  /**
   * Trustless settlement path (part of `ChainClient`; the keeper prefers it
   * whenever a captured proof exists — see MATCHPULSE_SPEC.md's "TxLINE
   * proof target"). Settles the market permissionlessly by CPI-proving the
   * claimed `outcome` against TxLINE's on-chain daily score root, via
   * `settle_market_with_proof`. `proof` is
   * the raw `GET /scores/stat-validation` response shape (see
   * `TxLineStatValidationResponse` above / fixtures/captured/proofs.json);
   * this method transforms it with `buildStatValidationInputFromTxLineProof`
   * and derives the `daily_scores_merkle_roots` account from `proof.ts`.
   *
   * Requires a high compute-unit budget (Merkle proof verification): a
   * `setComputeUnitLimit` pre-instruction is always attached.
   */
  async settleMarketWithProof(args: {
    outcome: "YES" | "NO";
    proof: TxLineStatValidationResponse;
  }): Promise<{ tx: string }> {
    const market = this.requireMarket("settleMarketWithProof");
    const outcomeValue = args.outcome === "YES" ? OUTCOME_YES : OUTCOME_NO;
    const payload = buildStatValidationInputFromTxLineProof(args.proof);
    const dailyScoresMerkleRoots = dailyScoresMerkleRootsPda(args.proof.ts);

    const computeBudgetIx =
      anchor.web3.ComputeBudgetProgram.setComputeUnitLimit({
        units: 1_400_000,
      });

    const tx = await this.program.methods
      .settleMarketWithProof(outcomeValue, payload)
      .accountsPartial({
        settler: this.authority.publicKey,
        market,
        txoracleProgram: TXORACLE_PROGRAM_ID,
        dailyScoresMerkleRoots,
      })
      .preInstructions([computeBudgetIx])
      .rpc();
    this.txs = { ...this.txs, settle: tx };
    return { tx };
  }

  async voidMarket(): Promise<{ tx: string }> {
    const market = this.requireMarket("voidMarket");
    const tx = await this.program.methods
      .voidMarket()
      .accountsPartial({
        authority: this.authority.publicKey,
        market,
      })
      .rpc();
    this.txs = { ...this.txs, void: tx };
    return { tx };
  }

  async getMarket(): Promise<ChainMarket | null> {
    if (!this.marketAddress) return null;
    // The IDL is loaded at runtime (not as a static type import), so the
    // generated account namespace is untyped here; cast to reach `.market`.
    const marketAccounts = this.program.account as unknown as {
      market: {
        fetch(address: anchor.web3.PublicKey): Promise<{
          status: number;
          outcome: number;
          stakeLamports: { toNumber(): number };
          potLamports: { toNumber(): number };
        }>;
      };
    };
    const account = await marketAccounts.market.fetch(this.marketAddress);
    const status = statusToString(account.status as number);
    const outcome =
      status === "settled" || status === "void"
        ? outcomeToString(account.outcome as number)
        : undefined;

    return {
      address: this.marketAddress.toBase58(),
      status,
      outcome,
      stakeLamports: account.stakeLamports.toNumber(),
      potLamports: account.potLamports.toNumber(),
      txs: { ...this.txs },
    };
  }
}
