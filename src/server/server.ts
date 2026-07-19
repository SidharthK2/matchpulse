import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { Session } from "./session.ts";
import { serveStatic } from "./static.ts";
import { InMemoryChainClient } from "../chain/memory.ts";
import { AnchorChainClient } from "../chain/anchor.ts";
import type { ChainClient } from "../chain/types.ts";
import type { ClientCommand } from "./types.ts";

/**
 * MatchPulse demo server — CONTRACTS.md section 4. HTTP + WebSocket on
 * `PORT` (default 8787). `GET /` serves the built UI (app/dist), falling
 * back to a minimal placeholder page when it doesn't exist yet. WS endpoint
 * at `/ws` pushes the full DemoState snapshot on connect and after every
 * state change.
 *
 * Run with: pnpm demo:mock
 */

const PORT = Number(process.env.PORT ?? 8787);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65_535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}
const here = dirname(fileURLToPath(import.meta.url));
const appDistDir = join(here, "..", "..", "app", "dist");

// MATCHPULSE_FIXTURE selects the replay/odds source: "captured" (default —
// the real TxLINE France v Spain fixture under fixtures/captured/) or
// "mock" (fixtures/mock-replay*.json + fixtures/mock-odds.json, per
// CONTRACTS.md section 5). `pnpm demo:mock` sets this to "mock" explicitly;
// `pnpm demo:local` relies on this default.
const fixtureSource: "mock" | "captured" =
  process.env.MATCHPULSE_FIXTURE === "mock" ? "mock" : "captured";
const mockVariant =
  process.env.MATCHPULSE_MOCK_VARIANT === "yes" ? "yes" : "default";
const paceMs = Number(process.env.MATCHPULSE_PACE_MS ?? 500);
const htHoldMs = Number(process.env.MATCHPULSE_HT_HOLD_MS ?? 180_000);

const chainMode: "memory" | "anchor" =
  process.env.MATCHPULSE_CHAIN === "anchor" ? "anchor" : "memory";
// Must match AnchorChainClient's RPC (same env var) — the UI derives its
// explorer links (custom localhost vs ?cluster=devnet) from this value.
const cluster = process.env.MATCHPULSE_RPC_URL ?? "http://localhost:8899";
const chainClientFactory: () => ChainClient =
  chainMode === "anchor"
    ? () => new AnchorChainClient()
    : () => new InMemoryChainClient();

const session = new Session({
  chainClientFactory,
  chainMode,
  cluster: chainMode === "anchor" ? cluster : undefined,
  fixtureSource,
  mockVariant,
  paceMs,
  htHoldMs,
});

const httpServer = createServer((req, res) => {
  serveStatic(appDistDir, req, res);
});

const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

function broadcast(): void {
  const payload = JSON.stringify(session.buildDemoState());
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  }
}

session.on("change", broadcast);

wss.on("connection", (ws) => {
  ws.send(JSON.stringify(session.buildDemoState()));

  ws.on("message", (data) => {
    let command: ClientCommand;
    try {
      command = JSON.parse(data.toString());
    } catch {
      return;
    }
    handleCommand(command);
  });
});

function handleCommand(command: ClientCommand): void {
  if (command.type === "start") {
    session.start();
    return;
  }
  if (command.type === "predict") {
    session.predict(command.wallet, command.prediction).catch((err) => {
      session.noteFailure(
        `Prediction (wallet ${command.wallet}, ${command.prediction})`,
        err
      );
      // eslint-disable-next-line no-console
      console.error(
        `predict(${command.wallet}, ${command.prediction}) failed:`,
        err
      );
    });
    return;
  }
  if (command.type === "claim") {
    session.claim(command.wallet).catch((err) => {
      session.noteFailure(`Claim (wallet ${command.wallet})`, err);
      // eslint-disable-next-line no-console
      console.error(`claim(${command.wallet}) failed:`, err);
    });
    return;
  }
  if (command.type === "continue") {
    session.continueSecondHalf();
    return;
  }
}

httpServer.listen(PORT, () => {
  // eslint-disable-next-line no-console
  const variantSuffix =
    fixtureSource === "mock" ? `, mock variant "${mockVariant}"` : "";
  console.log(
    `MatchPulse demo server (${chainMode} mode, fixture "${fixtureSource}"${variantSuffix}) listening on http://localhost:${PORT}`
  );
  // eslint-disable-next-line no-console
  console.log(`WebSocket endpoint: ws://localhost:${PORT}/ws`);
  if (!existsSync(appDistDir)) {
    // eslint-disable-next-line no-console
    console.log("app/dist not found — serving placeholder page at /");
  }
});
