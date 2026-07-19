import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Megaphone } from "lucide-react";
import { useDemoState } from "./useDemoState";
import { Ref } from "./Ref";
import type { DemoState, MatchEvent } from "./types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<string, string> = {
  open: "OPEN",
  locked: "LOCKED",
  settled: "SETTLED",
  void: "VOID",
};

const STATUS_CLASS: Record<string, string> = {
  open: "border-sky-500 text-sky-400 bg-sky-950/40",
  locked: "border-amber-500 text-amber-400 bg-amber-950/40",
  settled: "border-emerald-500 text-emerald-400 bg-emerald-950/40",
  void: "border-muted-foreground text-muted-foreground bg-muted/40",
};

const PHASE_LABEL: Record<string, string> = {
  PRE: "Pre-match",
  H1: "First half",
  HT: "Halftime",
  H2: "Second half",
  FINAL: "Full time",
  ABANDONED: "Abandoned",
};

function humanizePhase(phase: string): string {
  return PHASE_LABEL[phase] ?? phase;
}

/** Match-clock text from the derived minute: 23′, 45+′, HT, 90+′, FT. */
function formatMinute(replay: DemoState["replay"]): string | null {
  const { phase, minute } = replay;
  if (phase === "HT") return "HT";
  if (phase === "FINAL") return "FT";
  if (minute === undefined) return null;
  if (phase === "H1" && minute > 45) return "45+′";
  if (phase === "H2" && minute > 90) return "90+′";
  return `${minute}′`;
}

const EVENT_ICON: Record<MatchEvent["kind"], ReactNode> = {
  goal: "⚽",
  var: "\u{1F4FA}",
  card: "\u{1F7E8}",
  chance: "⚡",
  phase: (
    <Megaphone
      className="inline-block h-3.5 w-3.5 text-amber-400"
      aria-hidden
    />
  ),
  info: "·",
};

/** Feed-row minute, consistent with the scoreboard clock (45+′/90+′/HT/FT). */
function formatEventMinute(e: MatchEvent): string {
  if (e.phase === "HT") return "HT";
  if (e.phase === "FINAL") return "FT";
  if (e.minute === undefined) return "";
  if (e.phase === "H1" && e.minute > 45) return "45+′";
  if (e.phase === "H2" && e.minute > 90) return "90+′";
  return `${e.minute}′`;
}

/** Spectator ticker: the latest match moments, newest on top. */
function EventFeed({ state }: { state: DemoState }) {
  if (state.replay.status === "idle" || state.events.length === 0) return null;
  const events = [...state.events].slice(-6).reverse();
  const latest = events[0];
  return (
    <details className="group rounded-lg border bg-card/40">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm select-none">
        <span className="shrink-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Latest event
        </span>
        <span className="flex min-w-0 flex-1 items-center justify-end gap-2 text-right">
          <span className="font-mono text-xs text-muted-foreground">
            {formatEventMinute(latest)}
          </span>
          <span aria-hidden>{EVENT_ICON[latest.kind]}</span>
          <span className="truncate font-medium">{latest.label}</span>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground group-open:hidden">
          +{Math.max(0, events.length - 1)}
        </span>
      </summary>
      <div className="grid max-h-36 gap-1 overflow-y-auto border-t px-3 py-2">
        {events.slice(1).map((e) => (
          <div
            key={`${e.sequence}-${e.label}`}
            className="flex items-baseline gap-2 text-xs text-muted-foreground"
          >
            <span className="w-9 shrink-0 text-right font-mono">
              {formatEventMinute(e)}
            </span>
            <span aria-hidden>{EVENT_ICON[e.kind]}</span>
            <span className="truncate">{e.label}</span>
          </div>
        ))}
      </div>
    </details>
  );
}

/** Ticks a client-side countdown toward an epoch-ms deadline. */
function useCountdownSeconds(deadlineMs: number | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadlineMs === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [deadlineMs]);
  if (deadlineMs === undefined) return null;
  return Math.max(0, Math.ceil((deadlineMs - now) / 1000));
}

function MarketStatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={cn("uppercase", STATUS_CLASS[status])}>
      {STATUS_LABEL[status] ?? status}
    </Badge>
  );
}

/** HH:MM:SS in the viewer's local time; falls back to the raw string if it
 * isn't parseable (defensive only — the server always sends ISO-8601). */
function formatClock(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  return d.toLocaleTimeString(undefined, { hour12: false });
}

type PendingAction =
  | { type: "predict"; wallet: "A" | "B" }
  | { type: "claim"; wallet: "A" | "B" }
  | { type: "continue" };

type StageId =
  | "halftime"
  | "question"
  | "market"
  | "positions"
  | "verified"
  | "paid";

function computeStages(
  state: DemoState
): { id: StageId; label: string; done: boolean }[] {
  return [
    { id: "halftime", label: "Halftime", done: state.trigger.fired },
    { id: "question", label: "Question", done: !!state.threshold },
    { id: "market", label: "Market", done: !!state.market },
    {
      id: "positions",
      label: "Escrow",
      done: state.positions.length >= 2,
    },
    {
      id: "verified",
      label: state.chainMode === "memory" ? "Result" : "Proof",
      done: !!state.verification?.validated,
    },
    {
      id: "paid",
      label: "Paid",
      done: state.positions.some(
        (p) => p.claimed && typeof p.payoutSol === "number"
      ),
    },
  ];
}

function ProgressStrip({ state }: { state: DemoState }) {
  const stages = computeStages(state);
  const currentIndex = stages.findIndex((s) => !s.done);
  return (
    <div className="grid grid-cols-6 overflow-hidden rounded-lg border bg-card/30 text-[11px] sm:text-xs">
      {stages.map((s, i) => {
        const isCurrent = i === currentIndex;
        return (
          <div
            key={s.id}
            className={cn(
              "flex min-w-0 items-center justify-center gap-1.5 border-r px-1.5 py-2 last:border-r-0",
              isCurrent && "bg-sky-950/25"
            )}
          >
            <span
              className={cn(
                "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[9px] font-semibold",
                s.done
                  ? "border-emerald-500 bg-emerald-500 text-black"
                  : isCurrent
                  ? "border-sky-400 text-sky-400"
                  : "border-muted-foreground/40 text-muted-foreground"
              )}
            >
              {i + 1}
            </span>
            <span
              className={cn(
                "whitespace-nowrap",
                s.done
                  ? "text-emerald-400"
                  : isCurrent
                  ? "font-medium text-foreground"
                  : "text-muted-foreground"
              )}
            >
              {s.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Surfaces the newest timeline entry when it's a command failure. Since the
 * timeline only ever grows, this clears itself the moment a subsequent
 * (non-failed) entry is appended, per contract section 4 ("Command
 * errors") — plus a manual X for the operator. */
function FailureAlert({ state }: { state: DemoState }) {
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const last = state.timeline[state.timeline.length - 1];
  const isFailure = !!last && last.message.includes("FAILED");
  const key = isFailure ? `${state.timeline.length}:${last.message}` : null;
  if (!isFailure || !last || key === dismissedKey) return null;
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-red-500 bg-red-950/40 p-3 text-sm text-red-300">
      <span>{last.message}</span>
      <button
        aria-label="Dismiss"
        className="shrink-0 leading-none text-red-300 hover:text-red-100"
        onClick={() => setDismissedKey(key)}
      >
        &times;
      </button>
    </div>
  );
}

function HalftimeBanner({
  state,
  onContinue,
  disabled,
}: {
  state: DemoState;
  onContinue: () => void;
  disabled: boolean;
}) {
  const countdown = useCountdownSeconds(state.secondHalfResumeAtMs);
  if (state.replay.status !== "paused") return null;
  const bothIn = state.positions.length >= 2;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
      <div className="flex min-w-0 items-center gap-2">
        <span className="animate-pulse" aria-hidden>
          &#9208;
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="font-medium">
            {bothIn
              ? "Both bets are in!"
              : state.chainMode === "memory"
              ? "Halftime — market open. Place both predictions."
              : "Halftime — market open. Place both bets."}
          </span>
          <span className="truncate text-xs text-amber-300/80">
            {bothIn && countdown !== null
              ? `Locks in ${countdown}s at second-half kickoff.`
              : state.chainMode === "memory"
              ? "Suggested path: Player A = YES · Player B = NO."
              : "The replay waits; the market locks at kickoff."}
          </span>
        </div>
      </div>
      <Button
        size="sm"
        className="border-amber-400 bg-amber-500 text-black hover:bg-amber-400"
        disabled={disabled || (state.chainMode === "memory" && !bothIn)}
        onClick={onContinue}
      >
        {state.chainMode === "memory"
          ? bothIn
            ? "Continue to full time"
            : "Add both predictions"
          : bothIn
          ? "Kick off now"
          : "Skip to second half"}
      </Button>
    </div>
  );
}

/**
 * Full-time settlement moment: full-time whistle -> proving on-chain ->
 * outcome declared. Rendered between lock and claim so the payoff of the
 * whole demo (proof-settled market) is impossible to miss.
 */
function FullTimeBanner({ state }: { state: DemoState }) {
  const { market, verification, replay } = state;
  if (!market || replay.phase !== "FINAL") return null;
  const simulated = state.chainMode === "memory";

  if (market.status === "locked" && !verification) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-sky-500 bg-sky-950/40 px-3 py-2 text-sm text-sky-200">
        <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
        <span className="font-medium">
          {simulated
            ? "Full time! Checking the simulated result…"
            : "Full time! Proving the final score on-chain…"}
        </span>
      </div>
    );
  }

  if (market.status === "settled" && market.outcome) {
    const winnerLabel =
      state.winners.length > 0
        ? `Player ${state.winners.join(" & Player ")} won — claim the pot.`
        : "No winning side — stakes are refundable.";
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">
        <span aria-hidden>&#127942;</span>
        <span className="font-medium">
          Final score {replay.participant1Goals}&ndash;
          {replay.participant2Goals}{" "}
          {simulated ? "checked in this browser" : "proven on-chain"} &middot;
          Outcome {market.outcome} &middot; {winnerLabel}
        </span>
      </div>
    );
  }

  return null;
}

function WalletCard({
  wallet,
  state,
  onPredict,
  onClaim,
  predictPending,
  claimPending,
}: {
  wallet: "A" | "B";
  state: DemoState;
  onPredict: (wallet: "A" | "B", prediction: "YES" | "NO") => void;
  onClaim: (wallet: "A" | "B") => void;
  predictPending: boolean;
  claimPending: boolean;
}) {
  const position = state.positions.find((p) => p.wallet === wallet);
  const market = state.market;
  const marketOpen = market?.status === "open";
  const disabled = !marketOpen || !!position || predictPending;
  const isWinner = state.winners.includes(wallet);
  const isRefund =
    !!market &&
    (market.status === "void" ||
      (market.status === "settled" && state.winners.length === 0));
  const claimAmount = isRefund
    ? market?.stakeSol
    : market && state.winners.length > 0
    ? market.potSol / state.winners.length
    : undefined;

  const canClaim =
    !!position &&
    !!market &&
    !position.claimed &&
    (market.status === "void" ||
      (market.status === "settled" &&
        (position.prediction === market.outcome ||
          state.winners.length === 0)));

  const isSettledLoser =
    !!position &&
    !!market &&
    market.status === "settled" &&
    !position.claimed &&
    state.winners.length > 0 &&
    position.prediction !== market.outcome;

  return (
    <Card size="sm" className={cn(isWinner && "ring-2 ring-emerald-500")}>
      <CardHeader className="pb-0">
        <div className="flex items-center justify-between">
          <CardTitle className="text-lg">
            Player {wallet}
            {position && (
              <span className="font-normal text-muted-foreground">
                {" "}
                &mdash; {position.prediction} side
              </span>
            )}
          </CardTitle>
          {isWinner && (
            <Badge className="border-emerald-500 bg-emerald-500 text-black uppercase">
              Winner
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {position ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2.5">
              <div
                className={cn(
                  "text-2xl font-bold",
                  position.prediction === "YES"
                    ? "text-emerald-400"
                    : "text-red-400"
                )}
              >
                {position.prediction}
              </div>
              {market && (
                <span className="font-mono text-xs text-muted-foreground">
                  staked {market.stakeSol} SOL
                </span>
              )}
            </div>

            {canClaim && (
              <Button
                className="border-emerald-500 bg-emerald-500 text-black hover:bg-emerald-400"
                disabled={claimPending}
                onClick={() => onClaim(wallet)}
              >
                Claim {claimAmount}{" "}
                {state.chainMode === "memory" ? "simulated SOL" : "SOL"}
              </Button>
            )}

            {position.claimed && (
              <div
                className={cn(
                  "font-medium",
                  isRefund ? "text-muted-foreground" : "text-emerald-400"
                )}
              >
                {isRefund
                  ? `Player ${wallet} refunded ${position.payoutSol} SOL — no winning side`
                  : `Player ${wallet} won ${position.payoutSol} SOL — ${
                      state.chainMode === "memory"
                        ? "browser simulation complete"
                        : "final score verified by TxLINE"
                    }`}
              </div>
            )}

            {isSettledLoser && (
              <span className="text-sm text-muted-foreground">No payout</span>
            )}
          </div>
        ) : (
          <div className="flex gap-2.5">
            <Button
              className="flex-1 border-emerald-500 text-emerald-400 hover:bg-emerald-950/40"
              variant="outline"
              disabled={disabled}
              onClick={() => onPredict(wallet, "YES")}
            >
              YES
            </Button>
            <Button
              className="flex-1 border-red-500 text-red-400 hover:bg-red-950/40"
              variant="outline"
              disabled={disabled}
              onClick={() => onPredict(wallet, "NO")}
            >
              NO
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** The judge-facing, plain-English read of the odds — technical derivation
 * (line, N, fallback method) lives in the evidence section below. */
function OddsSummary({ state }: { state: DemoState }) {
  const t = state.threshold;
  if (!t) return null;
  if (t.oddsDerived && typeof t.overImpliedPct === "number") {
    const yes = Math.round(t.overImpliedPct);
    const no = 100 - yes;
    return (
      <p className="text-sm leading-snug text-muted-foreground">
        {state.chainMode === "memory"
          ? "Demo odds calibration picked the closest-to-even question: "
          : "Within the Total Goals template, TxLINE’s real bookmaker consensus picked the closest-to-even question: "}
        YES {yes}% &middot; NO {no}%
      </p>
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      This question was set from the halftime score &mdash; no live odds were
      available.
    </p>
  );
}

function OnChainEvidence({ state }: { state: DemoState }) {
  const { threshold: t, market, replay } = state;
  return (
    <details className="group rounded-lg border p-3">
      <summary className="cursor-pointer list-none text-sm font-medium text-muted-foreground select-none">
        {state.chainMode === "memory"
          ? "Simulation details"
          : "On-chain evidence"}{" "}
        <span className="text-xs group-open:hidden">(show)</span>
        <span className="hidden text-xs group-open:inline">(hide)</span>
      </summary>
      <div className="mt-3 flex flex-col gap-4 text-sm">
        <div className="flex flex-wrap gap-5 font-mono text-xs text-muted-foreground">
          <span>replay status: {replay.status}</span>
          <span>phase code: {replay.phase}</span>
          <span>seq: {replay.lastSequence}</span>
        </div>
        {t && (
          <div className="flex flex-wrap items-center gap-2.5">
            {t.oddsDerived ? (
              <Badge className="border-emerald-500 bg-emerald-950/60 text-emerald-400 uppercase">
                Odds-derived
              </Badge>
            ) : (
              <Badge className="border-amber-500 bg-amber-950/60 text-amber-400 uppercase">
                Fallback
              </Badge>
            )}
            <span className="font-mono text-xs text-muted-foreground">
              {t.oddsDerived
                ? `totals line ${t.oddsLine} → N = ${t.n}${
                    typeof t.overImpliedPct === "number"
                      ? ` · implied P(over) ${t.overImpliedPct}%`
                      : ""
                  }`
                : `halftime total + 2 → N = ${t.n}`}
            </span>
          </div>
        )}
        {market && (
          <>
            <div className="flex flex-wrap gap-5 font-mono text-xs text-muted-foreground">
              <span>
                halftime score: {market.halftimeParticipant1Goals}-
                {market.halftimeParticipant2Goals}
              </span>
              <span>opening sequence: {market.openingSequence}</span>
              <span>pot {market.potSol} SOL</span>
            </div>
            <Separator />
            <div className="flex flex-wrap gap-4">
              <Ref
                value={market.address}
                kind="address"
                chainMode={state.chainMode}
                cluster={state.cluster}
                label="market"
              />
            </div>
            <div className="flex flex-wrap gap-4">
              {market.txs.create && (
                <Ref
                  value={market.txs.create}
                  kind="tx"
                  chainMode={state.chainMode}
                  cluster={state.cluster}
                  label="create"
                />
              )}
              {market.txs.lock && (
                <Ref
                  value={market.txs.lock}
                  kind="tx"
                  chainMode={state.chainMode}
                  cluster={state.cluster}
                  label="lock"
                />
              )}
              {market.txs.settle && (
                <Ref
                  value={market.txs.settle}
                  kind="tx"
                  chainMode={state.chainMode}
                  cluster={state.cluster}
                  label="settle"
                />
              )}
              {market.txs.void && (
                <Ref
                  value={market.txs.void}
                  kind="tx"
                  chainMode={state.chainMode}
                  cluster={state.cluster}
                  label="void"
                />
              )}
            </div>
          </>
        )}
        {state.positions.length > 0 && (
          <>
            <Separator />
            <div className="flex flex-col gap-2.5">
              <span className="text-xs uppercase tracking-wide text-muted-foreground">
                Wallets
              </span>
              {state.positions.map((p) => (
                <div
                  key={p.wallet}
                  className="flex flex-wrap items-center gap-4"
                >
                  <span className="text-xs text-muted-foreground">
                    Player {p.wallet} ({p.prediction})
                  </span>
                  <Ref
                    value={p.address}
                    kind="address"
                    chainMode={state.chainMode}
                    cluster={state.cluster}
                    label="position"
                  />
                  <Ref
                    value={p.tx}
                    kind="tx"
                    chainMode={state.chainMode}
                    cluster={state.cluster}
                    label="tx"
                  />
                  {p.claimTx && (
                    <Ref
                      value={p.claimTx}
                      kind="tx"
                      chainMode={state.chainMode}
                      cluster={state.cluster}
                      label="claim tx"
                    />
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </details>
  );
}

function ChainStatusBadge({
  state,
  connected,
  mock,
}: {
  state: DemoState;
  connected: boolean;
  mock: boolean;
}) {
  if (!mock && !connected) {
    return (
      <Badge
        variant="outline"
        className="border-red-500 text-red-400 uppercase"
      >
        Disconnected
      </Badge>
    );
  }
  if (mock) {
    return (
      <Badge
        variant="outline"
        className="border-amber-500 bg-amber-950/40 text-amber-300 uppercase"
      >
        Browser Simulation
      </Badge>
    );
  }
  if (state.chainMode === "anchor") {
    const network = state.cluster?.includes("devnet")
      ? "devnet"
      : state.cluster?.includes("testnet")
      ? "testnet"
      : state.cluster?.includes("localhost") ||
        state.cluster?.includes("127.0.0.1")
      ? "local chain"
      : "mainnet";
    return (
      <Badge
        variant="outline"
        className="border-emerald-500 text-emerald-400 uppercase"
      >
        Live &middot; {network}
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="border-amber-500 text-amber-400 uppercase"
    >
      Simulation
    </Badge>
  );
}

function PlatformContext() {
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant="outline"
          className="w-fit border-sky-500/60 text-sky-300 uppercase"
        >
          Platform
        </Badge>
        <strong className="text-base">Dynamic, provable live markets</strong>
      </div>
      <p className="text-sm leading-snug text-muted-foreground">
        MatchPulse launches the strongest eligible question while the moment
        still matters. MVP: halftime &middot; total goals, calibrated by TxLINE
        odds and settled by proof.
      </p>
    </section>
  );
}

function App() {
  const { state, connected, mock, send } = useDemoState();
  const [pending, setPending] = useState<PendingAction | null>(null);
  const prevStateRef = useRef(state);

  useEffect(() => {
    if (prevStateRef.current !== state) {
      setPending(null);
      prevStateRef.current = state;
    }
  }, [state]);

  if (!state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        <p>Connecting to MatchPulse…</p>
      </div>
    );
  }

  const { fixture, replay, trigger, market } = state;

  function handlePredict(wallet: "A" | "B", prediction: "YES" | "NO") {
    setPending({ type: "predict", wallet });
    send({ type: "predict", wallet, prediction });
  }

  function handleClaim(wallet: "A" | "B") {
    setPending({ type: "claim", wallet });
    send({ type: "claim", wallet });
  }

  function handleContinue() {
    setPending({ type: "continue" });
    send({ type: "continue" });
  }

  const isPending = pending !== null;

  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col gap-3 px-4 py-3">
      <header className="flex items-center justify-between gap-4 border-b pb-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h1 className="text-3xl font-bold tracking-tight">MatchPulse</h1>
            <p className="text-sm text-muted-foreground">
              The right live market, launched automatically and settled by
              proof.
            </p>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {mock ? (
              <>
                Guided judge scenario &middot; simulated SOL escrow &middot; no
                transactions sent
              </>
            ) : state.chainMode === "memory" ? (
              <>
                TxLINE replay &middot; simulated SOL escrow &middot; no on-chain
                transactions
              </>
            ) : (
              <>
                Real TxLINE replay &middot; on-chain SOL escrow &middot; TxLINE
                proof settlement
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <ChainStatusBadge state={state} connected={connected} mock={mock} />
        </div>
      </header>

      {mock && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/60 bg-amber-950/25 px-3 py-2 text-sm text-amber-100">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <strong>Browser Simulation</strong>
            <span className="text-xs text-amber-200/80">
              Market, escrow, proof, and payout actions run only in this page;
              no wallet or Solana transaction is used.
            </span>
          </div>
          <Button
            asChild
            size="xs"
            variant="outline"
            className="border-amber-400/60 bg-amber-950/40 text-amber-100 hover:bg-amber-900/60"
          >
            <a
              href={new URL("demo.mp4", document.baseURI).toString()}
              target="_blank"
              rel="noreferrer"
            >
              Watch 105s real on-chain demo <span aria-hidden>↗</span>
            </a>
          </Button>
        </div>
      )}

      <FailureAlert state={state} />
      <ProgressStrip state={state} />

      <main className="grid flex-1 content-center items-center gap-3 lg:grid-cols-[0.78fr_1.32fr]">
        <section className="flex min-w-0 flex-col gap-3">
          <Card size="sm">
            <CardContent className="flex min-h-56 flex-col items-center justify-center gap-3 text-center">
              <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
                {replay.status === "playing" && (
                  <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-red-400">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" />
                    Live
                  </span>
                )}
                <span>{fixture.participant1}</span>
                <span className="opacity-50">vs</span>
                <span>{fixture.participant2}</span>
                {formatMinute(replay) && (
                  <span className="font-mono font-semibold text-foreground">
                    {formatMinute(replay)}
                  </span>
                )}
              </div>
              <div className="font-mono text-7xl font-bold leading-none">
                {replay.participant1Goals} &ndash; {replay.participant2Goals}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="font-semibold">
                  {humanizePhase(replay.phase)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-sky-500 text-sky-400 hover:bg-sky-950/40"
                  onClick={() => send({ type: "start" })}
                >
                  {replay.status === "idle"
                    ? "Run live demo"
                    : replay.status === "finished"
                    ? "Run again"
                    : "Start over"}
                </Button>
              </div>
              {replay.status === "playing" && !trigger.fired && (
                <p className="text-xs text-muted-foreground">
                  Market opens automatically at halftime.
                </p>
              )}
            </CardContent>
          </Card>

          <EventFeed state={state} />

          {state.verification && (
            <Card
              size="sm"
              className={cn(
                state.verification.validated
                  ? "border-emerald-500/50"
                  : "border-red-500/50"
              )}
            >
              <CardContent className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm">
                    {state.verification.validated
                      ? state.chainMode === "memory"
                        ? "Simulated result check passed"
                        : "TxLINE result proven on-chain"
                      : "TxLINE proof failed"}
                  </strong>
                  {state.verification.tx && (
                    <Ref
                      value={state.verification.tx}
                      kind="tx"
                      chainMode={state.chainMode}
                      cluster={state.cluster}
                      label="proof tx"
                    />
                  )}
                </div>
                <p className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                  {state.verification.summary}
                </p>
              </CardContent>
            </Card>
          )}
        </section>

        <section className="flex min-w-0 flex-col gap-3">
          <HalftimeBanner
            state={state}
            onContinue={handleContinue}
            disabled={isPending}
          />
          <FullTimeBanner state={state} />

          {market ? (
            <Card size="sm">
              <CardHeader className="pb-0">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <CardTitle className="max-w-xl text-2xl leading-tight font-bold">
                    {market.question}
                  </CardTitle>
                  <div className="flex shrink-0 flex-wrap gap-1.5">
                    <MarketStatusBadge status={market.status} />
                    {market.outcome && (
                      <Badge
                        variant="outline"
                        className={cn(
                          "uppercase",
                          market.outcome === "YES" &&
                            "border-emerald-500 text-emerald-400",
                          market.outcome === "NO" &&
                            "border-red-500 text-red-400",
                          market.outcome === "VOID" && "text-muted-foreground"
                        )}
                      >
                        {market.outcome}
                      </Badge>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                <OddsSummary state={state} />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border px-2.5 py-1.5 text-xs">
                  <span>
                    Entry{" "}
                    <strong className="font-mono">{market.stakeSol} SOL</strong>
                  </span>
                  <span>
                    Pool{" "}
                    <strong className="font-mono">{market.potSol} SOL</strong>
                  </span>
                  <span className="text-muted-foreground">
                    Winning side splits the{" "}
                    {state.chainMode === "memory" ? "simulated" : "on-chain"}{" "}
                    escrow
                  </span>
                </div>
                <OnChainEvidence state={state} />
              </CardContent>
            </Card>
          ) : (
            <PlatformContext />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <WalletCard
              wallet="A"
              state={state}
              onPredict={handlePredict}
              onClaim={handleClaim}
              predictPending={isPending}
              claimPending={isPending}
            />
            <WalletCard
              wallet="B"
              state={state}
              onPredict={handlePredict}
              onClaim={handleClaim}
              predictPending={isPending}
              claimPending={isPending}
            />
          </div>

          <details className="group rounded-lg border bg-card/30">
            <summary className="cursor-pointer list-none px-3 py-2 text-xs font-medium text-muted-foreground select-none">
              Technical details{" "}
              <span className="group-open:hidden">(show)</span>
              <span className="hidden group-open:inline">(hide)</span>
            </summary>
            <div className="max-h-40 overflow-y-auto border-t px-3 py-2">
              <ol className="flex flex-col gap-1.5">
                {state.timeline.map((entry, i) => (
                  <li
                    key={i}
                    className={cn(
                      "flex gap-2 border-l-2 pl-2 text-xs",
                      entry.message.includes("FAILED") && "text-red-400"
                    )}
                  >
                    <span className="whitespace-nowrap font-mono text-muted-foreground">
                      {formatClock(entry.at)}
                    </span>
                    <span>{entry.message}</span>
                  </li>
                ))}
              </ol>
              {state.chainMode === "anchor" && state.cluster && (
                <p className="mt-2 font-mono text-[11px] text-muted-foreground">
                  cluster: {state.cluster}
                </p>
              )}
            </div>
          </details>
        </section>
      </main>
    </div>
  );
}

export default App;
