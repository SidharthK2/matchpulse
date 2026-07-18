import { useEffect, useRef, useState } from "react";
import { useDemoState } from "./useDemoState";
import { Ref } from "./Ref";
import type { DemoState } from "./types";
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
    { id: "halftime", label: "Halftime detected", done: state.trigger.fired },
    { id: "question", label: "Question selected", done: !!state.threshold },
    { id: "market", label: "Market opened", done: !!state.market },
    {
      id: "positions",
      label: "Positions escrowed",
      done: state.positions.length >= 2,
    },
    {
      id: "verified",
      label: "Result verified",
      done: !!state.verification?.validated,
    },
    {
      id: "paid",
      label: "Winner paid",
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
    <div className="flex flex-wrap items-center gap-x-1 gap-y-2 rounded-lg border px-3 py-2.5 text-xs sm:text-sm">
      {stages.map((s, i) => {
        const isCurrent = i === currentIndex;
        return (
          <div key={s.id} className="flex items-center gap-1.5">
            <span
              className={cn(
                "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold",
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
            {i < stages.length - 1 && (
              <span className="mx-1.5 text-muted-foreground/30">&rarr;</span>
            )}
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
  if (state.replay.status !== "paused") return null;
  const bothIn = state.positions.length >= 2;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500 bg-amber-950/40 p-3.5 text-amber-200">
      <div className="flex items-center gap-2.5">
        <span className="animate-pulse text-lg" aria-hidden>
          &#9208;
        </span>
        <div className="flex flex-col">
          <span className="font-medium">
            Halftime &mdash; market open. Place positions, then continue.
          </span>
          {bothIn && (
            <span className="text-xs text-amber-300/80">
              Both players are in &mdash; this will auto-continue shortly.
            </span>
          )}
        </div>
      </div>
      <Button
        className="border-amber-400 bg-amber-500 text-black hover:bg-amber-400"
        disabled={disabled}
        onClick={onContinue}
      >
        Continue second half
      </Button>
    </div>
  );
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
    <Card className={cn(isWinner && "ring-2 ring-emerald-500")}>
      <CardHeader>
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
          <div className="flex flex-col gap-2">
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
                className="mt-1 border-emerald-500 bg-emerald-500 text-black hover:bg-emerald-400"
                disabled={claimPending}
                onClick={() => onClaim(wallet)}
              >
                Claim{" "}
                {market?.status === "void" ? market.stakeSol : market?.potSol}{" "}
                SOL
              </Button>
            )}

            {position.claimed && (
              <div
                className={cn(
                  "font-medium",
                  market?.status === "void"
                    ? "text-muted-foreground"
                    : "text-emerald-400"
                )}
              >
                {market?.status === "void"
                  ? `Player ${wallet} refunded ${position.payoutSol} SOL — market voided`
                  : `Player ${wallet} won ${position.payoutSol} SOL — final score verified by TxLINE`}
              </div>
            )}

            {isSettledLoser && (
              <span className="text-sm text-muted-foreground">no payout</span>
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
    const closeness =
      Math.abs(yes - 50) <= 15
        ? "almost a coin flip"
        : yes > 50
        ? "lean toward yes"
        : "lean toward no";
    return (
      <p className="text-base text-muted-foreground">
        TxLINE&rsquo;s live odds make this {closeness}: YES {yes}% &middot; NO{" "}
        {no}%
      </p>
    );
  }
  return (
    <p className="text-base text-muted-foreground">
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
        On-chain evidence{" "}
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
                label="market"
              />
            </div>
            <div className="flex flex-wrap gap-4">
              {market.txs.create && (
                <Ref
                  value={market.txs.create}
                  kind="tx"
                  chainMode={state.chainMode}
                  label="create"
                />
              )}
              {market.txs.lock && (
                <Ref
                  value={market.txs.lock}
                  kind="tx"
                  chainMode={state.chainMode}
                  label="lock"
                />
              )}
              {market.txs.settle && (
                <Ref
                  value={market.txs.settle}
                  kind="tx"
                  chainMode={state.chainMode}
                  label="settle"
                />
              )}
              {market.txs.void && (
                <Ref
                  value={market.txs.void}
                  kind="tx"
                  chainMode={state.chainMode}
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
                    label="position"
                  />
                  <Ref
                    value={p.tx}
                    kind="tx"
                    chainMode={state.chainMode}
                    label="tx"
                  />
                  {p.claimTx && (
                    <Ref
                      value={p.claimTx}
                      kind="tx"
                      chainMode={state.chainMode}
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
  if (state.chainMode === "anchor") {
    return (
      <Badge
        variant="outline"
        className="border-emerald-500 text-emerald-400 uppercase"
      >
        Live &middot; local chain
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
    <div className="mx-auto flex max-w-3xl flex-col gap-7 px-5 py-6 pb-16">
      <header className="flex flex-col gap-3 border-b pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-4xl font-bold tracking-tight">MatchPulse</h1>
            <p className="text-base text-muted-foreground">
              Live sports questions, opened automatically and settled by proof.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {mock && (
              <Badge
                variant="outline"
                className="border-amber-500 bg-amber-950/40 text-amber-400 uppercase"
              >
                Mock mode
              </Badge>
            )}
            <ChainStatusBadge state={state} connected={connected} mock={mock} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline" className="text-muted-foreground">
            Real TxLINE replay
          </Badge>
          <Badge variant="outline" className="text-muted-foreground">
            On-chain SOL escrow
          </Badge>
          <Badge variant="outline" className="text-muted-foreground">
            TxLINE proof settlement
          </Badge>
        </div>
      </header>

      <FailureAlert state={state} />

      <ProgressStrip state={state} />

      <HalftimeBanner
        state={state}
        onContinue={handleContinue}
        disabled={isPending}
      />

      <Card>
        <CardContent className="flex flex-col items-center gap-3 text-center">
          <div className="flex gap-2.5 text-lg text-muted-foreground">
            <span>{fixture.participant1}</span>
            <span className="opacity-60">vs</span>
            <span>{fixture.participant2}</span>
          </div>
          <div className="font-mono text-7xl font-bold leading-none sm:text-8xl">
            {replay.participant1Goals} &ndash; {replay.participant2Goals}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <span className="text-lg font-semibold">
              {humanizePhase(replay.phase)}
            </span>
            <Button
              variant="outline"
              className="border-sky-500 text-sky-400 hover:bg-sky-950/40"
              onClick={() => send({ type: "start" })}
            >
              {replay.status === "idle"
                ? "Run live demo"
                : replay.status === "finished"
                ? "Replay demo"
                : "Start"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {!trigger.fired && (
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="outline" className="text-muted-foreground uppercase">
            Waiting for halftime
          </Badge>
        </div>
      )}

      {market && (
        <Card>
          <CardHeader>
            <CardTitle className="text-3xl leading-snug font-bold">
              {market.question}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              <MarketStatusBadge status={market.status} />
              {market.outcome && (
                <Badge
                  variant="outline"
                  className={cn(
                    "uppercase",
                    market.outcome === "YES" &&
                      "border-emerald-500 text-emerald-400",
                    market.outcome === "NO" && "border-red-500 text-red-400",
                    market.outcome === "VOID" && "text-muted-foreground"
                  )}
                >
                  Outcome: {market.outcome}
                </Badge>
              )}
            </div>
            <OddsSummary state={state} />
            <OnChainEvidence state={state} />
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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

      {state.verification && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm uppercase tracking-wide text-muted-foreground">
              TxLINE verification
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Badge
              variant="outline"
              className={cn(
                "w-fit uppercase",
                state.verification.validated
                  ? "border-emerald-500 text-emerald-400"
                  : "border-red-500 text-red-400"
              )}
            >
              {state.verification.validated ? "Result verified" : "Failed"}
            </Badge>
            <p className="text-sm">{state.verification.summary}</p>
            {state.verification.tx && (
              <Ref
                value={state.verification.tx}
                kind="tx"
                chainMode={state.chainMode}
                label="proof tx"
              />
            )}
          </CardContent>
        </Card>
      )}

      <details className="group rounded-lg border p-3">
        <summary className="cursor-pointer list-none text-sm font-medium text-muted-foreground select-none">
          Technical event log{" "}
          <span className="text-xs group-open:hidden">(show)</span>
          <span className="hidden text-xs group-open:inline">(hide)</span>
        </summary>
        <ol className="mt-3 flex flex-col gap-2.5">
          {state.timeline.map((entry, i) => (
            <li
              key={i}
              className={cn(
                "flex gap-3.5 border-l-2 pl-3 text-sm",
                entry.message.includes("FAILED") && "text-red-400"
              )}
            >
              <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                {formatClock(entry.at)}
              </span>
              <span>{entry.message}</span>
            </li>
          ))}
        </ol>
      </details>

      {state.chainMode === "anchor" && state.cluster && (
        <footer className="text-center font-mono text-xs text-muted-foreground">
          cluster: {state.cluster}
        </footer>
      )}
    </div>
  );
}

export default App;
