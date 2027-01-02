/**
 * When to save, what to send, and what to say about it. No DOM and no host protocol:
 * the gate drives this file with a fake clock and a fake garden.
 *
 *   - "Saved" is said only after the garden answered that it is.
 *   - One save at a time. Typing during a save is collected into the next one.
 *   - A save names the version it was made to. If the note moved on, the two sets of
 *     changes are merged here; a real collision stops and asks.
 *   - A save whose answer was lost is simply sent again: if it had landed, the merge
 *     finds nothing left to change.
 *   - A refusal by the chat app stops automatic saving. Trying again would ask the
 *     person the same question over and over.
 */

import type { JSONContent } from "@tiptap/core";
import { applySplice, mergeBlocks, resolveMerge, spliceBetween, type ConflictChoice } from "@/lib/domain/note-editor/merge";
import type { Look } from "./watch";

export type SaveState = "saved" | "editing" | "saving" | "waiting" | "offline" | "unsaved" | "paused" | "failed" | "conflict" | "gone";

export interface SaveArgs {
  base?: string;
  start?: number;
  remove?: number;
  insert?: string;
  title?: string;
  baseTitle?: string;
}

export interface NotePage {
  /** Where this page's note links lead (note-links.ts). */
  links?: Record<string, string>;
  revision: string;
  blocks: JSONContent[];
  next: number | null;
}

export interface SaveReply {
  status: string;
  revision?: string;
  corrected?: JSONContent[];
  unknownRefs?: string[];
  now?: NotePage;
  title?: string;
  titleStatus?: string;
}

/** The note as the garden has it. */
export interface NoteNow {
  title: string;
  revision: string;
  /** Null when it is still the version that was asked about. */
  blocks: JSONContent[] | null;
}

/** The chat app said no, as opposed to the network or the garden failing. */
export class SaveDeclined extends Error {}

export interface EnginePorts {
  save(args: SaveArgs): Promise<SaveReply>;
  /** The whole note now, or null when it is gone. `known`: leave the text out if this is still the version. */
  load(known?: string): Promise<NoteNow | null>;
  read(): { title: string; blocks: JSONContent[] };
  /** Show blocks that came from the garden. Must keep the person's cursor. */
  show(blocks: JSONContent[]): void;
  showTitle(title: string): void;
  /** Items the garden can no longer supply: show their names as plain words. */
  dropSealed(refs: string[]): void;
  onState(state: SaveState): void;
  online(): boolean;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
}

export const TIMING = {
  /** After the last keystroke. */
  debounce: 1200,
  /** While typing without a pause. */
  longest: 6000,
  /** A save this slow is probably waiting for the person to allow it. */
  waiting: 4000,
  /** Give up on an answer. Long, because an approval prompt may be open. */
  lost: 90_000,
  retries: [2000, 6000, 15_000, 40_000],
};

export class SaveEngine {
  state: SaveState = "saved";
  conflict: { theirs: JSONContent[]; revision: string; unsure: boolean } | null = null;
  /** Why it is paused or failed, in words for the person. */
  detail = "";
  titleConflict: string | null = null;

  private base: JSONContent[] = [];
  private revision = "";
  private baseTitle = "";
  private running: Promise<void> | null = null;
  private debounceTimer: unknown = null;
  private longestTimer: unknown = null;
  private retryTimer: unknown = null;
  private attempts = 0;
  private merges = 0;
  /** Versions sent without an answer. One of them may be what the garden has now. */
  private unanswered: JSONContent[][] = [];
  private paused = false;

  constructor(private readonly ports: EnginePorts) {}

  /** The version the garden has. Call before the first edit. */
  start(note: { title: string; blocks: JSONContent[]; revision: string }): void {
    this.base = note.blocks;
    this.revision = note.revision;
    this.baseTitle = note.title;
    this.settle();
  }

  get savedTitle(): string {
    return this.baseTitle;
  }

  /** What the garden doesn't have yet. The draft kept by the host is made from this. */
  pending(): { base: string; start: number; removed: JSONContent[]; insert: JSONContent[]; title?: string } | null {
    const { title, blocks } = this.ports.read();
    const splice = spliceBetween(this.base, blocks);
    const newTitle = this.titleToSave(title);
    if (!splice && newTitle === undefined) return null;
    return {
      base: this.revision,
      start: splice?.start ?? 0,
      removed: splice ? this.base.slice(splice.start, splice.start + splice.remove) : [],
      insert: splice?.insert ?? [],
      ...(newTitle === undefined ? {} : { title: newTitle }),
    };
  }

  /** Something was typed. */
  changed(): void {
    if (this.state === "gone" || this.state === "conflict") return;
    if (!this.pending()) {
      if (!this.running) this.settle();
      return;
    }
    if (this.paused) return this.set("paused");
    if (!this.running) this.set(this.ports.online() ? "editing" : "offline");
    this.clear("debounceTimer");
    this.debounceTimer = this.ports.setTimer(() => void this.flush(), TIMING.debounce);
    this.longestTimer ??= this.ports.setTimer(() => void this.flush(), TIMING.longest);
  }

  /**
   * Save now if there is anything to save. `asked` is a person pressing Save, which
   * also ends a pause. Resolves when the attempt is over, whatever came of it.
   */
  async flush(asked = false): Promise<void> {
    if (asked) {
      this.paused = false;
      this.attempts = 0;
    }
    this.clear("debounceTimer");
    this.clear("longestTimer");
    if (this.running) {
      await this.running;
      // What was typed meanwhile. A failure keeps its own schedule.
      if (this.state !== "saved" && this.state !== "editing" && !asked) return;
    }
    if (this.running || this.paused || this.state === "conflict" || this.state === "gone" || !this.pending()) return;
    this.clear("retryTimer");
    if (!this.ports.online()) return this.set("offline");
    this.running = this.send().finally(() => {
      this.running = null;
    });
    await this.running;
    if (this.state === "saved" && this.pending()) this.changed();
  }

  /** The connection is back. */
  reconnected(): void {
    if (this.state !== "offline" && this.state !== "unsaved" && this.state !== "failed") return;
    this.attempts = 0;
    void this.flush();
  }

  /** Has someone else changed the note? `watch.ts` decides when to ask. */
  async refresh(): Promise<Look> {
    if (this.state === "gone") return "gone";
    if (this.running || this.paused || this.state === "conflict" || !this.ports.online()) return "busy";
    const asOf = this.revision;
    const titleAsOf = this.baseTitle;
    let now: NoteNow | null;
    try {
      now = await this.ports.load(asOf);
    } catch (error) {
      return error instanceof SaveDeclined ? "refused" : "failed";
    }
    // A save that began or finished meanwhile knows more than this answer does.
    if (this.running || this.revision !== asOf || this.baseTitle !== titleAsOf) return "busy";
    if (!now) {
      this.set("gone");
      return "gone";
    }
    const moved = now.blocks !== null && now.revision !== asOf;
    if (!moved && now.title === titleAsOf) return "same";
    this.adoptTitle(now.title);
    if (moved) this.combine(now.blocks, now.revision);
    if (this.conflict) return "changed";
    if (this.pending()) this.changed();
    else this.settle();
    return "changed";
  }

  resolve(choice: ConflictChoice): void {
    const conflict = this.conflict;
    if (!conflict) return;
    // Merged afresh: the person may have kept typing while the question was open.
    const merge = mergeBlocks(this.base, this.ports.read().blocks, conflict.theirs, conflict.unsure);
    this.conflict = null;
    this.base = conflict.theirs;
    this.revision = conflict.revision;
    this.ports.show(resolveMerge(merge, choice));
    this.set("editing");
    void this.flush(true).then(() => (this.pending() ? undefined : this.settle()));
  }

  resolveTitle(choice: "mine" | "theirs"): void {
    const theirs = this.titleConflict;
    if (theirs === null) return;
    this.titleConflict = null;
    this.baseTitle = theirs;
    if (choice === "theirs") this.ports.showTitle(theirs);
    if (this.pending()) void this.flush(true);
    else this.settle();
  }

  stop(): void {
    for (const name of ["debounceTimer", "longestTimer", "retryTimer"] as const) this.clear(name);
  }

  private titleToSave(title: string): string | undefined {
    const clean = title.trim();
    return clean && clean !== this.baseTitle && this.titleConflict === null ? clean : undefined;
  }

  private async send(): Promise<void> {
    const { title, blocks } = this.ports.read();
    const splice = spliceBetween(this.base, blocks);
    const newTitle = this.titleToSave(title);
    this.set("saving");
    const waiting = this.ports.setTimer(() => this.set("waiting"), TIMING.waiting);
    let reply: SaveReply;
    try {
      reply = await this.withDeadline(
        this.ports.save({
          ...(splice ? { base: this.revision, start: splice.start, remove: splice.remove, insert: JSON.stringify(splice.insert) } : {}),
          ...(newTitle === undefined ? {} : { title: newTitle, baseTitle: this.baseTitle }),
        }),
      );
    } catch (error) {
      if (error instanceof SaveDeclined) {
        this.paused = true;
        this.detail = error.message;
        return this.set("paused");
      }
      if (splice) this.unanswered = [...this.unanswered.slice(-4), blocks];
      return this.retryLater();
    } finally {
      this.ports.clearTimer(waiting);
    }

    if (reply.titleStatus === "saved" && newTitle !== undefined) this.baseTitle = newTitle;
    else if (reply.titleStatus === "conflict" && reply.title !== undefined) this.titleConflict = reply.title;
    else if (reply.titleStatus && reply.title !== undefined) {
      this.baseTitle = reply.title;
      this.ports.showTitle(reply.title);
    }

    switch (reply.status) {
      case "saved":
      case "unchanged": {
        this.attempts = 0;
        this.merges = 0;
        this.unanswered = [];
        if (splice) {
          const sent = reply.corrected ?? splice.insert;
          const before = this.base;
          this.base = applySplice(before, { ...splice, insert: sent });
          if (reply.revision) this.revision = reply.revision;
          // The garden stored a copied block under a new reference: show that one,
          // under whatever was typed since.
          if (reply.corrected) {
            const typed = spliceBetween(blocks, this.ports.read().blocks);
            if (!typed) this.ports.show(this.base);
          }
        }
        return this.pending() ? this.set("editing") : this.settle();
      }
      case "stale":
        return this.catchUp(reply.now);
      case "unknown-ref":
        this.ports.dropSealed(reply.unknownRefs ?? []);
        return this.retryLater();
      case "gone":
        return this.set("gone");
      case "cannot-empty":
      case "invalid":
        // Sending it again can't help; the next edit may.
        this.detail =
          reply.status === "invalid"
            ? "Thinketh couldn't accept this change. Undo it, or copy your text and open the note in Thinketh."
            : "This note has been opened in Thinketh, where a note can't be saved empty. Leave a word in it, or delete the note there.";
        return this.set("failed");
      default:
        return this.retryLater();
    }
  }

  /** The note moved on. Combine, then save the combination at once. */
  private async catchUp(now: NotePage | undefined): Promise<void> {
    this.merges += 1;
    if (this.merges > 5) {
      this.merges = 0;
      return this.retryLater();
    }
    let theirs: { blocks: JSONContent[]; revision: string } | null = now ?? null;
    if (!theirs) {
      let loaded: NoteNow | null;
      try {
        loaded = await this.ports.load();
      } catch {
        return this.retryLater();
      }
      if (!loaded) return this.set("gone");
      theirs = { blocks: loaded.blocks ?? [], revision: loaded.revision };
    }
    if (theirs.revision === this.revision) return this.retryLater();
    if (!this.combine(theirs.blocks, theirs.revision)) return;
    if (this.pending()) return this.send();
    this.merges = 0;
    this.settle();
  }

  /** False when it needs the person to choose. */
  private combine(theirs: JSONContent[], revision: string): boolean {
    const landed = this.landed(theirs);
    // The last lost save may have landed and been edited by someone since. Then my new paragraph
    // and theirs are one paragraph: ask, rather than write it twice.
    const unsure = this.unanswered.length > 0 && landed !== this.unanswered[this.unanswered.length - 1];
    this.base = landed ?? this.base;
    this.unanswered = [];
    const mine = this.ports.read().blocks;
    const merge = mergeBlocks(this.base, mine, theirs, unsure);
    if (merge.conflicts > 0) {
      this.conflict = { theirs, revision, unsure };
      this.set("conflict");
      return false;
    }
    this.base = theirs;
    this.revision = revision;
    const merged = resolveMerge(merge, "both");
    this.ports.show(merged.length > 0 ? merged : theirs);
    return true;
  }

  /**
   * The unanswered save that did land, if one did: combining it with what the garden has
   * adds nothing. Without this, my own earlier words would look like someone else's.
   */
  private landed(theirs: JSONContent[]): JSONContent[] | undefined {
    return [...this.unanswered].reverse().find((sent) => {
      const merge = mergeBlocks(this.base, sent, theirs);
      return merge.conflicts === 0 && !spliceBetween(theirs, resolveMerge(merge, "both"));
    });
  }

  private adoptTitle(theirs: string): void {
    if (theirs === this.baseTitle) return;
    if (this.titleToSave(this.ports.read().title) !== undefined) {
      this.titleConflict = theirs;
    } else {
      this.baseTitle = theirs;
      this.ports.showTitle(theirs);
    }
  }

  private retryLater(): void {
    if (!this.ports.online()) return this.set("offline");
    const wait = TIMING.retries[this.attempts];
    this.attempts += 1;
    if (wait === undefined) {
      this.detail = "Thinketh couldn't be reached. Your text is still here.";
      return this.set("failed");
    }
    this.set("unsaved");
    this.clear("retryTimer");
    this.retryTimer = this.ports.setTimer(() => {
      this.retryTimer = null;
      void this.flush();
    }, wait);
  }

  private withDeadline(work: Promise<SaveReply>): Promise<SaveReply> {
    return new Promise((resolve, reject) => {
      const timer = this.ports.setTimer(() => reject(new Error("no answer")), TIMING.lost);
      work.then(resolve, reject).finally(() => this.ports.clearTimer(timer));
    });
  }

  private settle(): void {
    this.detail = "";
    this.set("saved");
  }

  private clear(name: "debounceTimer" | "longestTimer" | "retryTimer"): void {
    if (this[name] !== null) this.ports.clearTimer(this[name]);
    this[name] = null;
  }

  private set(state: SaveState): void {
    this.state = state;
    this.ports.onState(state);
  }
}
