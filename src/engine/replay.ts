import { EventEmitter } from "node:events";
import type { ScoreUpdate } from "../txodds/types.ts";

export interface ReplayDriverOptions {
  /** Milliseconds between emitted updates (pacing). Default 400ms. */
  paceMs?: number;
  /**
   * Phase at which the driver pauses after emitting the update, waiting for
   * an explicit resume() call — gives the demo a window to create the
   * market and accept predictions. Default "HT".
   */
  pauseAtPhase?: ScoreUpdate["phase"];
  /**
   * Safety-net auto-resume: if nothing calls resume() within this many ms of
   * pausing, the driver resumes on its own so the demo never hangs
   * indefinitely (e.g. the fixture wasn't eligible and no market was
   * created). Undefined disables the safety net (wait for resume() only).
   */
  autoResumeMs?: number;
}

export type ReplayStatus = "idle" | "playing" | "paused" | "finished";

/**
 * Replays a sequence of already-normalized ScoreUpdates in order, at a
 * configurable pace, pausing at a configured phase (HT by default) until
 * resumed — either explicitly (the keeper calls resume() once it has
 * created the market and held the prediction window open) or automatically
 * after `autoResumeMs` as a safety net.
 *
 * Emits:
 *   "update" (update: ScoreUpdate, index: number)
 *   "paused" (update: ScoreUpdate)
 *   "resumed"
 *   "finished"
 */
export class ReplayDriver extends EventEmitter {
  private readonly updates: ScoreUpdate[];
  private readonly paceMs: number;
  private readonly pauseAtPhase: ScoreUpdate["phase"];
  private readonly autoResumeMs: number | undefined;

  private index = 0;
  private status: ReplayStatus = "idle";
  private timer: NodeJS.Timeout | undefined;
  private autoResumeTimer: NodeJS.Timeout | undefined;
  private hasPausedOnce = false;

  constructor(updates: ScoreUpdate[], options: ReplayDriverOptions = {}) {
    super();
    this.updates = updates;
    this.paceMs = options.paceMs ?? 400;
    this.pauseAtPhase = options.pauseAtPhase ?? "HT";
    this.autoResumeMs = options.autoResumeMs;
  }

  getStatus(): ReplayStatus {
    return this.status;
  }

  /** Starts (or restarts from the beginning) the replay. */
  start(): void {
    this.clearTimers();
    this.index = 0;
    this.hasPausedOnce = false;
    this.status = "playing";
    this.scheduleNext(0);
  }

  /** Resumes a paused replay. No-op if not currently paused. */
  resume(): void {
    if (this.status !== "paused") return;
    this.clearTimers();
    this.status = "playing";
    this.emit("resumed");
    this.scheduleNext(this.paceMs);
  }

  stop(): void {
    this.clearTimers();
    this.status = "finished";
  }

  private clearTimers(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.autoResumeTimer) clearTimeout(this.autoResumeTimer);
    this.timer = undefined;
    this.autoResumeTimer = undefined;
  }

  private scheduleNext(delayMs: number): void {
    this.timer = setTimeout(() => this.emitNext(), delayMs);
  }

  private emitNext(): void {
    if (this.index >= this.updates.length) {
      this.status = "finished";
      this.emit("finished");
      return;
    }

    const update = this.updates[this.index];
    this.index += 1;
    this.emit("update", update, this.index - 1);

    const shouldPause =
      update.phase === this.pauseAtPhase && !this.hasPausedOnce;
    if (shouldPause) {
      this.hasPausedOnce = true;
      this.status = "paused";
      this.emit("paused", update);
      if (this.autoResumeMs !== undefined) {
        this.autoResumeTimer = setTimeout(
          () => this.resume(),
          this.autoResumeMs
        );
      }
      return;
    }

    // Not pausing: schedule the next tick, which will emit "finished" once
    // the index runs off the end of the updates array.
    this.scheduleNext(this.paceMs);
  }
}
