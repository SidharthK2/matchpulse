import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { OddsObservation, ScoreUpdate } from "./types.ts";
import type { TxLineStatValidationResponse } from "../chain/types.ts";
import {
  initialCapturedScoreCarryState,
  normalizeCapturedOddsObservations,
  normalizeCapturedScoreUpdate,
  type RawCapturedOddsRecord,
  type RawCapturedScoreRecord,
} from "./adapter.ts";

/**
 * Loads the REAL captured TxLINE fixtures under fixtures/captured/ (see
 * fixtures/captured/README.md for full provenance) and runs them through
 * the real-payload adapter functions in adapter.ts to produce normalized
 * ScoreUpdate[] / OddsObservation[] — the same contract the mock loader
 * (./mock.ts) produces, so everything downstream (engine, keeper, server)
 * is source-agnostic.
 *
 * The full replay is 1027 records; at the ReplayDriver's 400-500ms pace
 * that is ~7-9 minutes, too slow for a live demo. loadCapturedReplay()
 * downsamples the NORMALIZED stream (see selectDownsampleIndices) down to
 * ~60-100 records for presentation while keeping every phase-transition
 * and goal-count-change record. Downsampling is presentation-only: kept
 * records retain their original TxLINE `Seq` values unchanged.
 */

function fixturesDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "..", "..", "fixtures", "captured");
}

interface CapturedReplayFile {
  _provenance: unknown;
  records: RawCapturedScoreRecord[];
}

interface CapturedOddsFile {
  _provenance: unknown;
  response: RawCapturedOddsRecord[];
}

interface CapturedFixtureMetaFile {
  _provenance: unknown;
  response: {
    snapshot: {
      Participant1: string;
      Participant2: string;
    };
    summary: {
      fixtureId: number;
    };
  };
}

/** Target record count after downsampling — CONTRACTS.md/task calls for ~60-100. */
const DOWNSAMPLE_TARGET_TOTAL = 80;

export function loadCapturedReplay(): {
  fixtureId: string;
  participant1: string;
  participant2: string;
  updates: ScoreUpdate[];
} {
  const metaJson = readFileSync(
    join(fixturesDir(), "fixture-meta.json"),
    "utf8"
  );
  const meta = JSON.parse(metaJson) as CapturedFixtureMetaFile;
  // summary.fixtureId is the plain (unpacked) fixture id — snapshot.FixtureId
  // is the packed value described in README point 8 and is NOT what we want
  // here.
  const fixtureId = String(meta.response.summary.fixtureId);
  const participant1 = meta.response.snapshot.Participant1;
  const participant2 = meta.response.snapshot.Participant2;

  const replayJson = readFileSync(
    join(fixturesDir(), "score-replay.json"),
    "utf8"
  );
  const replay = JSON.parse(replayJson) as CapturedReplayFile;
  const records = replay.records;

  // Normalize the FULL stream first, in order, carrying phase/goal state
  // across every record (including ones about to be dropped) — see
  // adapter.ts's CapturedScoreCarryState doc. Downsampling the raw records
  // before normalizing would lose that carried state and produce wrong
  // phases/goal-counts on the kept records.
  const carry = initialCapturedScoreCarryState();
  const allUpdates: ScoreUpdate[] = records.map((record) =>
    normalizeCapturedScoreUpdate(
      fixtureId,
      record,
      JSON.stringify(record),
      carry
    )
  );

  const keepIndices = selectDownsampleIndices(records, allUpdates);
  const updates = keepIndices.map((i) => allUpdates[i]);

  return { fixtureId, participant1, participant2, updates };
}

export function loadCapturedOdds(): OddsObservation[] {
  const oddsJson = readFileSync(join(fixturesDir(), "odds.json"), "utf8");
  const odds = JSON.parse(oddsJson) as CapturedOddsFile;
  const rawJsons = odds.response.map((record) => JSON.stringify(record));
  return normalizeCapturedOddsObservations(odds.response, rawJsons);
}

/**
 * Downsample the 1027-record real replay for a live-feeling demo. Always
 * keeps (indices into the already-normalized `updates` array, 1:1 with
 * `records`):
 *
 *   - the first record
 *   - the first H1 record (kickoff)
 *   - every record where the cumulative goal total (participant1Goals +
 *     participant2Goals) changes — this captures every real goal AND the
 *     mid-match VAR-disallowed goal (Seq=638, total briefly 3) and its
 *     reversal (Seq=642, total corrected back to 2), a genuinely
 *     interesting real moment worth preserving in the demo
 *   - halftime_finalised (Seq=478)
 *   - the first H2 record (Seq=479)
 *   - game_finalised (Seq=1026)
 *
 * ...plus filler records from the remainder so the replay still feels
 * "live" rather than jumping straight between events, targeting
 * DOWNSAMPLE_TARGET_TOTAL records overall. Filler is picked per
 * evenly-sized window, preferring records whose Action is a spectator-
 * interesting match event (shot, corner, card, substitution, VAR, ...)
 * over possession churn, so the demo's event feed has real material.
 * Returned indices are sorted ascending, so the returned Seq values stay
 * monotonic — they are simply a subset of the original sequence, never
 * renumbered.
 */
const INTERESTING_FILLER_ACTIONS = new Set([
  "shot",
  "corner",
  "yellow_card",
  "red_card",
  "substitution",
  "injury",
  "penalty",
  "var",
  "action_discarded",
  "additional_time",
  "free_kick",
  "high_danger_possession",
]);

function selectDownsampleIndices(
  records: RawCapturedScoreRecord[],
  updates: ScoreUpdate[]
): number[] {
  const mustKeep = new Set<number>();
  mustKeep.add(0);

  let seenH1 = false;
  let seenH2 = false;
  let prevTotal: number | undefined;

  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    const update = updates[i];

    if (update.phase === "H1" && !seenH1) {
      mustKeep.add(i);
      seenH1 = true;
    }
    if (update.phase === "H2" && !seenH2) {
      mustKeep.add(i);
      seenH2 = true;
    }
    if (record.Action === "halftime_finalised") mustKeep.add(i);
    if (record.Action === "game_finalised") mustKeep.add(i);

    const total = update.participant1Goals + update.participant2Goals;
    if (total !== prevTotal) {
      mustKeep.add(i);
      prevTotal = total;
    }
  }

  const fillerCount = Math.max(0, DOWNSAMPLE_TARGET_TOTAL - mustKeep.size);
  const keep = new Set(mustKeep);

  if (fillerCount > 0) {
    const windowSize = Math.max(1, Math.floor(records.length / fillerCount));
    for (let start = 0; start < records.length; start += windowSize) {
      const end = Math.min(start + windowSize, records.length);
      // Prefer the window's first interesting match event; otherwise keep
      // the window's first record so pacing stays even.
      let pick = start;
      for (let i = start; i < end; i++) {
        if (INTERESTING_FILLER_ACTIONS.has(records[i].Action)) {
          pick = i;
          break;
        }
      }
      keep.add(pick);
    }
  }
  keep.add(records.length - 1);

  return [...keep].sort((a, b) => a - b);
}

interface CapturedProofsFile {
  _provenance: unknown;
  response: TxLineStatValidationResponse;
}

/**
 * Loads the captured stat-validation proof (goal stat keys 1/2 at the
 * game_finalised record) for trustless settlement via the txoracle
 * validate_stat_v2 CPI. Returns undefined if the proofs file is absent so
 * callers can fall back to keeper-submitted settlement.
 */
export function loadCapturedProof(): TxLineStatValidationResponse | undefined {
  const path = join(fixturesDir(), "proofs.json");
  let rawJson: string;
  try {
    rawJson = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  const file = JSON.parse(rawJson) as CapturedProofsFile;
  return file.response;
}
