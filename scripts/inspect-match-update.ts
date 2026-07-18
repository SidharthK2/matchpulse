/**
 * Reads the mock fixture, runs it through the normalization adapter,
 * hashes the raw payload deterministically, and prints a safe summary.
 *
 * Run with: pnpm txodds:mock   (plain `node` — Node 24 strips types natively)
 */
import {
  hashToResultHashBytes,
  normalizeMatchUpdate,
  toOnChainStatus,
} from "../src/txodds/adapter.ts";
import { loadMockMatchUpdate } from "../src/txodds/mock.ts";

const { raw, rawJson } = loadMockMatchUpdate();
const update = normalizeMatchUpdate(raw, rawJson);
const onChainStatus = toOnChainStatus(update);
const resultHashBytes = hashToResultHashBytes(update.rawPayloadHash);

console.log("mock match update (internal normalized model — not TxODDS schema)");
console.log("----------------------------------------------------------------");
console.log(`externalMatchId : ${update.externalMatchId}`);
console.log(`sequence        : ${update.sequence}`);
console.log(`observedAt      : ${update.observedAt}`);
console.log(`status          : ${update.status} -> on-chain code ${onChainStatus}`);
console.log(`score           : ${update.homeScore ?? "-"} : ${update.awayScore ?? "-"}`);
console.log(`rawPayloadHash  : sha256:${update.rawPayloadHash}`);
console.log(`result_hash[32] : [${resultHashBytes.slice(0, 4).join(", ")}, ...] (${resultHashBytes.length} bytes)`);
