# Captured TxLINE fixture — France v Spain (World Cup, devnet)

Real TxLINE data captured for the MATCHPULSE_SPEC.md "Demo fixture"
requirement. Everything in this directory came from
`https://txline-dev.txodds.com/api` via `scripts/txline/capture.ts`, using
credentials obtained via the documented devnet free-tier subscription flow
(no mock data, no fabrication).

## Fixture identity

| Field                 | Value                                                |
| --------------------- | ---------------------------------------------------- |
| Fixture ID            | `18237038`                                           |
| Competition           | World Cup (`CompetitionId=72`)                       |
| Participant 1 (home)  | France (`Participant1Id=1999`)                       |
| Participant 2 (away)  | Spain (`Participant2Id=3021`)                        |
| Kickoff (`StartTime`) | `1784055600000` ms → 2026-07-14T19:00:00.000Z        |
| Halftime score        | France 0 – Spain 1                                   |
| Final score           | France 0 – Spain 2                                   |
| Result                | Finished in regulation (no extra time, no penalties) |

Selected from four real candidate fixtures already referenced in
`github.com/txodds/tx-on-chain`'s own example script comments (all within the
14-day/6-hour capture window, "today" = 2026-07-18):

- `18202783` — went to extra time **and** penalties (`PE` scores present,
  final goal stats 0-0 on regulation+ET, decided on penalties). Rejected:
  no goal at all, and not a regulation finish.
- `18213979` (Norway v England) — HT 1-1 (a goal before HT), but the match
  went to **extra time** (`ET1`/`ET2` present in the final `Score`),
  finishing 1-2. Rejected on the "finished in regulation, if at all
  possible" preference.
- `18237038` (France v Spain) — **selected**. HT 0-1 (a goal scored before
  halftime, satisfying the "at least one goal before halftime, strongly
  preferred" criterion), `game_finalised` present, finished in regulation.
- `18241006` (England v Argentina) — HT 0-0 (no goal before HT — both goals
  arrive in the second half), finished in regulation. Runner-up; not chosen
  because it has no HT goal.

## Capture provenance

Captured 2026-07-18 (UTC timestamps recorded per-file in each JSON's
`_provenance` block) via `node scripts/txline/capture.ts 18237038` from the
matchpulse repo root, using:

- `TXLINE_API_BASE_URL=https://txline-dev.txodds.com/api`
- `TXLINE_GUEST_JWT_URL=https://txline-dev.txodds.com/auth/guest/start`
- `TXLINE_API_TOKEN` — a long-lived `X-Api-Token` obtained via the on-chain
  devnet `subscribe(serviceLevelId=1, weeks=4)` transaction +
  `POST /token/activate`, following
  `github.com/txodds/tx-on-chain`'s `examples/devnet/common/users.ts` /
  `documentation/examples/devnet-examples.mdx`. Wallet used: the repo's
  `.keys/hackathon-devnet.json` (funded with devnet SOL by the user
  specifically for this capture). Devnet program ID
  `6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J`, devnet TxL mint
  `4Zao8ocPhmMgq7PdsYWyxvqySMGx7xb9cMftPMkEokRG`. On-chain subscribe tx:
  `38Gy6GLGAtDY1riwKzE264EqxsxR9qVvnmpcowtnLnE7Dhnw2Dagvr73KGD6AR2yYTXttRaJgM4aekp6Gzq5Zrr4`
  (devnet).

The shipped demo and tests read these committed files and make **no TxLINE API
requests at runtime**. No `.env`, TxLINE token, or API key is required unless
you intentionally recapture or replace the fixture.

### Exact requests used

Each authenticated GET used both `Authorization: Bearer <guest JWT>` and
`X-Api-Token: <activated token>` headers.

| Purpose               | Exact request                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| Guest JWT             | `POST https://txline-dev.txodds.com/auth/guest/start`                                                   |
| Historical scores     | `GET https://txline-dev.txodds.com/api/scores/historical/18237038`                                      |
| Fixture validation    | `GET https://txline-dev.txodds.com/api/fixtures/validation?fixtureId=18237038&timestamp=1784063054751`  |
| Halftime odds         | `GET https://txline-dev.txodds.com/api/odds/snapshot/18237038?asOf=1784058876702`                       |
| Final goal-stat proof | `GET https://txline-dev.txodds.com/api/scores/stat-validation?fixtureId=18237038&seq=1026&statKeys=1,2` |

### Files

- **`fixture-meta.json`** — `GET /api/fixtures/validation?fixtureId=18237038&timestamp=1784063054751`
  (anchored at the `game_finalised` record's `Ts`). Contains the fixture
  `snapshot` (team names, competition, `StartTime`), the fixture-tree
  `summary`, and the on-chain fixture-proof Merkle path (`subTreeProof` /
  `mainTreeProof`) for that daily fixture root.
- **`score-replay.json`** — `GET /api/scores/historical/18237038`. The
  **complete** real score sequence: 1027 records, `Seq` 0 through 1026,
  covering pre-match coverage announcements through match end. Key sequence
  numbers:
  - **Halftime (`Action: "halftime_finalised"`): `Seq=478`**
  - **Final (`Action: "game_finalised"`, `StatusId=100`): `Seq=1026`**
- **`odds.json`** — `GET /api/odds/snapshot/18237038?asOf=1784058876702`
  (`1784058876702` = the halftime record's `Ts`, i.e. odds _as they stood at
  halftime_, not a snapshot taken at capture time). See "Odds replayability
  finding" below.
- **`proofs.json`** — `GET /api/scores/stat-validation?fixtureId=18237038&seq=1026&statKeys=1,2`,
  i.e. the Merkle proof for goal stat keys `1` (participant1 goals) and `2`
  (participant2 goals) at the `game_finalised` record. This is the exact
  proof MATCHPULSE_SPEC.md's "TxLINE proof target" section requires for
  settlement (`validate_stat_v2` against the daily score-root PDA). There is
  no separate "validation endpoint" distinct from this one for scores (the
  fixture-side validation response is already captured in
  `fixture-meta.json`); this file **is** the full validation/proof response
  TxLINE returns for this stat-key pair, captured at fixture-selection time
  as the spec requires (proof-endpoint retention for old fixtures is
  unconfirmed).

## Odds-replayability finding

**Historical odds replay via the `asOf` query parameter on
`/odds/snapshot/{fixtureId}` works and returns real, fixture-specific
market data**, for this finished fixture, this many days after the match.
`GET /api/odds/snapshot/18237038?asOf=1784058876702` (halftime timestamp)
returned 13 market records timestamped in a ~50-second window right around
kickoff-of-second-half, spanning three `SuperOddsType` values:
`1X2_PARTICIPANT_RESULT`, `ASIANHANDICAP_PARTICIPANT_GOALS`, and — critically
— `OVERUNDER_PARTICIPANT_GOALS` (the totals market MatchPulse needs), with
five different lines quoted (2, 2.25, 2.5, 2.75, 3) and de-margined implied
percentages in the `Pct` array (e.g. line 2.5: over 53.937% / under 46.062%).

By contrast, `GET /api/odds/snapshot/18237038` **without** `asOf` (i.e.
"now") returns `[]` — there is no odds data for a finished, days-old fixture
without pinning `asOf` to a specific historical instant. So: odds replay is
possible, but only by deliberately choosing an `asOf` timestamp inside the
match window — it is not exposed as a "current odds for this now-historical
fixture" convenience.

## Real field-name deviations from the spec's assumed shapes

The original spec assumptions and hand-written mock fixtures
(`fixtures/mock-*.json`) used shapes that do **not** match the real TxLINE
payloads. The shipped adapter in `src/txodds/adapter.ts` handles these observed
differences:

1. **`/scores/historical/{fixtureId}` does not return a JSON array.** It
   returns a body of concatenated Server-Sent-Events frames —
   `data: {...json...}\nid: <seq>\n\n` repeated — even for a plain GET
   request outside any streaming connection. `scripts/txline/capture.ts`
   parses this frame format explicitly (`parseSseFrames`); a naive
   `response.json()` on this endpoint throws.
2. **PascalCase field names throughout**, not the lowerCamelCase the mocks
   invented: `Seq`, `Ts`, `StatusId`, `Action`, `Score`, `Stats`,
   `FixtureId`, `Participant1Id`, `Participant2Id`, `Participant1IsHome`,
   `CompetitionId`, `StartTime`, `GameState`.
3. **No top-level `Period` field exists on score records at all.** The
   troubleshooting docs describe final records as having
   "`statusId=100` and `period=100`" — only half of that is a real,
   directly-readable field: `StatusId===100` does appear at the top level
   of the `game_finalised` record, but there is no sibling `Period` field
   next to it. The only place `period` appears is nested per-stat, inside
   each `statsToProve[]` entry returned by `/scores/stat-validation`
   (`{"key":1,"value":0,"period":100}`), which the adapter/settlement path
   must read from there instead.
4. **Halftime is `Action === "halftime_finalised"`**, not any "HT" phase
   enum string.
5. **Goal counts are nested and use presence-not-zero semantics**:
   `Score.Participant{1,2}.{H1,HT,H2,ET1,ET2,Total}.Goals`. The `Goals` key
   is simply **absent** (not `0`) whenever no goals have been scored in that
   window — e.g. this fixture's `halftime_finalised` record has no `Goals`
   key at all under `Score.Participant1.HT`, meaning 0, while
   `Score.Participant2.HT.Goals` is `1`. Code reading these must treat a
   missing key as zero, not skip/throw.
6. **`Stats["1"]` / `Stats["2"]` are the authoritative goal totals for
   settlement purposes** (and match the `Score...Total.Goals` figures where
   present) — these are the two stat keys the spec's "TxLINE proof target"
   section names, and what `statsToProve` in `proofs.json` actually proves.
7. **Odds totals market is named `OVERUNDER_PARTICIPANT_GOALS`**, not
   `TOTALS_FULL_MATCH` as the mock fixture invented. `MarketParameters` is a
   **bare string** like `"line=2.5"` (must be parsed, e.g.
   `Number(marketParameters.split("=")[1])`), not a `{ line: 2.5 }` object.
   De-margined implied probabilities live in the parallel `Pct` array
   (strings, e.g. `"53.937"`), keyed by position against `PriceNames`
   (`["over", "under"]`) — not as named fields on each price entry.
8. **`/fixtures/validation`'s `snapshot.FixtureId` is a packed value**, not
   the plain fixture id: `FixtureId=281474994947694` decodes to
   `pureFixtureId = packedId % 2^48 = 18237038` and
   `gameState = floor(packedId / 2^48) = 1` ("Scheduled" — this reflects the
   fixture's state as of the _daily fixture-root_ window used for the
   on-chain proof, not the live match state at capture time).

## Re-running for a different fixture

```bash
cp .env.example .env
# Fill in TXLINE_API_TOKEN, then explicitly export the file. The script does
# not auto-load .env.
set -a
source .env
set +a
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/txline/capture.ts <id>
```

Alternatively, export `TXLINE_API_BASE_URL`, `TXLINE_GUEST_JWT_URL`,
`TXLINE_API_TOKEN`, and optionally `TXLINE_FIXTURE_ID` directly in your shell.
The capture command overwrites the committed JSON files, so run it only when
you mean to replace the demo fixture.
