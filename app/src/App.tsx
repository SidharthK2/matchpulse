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

function MarketStatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={cn("uppercase", STATUS_CLASS[status])}>
      {STATUS_LABEL[status] ?? status}
    </Badge>
  );
}

function WalletCard({
  wallet,
  state,
  onPredict,
  onClaim,
}: {
  wallet: "A" | "B";
  state: DemoState;
  onPredict: (wallet: "A" | "B", prediction: "YES" | "NO") => void;
  onClaim: (wallet: "A" | "B") => void;
}) {
  const position = state.positions.find((p) => p.wallet === wallet);
  const market = state.market;
  const marketOpen = market?.status === "open";
  const disabled = !marketOpen || !!position;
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
          <CardTitle className="text-lg">Wallet {wallet}</CardTitle>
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
            <Ref
              value={position.address}
              kind="address"
              chainMode={state.chainMode}
              label="position"
            />
            <Ref
              value={position.tx}
              kind="tx"
              chainMode={state.chainMode}
              label="tx"
            />

            {canClaim && (
              <Button
                className="mt-1 border-emerald-500 bg-emerald-500 text-black hover:bg-emerald-400"
                onClick={() => onClaim(wallet)}
              >
                Claim
              </Button>
            )}

            {position.claimed && (
              <div className="flex flex-col gap-1.5">
                <div
                  className={cn(
                    "font-mono text-sm font-semibold",
                    market?.status === "void"
                      ? "text-muted-foreground"
                      : "text-emerald-400"
                  )}
                >
                  {market?.status === "void"
                    ? `refunded ${position.payoutSol} SOL`
                    : `won ${position.payoutSol} SOL`}
                </div>
                {position.claimTx && (
                  <Ref
                    value={position.claimTx}
                    kind="tx"
                    chainMode={state.chainMode}
                    label="claim tx"
                  />
                )}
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

function ThresholdDerivation({ state }: { state: DemoState }) {
  const t = state.threshold;
  if (!t) return null;
  if (t.oddsDerived) {
    return (
      <div className="flex flex-wrap items-center gap-2.5 text-sm">
        <Badge className="border-emerald-500 bg-emerald-950/60 text-emerald-400 uppercase">
          Odds-derived
        </Badge>
        <span>
          totals line {t.oddsLine} &rarr; N = {t.n}
          {typeof t.overImpliedPct === "number" && (
            <> &middot; implied P(over) {t.overImpliedPct}%</>
          )}
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2.5 text-sm">
      <Badge className="border-amber-500 bg-amber-950/60 text-amber-400 uppercase">
        Fallback
      </Badge>
      <span>halftime total + 2 &rarr; N = {t.n}</span>
    </div>
  );
}

function App() {
  const { state, connected, mock, send } = useDemoState();

  if (!state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        <p>Connecting to MatchPulse…</p>
      </div>
    );
  }

  const { fixture, replay, trigger, market } = state;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-7 px-5 py-6 pb-16">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <h1 className="text-3xl font-bold tracking-tight">MatchPulse</h1>
        <div className="flex flex-wrap gap-2">
          {mock && (
            <Badge
              variant="outline"
              className="border-amber-500 bg-amber-950/40 text-amber-400 uppercase"
            >
              Mock mode
            </Badge>
          )}
          {state.chainMode === "memory" && (
            <Badge
              variant="outline"
              className="border-sky-500 bg-sky-950/40 text-sky-400 uppercase"
            >
              Memory mode
            </Badge>
          )}
          <Badge
            variant="outline"
            className={cn(
              "uppercase",
              connected || mock
                ? "border-emerald-500 text-emerald-400"
                : "border-red-500 text-red-400"
            )}
          >
            {mock ? "Mock" : connected ? "Connected" : "Disconnected"}
          </Badge>
        </div>
      </header>

      <Card>
        <CardContent className="flex flex-col items-center gap-3 text-center">
          <div className="flex gap-2.5 text-lg text-muted-foreground">
            <span>{fixture.participant1}</span>
            <span className="opacity-60">vs</span>
            <span>{fixture.participant2}</span>
          </div>
          <div className="font-mono text-6xl font-bold leading-none sm:text-7xl">
            {replay.participant1Goals} &ndash; {replay.participant2Goals}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 text-sm text-muted-foreground">
            <Badge variant="outline" className="uppercase">
              {replay.status}
            </Badge>
            <span className="font-mono">phase: {replay.phase}</span>
            <span className="font-mono">seq: {replay.lastSequence}</span>
            <Button
              variant="outline"
              className="border-sky-500 text-sky-400 hover:bg-sky-950/40"
              onClick={() => send({ type: "start" })}
            >
              Start
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Badge
          variant="outline"
          className={cn(
            "uppercase",
            trigger.fired
              ? "border-amber-500 bg-amber-950/40 text-amber-400"
              : "text-muted-foreground"
          )}
        >
          {trigger.fired ? "Trigger fired" : "Waiting for halftime"}
        </Badge>
        {trigger.fired && trigger.firedAtSequence !== undefined && (
          <span className="font-mono text-sm text-muted-foreground">
            at sequence {trigger.firedAtSequence}
          </span>
        )}
      </div>

      {market && (
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl leading-snug font-bold">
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
            <ThresholdDerivation state={state} />
            <div className="flex flex-wrap gap-5 font-mono text-sm text-muted-foreground">
              <span>
                halftime score: {market.halftimeParticipant1Goals}-
                {market.halftimeParticipant2Goals}
              </span>
              <span>opening sequence: {market.openingSequence}</span>
            </div>
            <div className="flex flex-wrap gap-5 font-mono text-sm text-muted-foreground">
              <span>{market.stakeSol} SOL per position</span>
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
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <WalletCard
          wallet="A"
          state={state}
          onPredict={(w, p) =>
            send({ type: "predict", wallet: w, prediction: p })
          }
          onClaim={(w) => send({ type: "claim", wallet: w })}
        />
        <WalletCard
          wallet="B"
          state={state}
          onPredict={(w, p) =>
            send({ type: "predict", wallet: w, prediction: p })
          }
          onClaim={(w) => send({ type: "claim", wallet: w })}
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
              {state.verification.validated ? "Validated" : "Failed"}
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

      {state.winners.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm uppercase tracking-wide text-muted-foreground">
              Winners
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2.5">
            {state.winners.map((w) => (
              <Badge
                key={w}
                className="border-emerald-500 bg-emerald-500 px-3.5 py-1 text-sm text-black uppercase"
              >
                Wallet {w}
              </Badge>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm uppercase tracking-wide text-muted-foreground">
            Market lifecycle
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="flex flex-col gap-2.5">
            {state.timeline.map((entry, i) => (
              <li key={i} className="flex gap-3.5 border-l-2 pl-3 text-sm">
                <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                  {entry.at}
                </span>
                <span>{entry.message}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      {state.chainMode === "anchor" && state.cluster && (
        <footer className="text-center font-mono text-xs text-muted-foreground">
          cluster: {state.cluster}
        </footer>
      )}
    </div>
  );
}

export default App;
