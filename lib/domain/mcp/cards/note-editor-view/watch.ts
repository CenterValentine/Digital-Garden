/**
 * When to look for changes made elsewhere (in Thinketh, by an AI, in another chat).
 * No DOM and no host protocol: the gate drives this file with a fake clock.
 *
 * The chat app gives this View no live connection, only tool calls, so it asks. Each
 * ask wakes a function and the database, so it asks often only while the note is
 * being worked on, and not at all while nobody can see the editor.
 */

/** What a look found. "busy": not asked, because a save or a question is under way. */
export type Look = "changed" | "same" | "busy" | "failed" | "refused" | "gone";

export const WATCH = {
  /** While either side changed in the last `closeFor`. */
  close: 3000,
  closeFor: 2 * 60_000,
  near: 10_000,
  nearFor: 10 * 60_000,
  far: 30_000,
  /** Nothing has changed and nobody has touched the editor for this long. */
  stopAfter: 30 * 60_000,
  /** The longest wait between tries when the garden doesn't answer. */
  slowest: 60_000,
  /** Coming back twice within this asks once. */
  soonest: 1000,
  /** A look without an answer for this long no longer holds up the next. */
  stuck: 30_000,
  /** After a refusal the chat app may prompt again, so not at every return. */
  afterRefusal: 15_000,
};

export interface WatchPorts {
  look(): Promise<Look>;
  visible(): boolean;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
}

export class Watcher {
  private activeAt = 0;
  private lookedAt = 0;
  private looking = false;
  private turn = 0;
  private failures = 0;
  private refused = false;
  private over = false;
  private timer: unknown = null;

  constructor(private readonly ports: WatchPorts) {}

  /** The note was just loaded. */
  start(): void {
    this.activeAt = this.lookedAt = this.ports.now();
    this.schedule();
  }

  /** The person is writing here. */
  touched(): void {
    this.activeAt = this.ports.now();
    if (this.timer === null && !this.looking) this.schedule();
  }

  /** The person came back to the editor, or it came back into view. */
  wake(): void {
    const now = this.ports.now();
    const since = now - this.lookedAt;
    if (this.over || (this.looking && since < WATCH.stuck) || (this.refused && since < WATCH.afterRefusal)) return;
    this.activeAt = now;
    this.failures = 0;
    this.refused = false;
    if (since < WATCH.soonest) this.schedule();
    else void this.look();
  }

  /** Nobody can see the editor. `wake` starts it again. */
  sleep(): void {
    if (this.timer !== null) this.ports.clearTimer(this.timer);
    this.timer = null;
  }

  stop(): void {
    this.over = true;
    this.sleep();
  }

  private async look(): Promise<void> {
    this.sleep();
    if (this.over || !this.ports.visible()) return;
    const turn = (this.turn += 1);
    this.looking = true;
    this.lookedAt = this.ports.now();
    const found = await this.ports.look().catch((): Look => "failed");
    if (turn !== this.turn) return; // Given up on; a later look has taken over.
    this.looking = false;
    if (found === "changed") this.activeAt = this.ports.now();
    this.failures = found === "failed" ? this.failures + 1 : 0;
    this.refused = found === "refused";
    if (found === "gone") this.stop();
    else this.schedule();
  }

  private schedule(): void {
    this.sleep();
    if (this.over || this.refused || !this.ports.visible()) return;
    const idle = this.ports.now() - this.activeAt;
    if (idle >= WATCH.stopAfter) return;
    const pace = idle < WATCH.closeFor ? WATCH.close : idle < WATCH.nearFor ? WATCH.near : WATCH.far;
    const wait = Math.min(Math.max(pace, WATCH.slowest), pace * 2 ** this.failures);
    this.timer = this.ports.setTimer(() => {
      this.timer = null;
      void this.look();
    }, wait);
  }
}
