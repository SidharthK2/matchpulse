/**
 * Captures one real TxLINE fixture's complete replay + settlement proofs
 * into fixtures/captured/, per MATCHPULSE_SPEC.md's "Demo fixture" section.
 *
 * This script only talks to TxLINE's REST API (no on-chain calls) — it
 * captures the raw proof/validation JSON so the demo can replay it without
 * depending on proof-endpoint retention for old fixtures at demo time.
 *
 * Credentials come from .env (see .env.example): TXLINE_API_BASE_URL,
 * TXLINE_GUEST_JWT_URL, TXLINE_API_TOKEN. TXLINE_API_TOKEN is a long-lived
 * token obtained once via the on-chain devnet subscribe + /token/activate
 * flow (github.com/txodds/tx-on-chain examples/devnet/common/users.ts) —
 * this script does not perform that flow itself.
 *
 * Real-shape notes (learned empirically against https://txline-dev.txodds.com,
 * differing from what the spec/mock fixtures assumed — see
 * fixtures/captured/README.md for the full writeup):
 *   - GET /scores/historical/{fixtureId} does NOT return a JSON array. It
 *     returns a body of concatenated Server-Sent-Events frames
 *     (`data: {...json...}\nid: <seq>\n\n`), even though it's a plain GET,
 *     not a streaming connection. Each frame's `data:` line is one score
 *     record. This script parses that frame format directly.
 *   - Records use PascalCase fields (Seq, Ts, StatusId, Action, Score,
 *     Stats, FixtureId, Participant1Id, Participant2Id), not the
 *     lowerCamelCase the mock fixtures used.
 *   - There is no top-level `Period` field on score records at all. The
 *     spec's "statusId=100 and period=100" rule for `game_finalised` only
 *     half-holds: `StatusId===100` does appear at top level, but `period`
 *     only appears per-stat, nested inside each entry of
 *     `statsToProve[].period` in the /scores/stat-validation response.
 *   - Halftime is signaled by `Action === "halftime_finalised"`, not by any
 *     "HT" phase enum value.
 *   - Goal counts at any record come from `Score.Participant{1,2}.Total.Goals`
 *     (or `.H1.Goals` / `.HT.Goals` for halftime-scoped totals) — the key is
 *     simply absent (not 0) when no goals have been scored yet in that
 *     window. `Stats["1"]` / `Stats["2"]` mirror participant1/2 goals too
 *     and are what the settlement proof actually proves.
 *   - Odds totals markets are named `OVERUNDER_PARTICIPANT_GOALS`, not
 *     `TOTALS_FULL_MATCH` as the mock invented. `MarketParameters` is a
 *     bare string like `"line=2.5"`, not an object — must be parsed.
 *
 * Re-runnable for a different fixture: set TXLINE_FIXTURE_ID (or pass it as
 * argv[2]) and re-run. It overwrites fixtures/captured/*.json.
 *
 * Run with: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/txline/capture.ts [fixtureId]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchGuestJwt, loadAuthConfigFromEnv, txlineGetRaw } from "./auth.ts";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "..", "fixtures", "captured");

function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2) + "\n";
}

/** Raw historical score record shape, as observed from /scores/historical/{fixtureId}. */
interface HistoricalScoreRecord {
  FixtureId: number;
  Seq: number;
  Ts: number;
  Action: string;
  StatusId?: number;
  Score?: unknown;
  Stats?: Record<string, number>;
  [key: string]: unknown;
}

/**
 * /scores/historical/{fixtureId} responds with a body of concatenated SSE
 * frames (`data: {...}\nid: N\n\n`) rather than a JSON array. Parse the
 * `data:` line of each frame.
 */
function parseSseFrames(text: string): HistoricalScoreRecord[] {
  const records: HistoricalScoreRecord[] = [];
  for (const frame of text.split("\n\n")) {
    if (!frame.trim()) continue;
    const dataLine = frame
      .split("\n")
      .find((line) => line.startsWith("data:"))
      ?.slice("data:".length)
      .trim();
    if (!dataLine) continue;
    try {
      records.push(JSON.parse(dataLine) as HistoricalScoreRecord);
    } catch {
      // skip an unparsable frame rather than aborting the whole capture
    }
  }
  return records;
}

async function main(): Promise<void> {
  const fixtureIdArg = process.argv[2] ?? process.env.TXLINE_FIXTURE_ID;
  if (!fixtureIdArg) {
    throw new Error(
      "Provide a fixture id: `node scripts/txline/capture.ts <fixtureId>` or set TXLINE_FIXTURE_ID in .env"
    );
  }

  const config = loadAuthConfigFromEnv();
  const jwtRef = { current: await fetchGuestJwt(config.guestJwtUrl) };

  mkdirSync(outDir, { recursive: true });

  console.log(
    `[capture] fixture ${fixtureIdArg}: fetching historical score replay...`
  );
  const replayPath = `/scores/historical/${fixtureIdArg}`;
  const replayText = await txlineGetRaw(config, replayPath, jwtRef);
  const scoreReplay = parseSseFrames(replayText);

  if (scoreReplay.length === 0) {
    throw new Error(`${replayPath} returned no parsable score records`);
  }

  const htRecord = scoreReplay.find((r) => r.Action === "halftime_finalised");
  const finalRecord = scoreReplay.find(
    (r) => r.Action === "game_finalised" && r.StatusId === 100
  );

  if (!finalRecord) {
    console.warn(
      `[capture] WARNING: no game_finalised(StatusId=100) record found for fixture ${fixtureIdArg}`
    );
  }
  if (!htRecord) {
    console.warn(
      `[capture] WARNING: no halftime_finalised record found for fixture ${fixtureIdArg}`
    );
  }

  writeFileSync(
    join(outDir, "score-replay.json"),
    pretty({
      _provenance: {
        endpoint: `GET ${config.apiBaseUrl}${replayPath}`,
        responseFormat:
          "SSE-frame body (`data: {...}\\nid: N\\n\\n` per record), parsed into an array here; NOT a native JSON array from the server",
        capturedAt: new Date().toISOString(),
        recordCount: scoreReplay.length,
        halftimeFinalisedSeq: htRecord?.Seq ?? null,
        gameFinalisedSeq: finalRecord?.Seq ?? null,
      },
      records: scoreReplay,
    })
  );
  console.log(
    `[capture] wrote score-replay.json (${scoreReplay.length} records; HT seq=${
      htRecord?.Seq ?? "none"
    }, final seq=${finalRecord?.Seq ?? "none"})`
  );

  // Fixture metadata via the fixture validation endpoint, anchored at the
  // final record's timestamp (falls back to the first record's timestamp).
  let fixtureMeta: unknown;
  const anchorTs = finalRecord?.Ts ?? scoreReplay[0]!.Ts;
  const fixtureMetaPath = `/fixtures/validation?fixtureId=${fixtureIdArg}&timestamp=${anchorTs}`;
  try {
    fixtureMeta = {
      _provenance: {
        endpoint: `GET ${config.apiBaseUrl}${fixtureMetaPath}`,
        capturedAt: new Date().toISOString(),
      },
      response: JSON.parse(await txlineGetRaw(config, fixtureMetaPath, jwtRef)),
    };
  } catch (err) {
    fixtureMeta = { _capture_error: String(err), endpoint: fixtureMetaPath };
    console.warn(`[capture] fixture metadata fetch failed: ${String(err)}`);
  }
  writeFileSync(join(outDir, "fixture-meta.json"), pretty(fixtureMeta));
  console.log(`[capture] wrote fixture-meta.json`);

  // Odds: request a snapshot as-of the HT record's timestamp — this is a
  // point-in-time historical replay via `asOf`, not a specifically
  // HT-scoped endpoint, so record exactly what was asked for and what came
  // back so the "is odds replay possible" question is answered precisely.
  let oddsResult: unknown;
  if (htRecord) {
    const oddsPath = `/odds/snapshot/${fixtureIdArg}?asOf=${htRecord.Ts}`;
    try {
      const oddsResponse = JSON.parse(
        await txlineGetRaw(config, oddsPath, jwtRef)
      ) as Array<{
        SuperOddsType?: string;
      }>;
      const superOddsTypes = Array.isArray(oddsResponse)
        ? [...new Set(oddsResponse.map((o) => o.SuperOddsType))]
        : [];
      const hasTotalsMarket = superOddsTypes.includes(
        "OVERUNDER_PARTICIPANT_GOALS"
      );
      oddsResult = {
        _provenance: {
          endpoint: `GET ${config.apiBaseUrl}${oddsPath}`,
          capturedAt: new Date().toISOString(),
          requestedAsOfTs: htRecord.Ts,
          requestedAsOfIso: new Date(htRecord.Ts).toISOString(),
          finding: hasTotalsMarket
            ? `Historical odds replay via asOf IS available for this fixture. ${oddsResponse.length} market records returned near halftime, including an OVERUNDER_PARTICIPANT_GOALS (totals) market — the real SuperOddsType name for a totals market (the spec/mock fixtures assumed "TOTALS_FULL_MATCH", which does not appear in real payloads).`
            : `Historical odds replay via asOf returned ${
                oddsResponse?.length ?? 0
              } records for this fixture, but no OVERUNDER_PARTICIPANT_GOALS (totals) market was present among SuperOddsType values: ${JSON.stringify(
                superOddsTypes
              )}. Falling back to threshold-fallback mode is required for this fixture.`,
          superOddsTypesSeen: superOddsTypes,
        },
        response: oddsResponse,
      };
    } catch (err) {
      oddsResult = {
        _provenance: {
          endpoint: `GET ${config.apiBaseUrl}${oddsPath}`,
          finding: `Historical odds snapshot request failed: ${String(err)}`,
        },
      };
      console.warn(`[capture] odds snapshot fetch failed: ${String(err)}`);
    }
  } else {
    oddsResult = {
      _provenance: {
        finding:
          "No halftime_finalised record found; cannot request an as-of-HT odds snapshot.",
      },
    };
  }
  writeFileSync(join(outDir, "odds.json"), pretty(oddsResult));
  console.log(`[capture] wrote odds.json`);

  // Proofs: stat-validation for goal stat keys 1 and 2 against the
  // game_finalised record.
  let proofs: unknown;
  if (finalRecord) {
    const proofPath = `/scores/stat-validation?fixtureId=${fixtureIdArg}&seq=${finalRecord.Seq}&statKeys=1,2`;
    try {
      const validation = JSON.parse(
        await txlineGetRaw(config, proofPath, jwtRef)
      );
      proofs = {
        _provenance: {
          endpoint: `GET ${config.apiBaseUrl}${proofPath}`,
          capturedAt: new Date().toISOString(),
          finalRecordSeq: finalRecord.Seq,
          note: "statsToProve[].period carries the per-stat period value (100 for full-match final); the score record itself has no top-level Period field.",
        },
        response: validation,
      };
    } catch (err) {
      proofs = {
        _capture_error: String(err),
        finalRecordSeq: finalRecord.Seq,
        endpoint: proofPath,
      };
      console.warn(
        `[capture] stat-validation proof fetch failed: ${String(err)}`
      );
    }
  } else {
    proofs = {
      _provenance: {
        finding:
          "No game_finalised record found; cannot capture a final-total proof.",
      },
    };
  }
  writeFileSync(join(outDir, "proofs.json"), pretty(proofs));
  console.log(`[capture] wrote proofs.json`);

  console.log(
    `[capture] done. HT record seq=${
      htRecord?.Seq ?? "none"
    }, final record seq=${finalRecord?.Seq ?? "none"}`
  );
}

main().catch((err) => {
  console.error("[capture] failed:", err);
  process.exitCode = 1;
});
