/**
 * One-command local demo (CONTRACTS.md sections 2-4): ensures a local
 * validator is up, ensures the matchpulse program is deployed to it, then
 * execs the WS server in anchor mode (MATCHPULSE_CHAIN=anchor).
 *
 * Run with: pnpm demo:local        (default mock variant, settles NO)
 *           pnpm demo:local:yes    (yes-settling mock variant)
 *
 * Solana CLI bins may not be on PATH by default; this script adds
 * $HOME/.local/share/solana/install/active_release/bin the same way
 * CONTRACTS.md's "Anchor tests" convention does.
 */
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import * as anchor from "@anchor-lang/core";

const RPC_URL = "http://localhost:8899";
const PROGRAM_ID = "C9LywjeC78XKzNEnxC3RAoXKeWfNhBMQ6MwVi3g5jYYK";
// TxODDS' txoracle program (devnet) + the daily_scores_merkle_roots PDA
// covering fixture 18237038 (France v Spain, seq 1026, epoch_day 20648).
// See Anchor.toml's [test.validator] comments and
// docs/MATCHPULSE_SPEC.md's "TxLINE proof target" for how the PDA address
// was derived (seeds ["daily_scores_roots", epoch_day LE u16] under the
// txoracle program id, per tx-on-chain's examples/devnet/scripts).
// Cloned live from devnet on every fresh validator start (never dumped to
// a committed .so — regenerate by just restarting the validator, which
// re-clones both automatically).
const TXORACLE_PROGRAM_ID = "6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J";
const TXORACLE_DAILY_SCORES_ROOTS_PDA =
  "FDU3RVD6u95iLNdVrTNpars2dM8XLyf1doNThPjY7ypm";
const VALIDATOR_TIMEOUT_MS = 60_000;
const DEPLOY_MIN_LAMPORTS = 5 * anchor.web3.LAMPORTS_PER_SOL;
const DEPLOY_AIRDROP_LAMPORTS = 20 * anchor.web3.LAMPORTS_PER_SOL;
const authorityKeyPath = join(process.cwd(), ".keys", "hackathon-devnet.json");
const programIdentityKeyPath = join(
  process.cwd(),
  ".keys",
  "matchpulse-program-keypair.json"
);

// Fresh clones have no .keys/ (gitignored) — generate the demo authority
// keypair on first run so `pnpm demo:local` works from a bare checkout.
if (!existsSync(authorityKeyPath)) {
  const keysDir = join(process.cwd(), ".keys");
  mkdirSync(keysDir, { recursive: true, mode: 0o700 });
  chmodSync(keysDir, 0o700);
  const generated = anchor.web3.Keypair.generate();
  writeFileSync(
    authorityKeyPath,
    JSON.stringify(Array.from(generated.secretKey)),
    { mode: 0o600 }
  );
  // eslint-disable-next-line no-console
  console.log(
    `Generated demo authority keypair at ${authorityKeyPath} (fresh clone)`
  );
}

const solanaBin = `${process.env.HOME}/.local/share/solana/install/active_release/bin`;
const pathWithSolana = `${solanaBin}:${process.env.PATH ?? ""}`;
const envWithSolana = { ...process.env, PATH: pathWithSolana };

async function isValidatorHealthy(): Promise<boolean> {
  try {
    const res = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
    });
    if (!res.ok) return false;
    const json = (await res.json()) as { result?: string };
    return json.result === "ok";
  } catch {
    return false;
  }
}

async function waitForValidator(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isValidatorHealthy()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(
    `solana-test-validator did not become healthy within ${timeoutMs}ms`
  );
}

function startValidator(): void {
  console.log(
    "No validator found at " +
      RPC_URL +
      " — starting solana-test-validator (reset, quiet, background, " +
      "cloning txoracle + its daily_scores_merkle_roots PDA from devnet)..."
  );
  const child = spawn(
    "solana-test-validator",
    [
      "--reset",
      "--quiet",
      "--url",
      "devnet",
      "--clone-upgradeable-program",
      TXORACLE_PROGRAM_ID,
      "--clone",
      TXORACLE_DAILY_SCORES_ROOTS_PDA,
    ],
    {
      cwd: process.cwd(),
      env: envWithSolana,
      detached: true,
      stdio: "ignore",
    }
  );
  child.unref();
}

async function ensureValidatorRunning(): Promise<void> {
  if (await isValidatorHealthy()) {
    console.log(`Validator already running and healthy at ${RPC_URL}.`);
    return;
  }
  startValidator();
  await waitForValidator(VALIDATOR_TIMEOUT_MS);
  console.log("Validator is healthy.");
}

/** The upgrade-authority wallet (Anchor.toml's `provider.wallet`) needs SOL to pay for the deploy itself. */
async function ensureAuthorityFunded(
  connection: anchor.web3.Connection
): Promise<void> {
  const secret = Uint8Array.from(
    JSON.parse(readFileSync(authorityKeyPath, "utf8"))
  );
  const authority = anchor.web3.Keypair.fromSecretKey(secret);
  const balance = await connection.getBalance(authority.publicKey);
  if (balance >= DEPLOY_MIN_LAMPORTS) return;
  console.log(
    `Funding deploy authority ${authority.publicKey.toBase58()} via airdrop...`
  );
  const sig = await connection.requestAirdrop(
    authority.publicKey,
    DEPLOY_AIRDROP_LAMPORTS
  );
  const latestBlockhash = await connection.getLatestBlockhash();
  await connection.confirmTransaction(
    { signature: sig, ...latestBlockhash },
    "confirmed"
  );
}

/** Install the ignored program identity where Anchor expects it. */
function installProgramIdentity(): void {
  if (!existsSync(programIdentityKeyPath)) {
    throw new Error(
      `Missing ${programIdentityKeyPath}. Generate a program identity before deploying; never commit it.`
    );
  }

  const secret = Uint8Array.from(
    JSON.parse(readFileSync(programIdentityKeyPath, "utf8"))
  );
  const identity = anchor.web3.Keypair.fromSecretKey(secret);
  if (identity.publicKey.toBase58() !== PROGRAM_ID) {
    throw new Error(
      `Program identity mismatch: ${identity.publicKey.toBase58()} != ${PROGRAM_ID}`
    );
  }

  chmodSync(programIdentityKeyPath, 0o600);
  const targetDir = join(process.cwd(), "target", "deploy");
  const targetPath = join(targetDir, "matchpulse-keypair.json");
  mkdirSync(targetDir, { recursive: true });
  copyFileSync(programIdentityKeyPath, targetPath);
  chmodSync(targetPath, 0o600);
}

async function ensureProgramDeployed(): Promise<void> {
  const connection = new anchor.web3.Connection(RPC_URL, "confirmed");
  const info = await connection.getAccountInfo(
    new anchor.web3.PublicKey(PROGRAM_ID)
  );
  if (info) {
    console.log(`Program ${PROGRAM_ID} already deployed.`);
    return;
  }
  installProgramIdentity();
  await ensureAuthorityFunded(connection);
  console.log(
    `Program ${PROGRAM_ID} not found on-chain — deploying with \`anchor deploy\`...`
  );
  // Fresh clones have no target/ (gitignored) — build the program (and
  // its IDL, which the anchor chain client reads at runtime) first.
  const soPath = join(process.cwd(), "target", "deploy", "matchpulse.so");
  const idlJsonPath = join(process.cwd(), "target", "idl", "matchpulse.json");
  if (!existsSync(soPath) || !existsSync(idlJsonPath)) {
    // eslint-disable-next-line no-console
    console.log("target/ artifacts missing — running `anchor build` first...");
    const build = spawnSync("anchor", ["build"], {
      cwd: process.cwd(),
      env: envWithSolana,
      stdio: "inherit",
    });
    if (build.status !== 0) {
      throw new Error(`anchor build failed with exit code ${build.status}`);
    }
  }
  const result = spawnSync("anchor", ["deploy"], {
    cwd: process.cwd(),
    env: envWithSolana,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`anchor deploy failed with exit code ${result.status}`);
  }
}

function runServer(): void {
  console.log("Starting MatchPulse server in anchor mode...");
  const server = spawn(
    "node",
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "src/server/server.ts"],
    {
      cwd: process.cwd(),
      env: { ...envWithSolana, MATCHPULSE_CHAIN: "anchor" },
      stdio: "inherit",
    }
  );

  server.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 0);
  });

  const forward = (signal: NodeJS.Signals): void => {
    server.kill(signal);
  };
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
}

async function main(): Promise<void> {
  await ensureValidatorRunning();
  await ensureProgramDeployed();
  runServer();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
