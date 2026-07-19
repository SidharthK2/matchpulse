import { spawn, type ChildProcess } from "node:child_process";
import { access, copyFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type { DemoState } from "../../app/src/types";
import {
  ensureGeneratedDirectories,
  generatedDir,
  rawDir,
  repoRoot,
  writeJson,
} from "./shared";

const appUrl = process.env.MATCHPULSE_VIDEO_URL ?? "http://localhost:8787/";
const chromeCandidates = [
  process.env.MATCHPULSE_CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
].filter((candidate): candidate is string => Boolean(candidate));

interface Marker {
  name: string;
  atMs: number;
  detail?: string;
}

let latest: DemoState | undefined;
let ownedDemo: ChildProcess | undefined;
const markers: Marker[] = [];
let origin = process.hrtime.bigint();

const elapsedMs = () => Number(process.hrtime.bigint() - origin) / 1_000_000;
const mark = (name: string, detail?: string) => {
  const marker = { name, atMs: Math.round(elapsedMs()), detail };
  markers.push(marker);
  console.log(`[${(marker.atMs / 1000).toFixed(1)}s] ${name}`);
};

const delay = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function findChrome(): Promise<string> {
  for (const candidate of chromeCandidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try the next locally installed Chromium browser.
    }
  }
  throw new Error(
    "No Chromium browser found. Set MATCHPULSE_CHROME_PATH to an executable."
  );
}

async function isDemoAvailable(): Promise<boolean> {
  try {
    const response = await fetch(appUrl, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureDemo(): Promise<void> {
  if (await isDemoAvailable()) return;
  console.log("No demo server detected; starting pnpm demo:local...");
  ownedDemo = spawn("pnpm", ["demo:local"], {
    cwd: repoRoot,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env,
  });
  ownedDemo.stdout?.pipe(process.stdout);
  ownedDemo.stderr?.pipe(process.stderr);

  const deadline = Date.now() + 120_000;
  while (!(await isDemoAvailable())) {
    if (ownedDemo.exitCode !== null) {
      throw new Error(`demo:local exited with code ${ownedDemo.exitCode}`);
    }
    if (Date.now() > deadline) throw new Error("Timed out starting demo:local");
    await delay(500);
  }
}

async function waitForState(
  label: string,
  predicate: (state: DemoState) => boolean,
  timeoutMs: number
): Promise<DemoState> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (latest && predicate(latest)) return latest;
    await delay(80);
  }
  throw new Error(
    `Timed out waiting for ${label}. Latest state: ${JSON.stringify(latest)}`
  );
}

function attachStateOracle(page: Page): void {
  page.on("websocket", (socket) => {
    if (!socket.url().endsWith("/ws")) return;
    socket.on("framereceived", ({ payload }) => {
      try {
        latest = JSON.parse(
          typeof payload === "string" ? payload : payload.toString("utf8")
        ) as DemoState;
      } catch {
        // Ignore non-JSON frames; the MatchPulse protocol sends JSON snapshots.
      }
    });
  });
}

function walletCard(page: Page, wallet: "A" | "B") {
  return page.locator('[data-slot="card"]').filter({
    has: page
      .locator('[data-slot="card-title"]')
      .filter({ hasText: new RegExp(`^Player ${wallet}\\b`) }),
  });
}

async function runLifecycle(page: Page): Promise<void> {
  await waitForState(
    "captured Anchor demo",
    (state) =>
      state.chainMode === "anchor" &&
      state.fixture.participant1 === "France" &&
      state.fixture.participant2 === "Spain",
    15_000
  );

  origin = process.hrtime.bigint();
  mark("ready", "France v Spain · real captured TxLINE replay");
  await delay(2500);

  const startName =
    latest?.replay.status === "idle"
      ? "Run demo"
      : latest?.replay.status === "finished"
      ? "Replay"
      : "Restart";
  await page.getByRole("button", { name: startName, exact: true }).click();
  await waitForState(
    "replay playing",
    (state) => state.replay.status === "playing",
    15_000
  );
  mark("replay_started");

  await waitForState(
    "open halftime market",
    (state) =>
      state.replay.status === "paused" &&
      state.replay.lastSequence === 478 &&
      state.market?.status === "open" &&
      state.threshold?.n === 3 &&
      Boolean(state.market.txs.create),
    45_000
  );
  mark("market_open", "N=3 · YES 54% · NO 46%");
  await delay(4300);

  await walletCard(page, "A")
    .getByRole("button", { name: "YES", exact: true })
    .click();
  await waitForState(
    "Player A YES position",
    (state) =>
      state.positions.some(
        (position) => position.wallet === "A" && position.prediction === "YES"
      ),
    20_000
  );
  mark("player_a_yes");
  await delay(1700);

  await walletCard(page, "B")
    .getByRole("button", { name: "NO", exact: true })
    .click();
  await waitForState(
    "Player B NO and funded escrow",
    (state) =>
      state.positions.length === 2 &&
      state.market?.potSol === 0.2 &&
      Boolean(state.secondHalfResumeAtMs),
    20_000
  );
  mark("escrow_funded", "0.2 SOL");

  await waitForState(
    "confirmed second-half lock",
    (state) =>
      state.replay.phase === "H2" &&
      state.market?.status === "locked" &&
      Boolean(state.market.txs.lock),
    20_000
  );
  mark("market_locked");
  await delay(1800);

  try {
    await waitForState(
      "full-time proving state",
      (state) =>
        state.replay.phase === "FINAL" &&
        state.market?.status === "locked" &&
        !state.verification,
      35_000
    );
    mark("proof_submitted");
  } catch {
    console.warn(
      "The brief proving state completed before it could be marked."
    );
  }

  await waitForState(
    "proof settlement",
    (state) =>
      state.replay.lastSequence === 1026 &&
      state.market?.status === "settled" &&
      state.market.outcome === "NO" &&
      state.verification?.validated === true &&
      state.winners.length === 1 &&
      state.winners[0] === "B" &&
      Boolean(state.market.txs.settle),
    30_000
  );
  mark("proof_settled", "NO · Player B wins");
  await delay(3500);

  await page
    .getByRole("button", { name: "Claim 0.2 SOL", exact: true })
    .click();
  await waitForState(
    "Player B payout",
    (state) =>
      state.positions.some(
        (position) =>
          position.wallet === "B" &&
          position.claimed &&
          position.payoutSol === 0.2 &&
          Boolean(position.claimTx)
      ),
    20_000
  );
  mark("winner_paid", "Player B · 0.2 SOL");
  await delay(4500);
  mark("capture_end");
}

async function cleanUp(browser: Browser | undefined): Promise<void> {
  await browser?.close().catch(() => undefined);
  if (ownedDemo?.pid) {
    try {
      process.kill(-ownedDemo.pid, "SIGINT");
    } catch {
      // The owned demo may already have exited.
    }
  }
}

await ensureGeneratedDirectories();
await ensureDemo();
const executablePath = await findChrome();
let browser: Browser | undefined;

try {
  browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 810 },
    colorScheme: "dark",
    recordVideo: {
      dir: rawDir,
      size: { width: 1440, height: 810 },
    },
  });
  const page = await context.newPage();
  const recordedVideo = page.video();
  attachStateOracle(page);
  await page.goto(appUrl, { waitUntil: "domcontentloaded" });
  await runLifecycle(page);
  await context.close();

  if (!recordedVideo) throw new Error("Playwright did not create a video.");
  const source = await recordedVideo.path();
  const destination = path.join(generatedDir, "demo.webm");
  await copyFile(source, destination);
  await writeJson(path.join(generatedDir, "markers.json"), {
    source: "real captured TxLINE replay · Anchor local chain",
    viewport: { width: 1440, height: 810 },
    markers,
  });
  console.log(`Saved demo capture to ${destination}`);
} finally {
  await cleanUp(browser);
}
