/**
 * Conversation mirror gate (lib/domain/ai/conversation-mirror.ts). Run:
 *
 *   pnpm conversation:mirror:check      (CONVERSATION_MIRROR_ROOT=<copy> to mutation-test)
 *
 * One chat can be on screen several times in a tab: the sidebar, the full page,
 * chat blocks in notes. What breaks when this is wrong is quiet and permanent:
 * the same answer saved twice in the user's chat.
 *
 *   1. A TURN HAS ONE OWNER. A second surface can neither take it over nor end it.
 *   2. THE OTHERS SEE IT, and never the sender's own echo; only that chat's views do.
 *   3. SETTLING ALWAYS RELEASES, so a finished or unmounted owner can't freeze the rest.
 *   4. THE SURFACES USE IT: persisting, loading and resuming all ask first.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type * as Mirror from "@/lib/domain/ai/conversation-mirror";

const ROOT = process.env.CONVERSATION_MIRROR_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}

async function main() {
  const loaded = await import(pathToFileURL(join(ROOT, "lib/domain/ai/conversation-mirror.ts")).href);
  const m = (loaded.default?.publishLiveTurn ? loaded.default : loaded) as typeof Mirror;
  const turn = (ownerId: string, text = "hi"): Mirror.LiveTurn => ({
    ownerId,
    messages: [{ id: "m1", text }],
    stamps: {},
    stop: () => {},
  });
  const listen = (conversationId: string, surfaceId: string) => {
    const events: Mirror.MirrorEvent[] = [];
    const off = m.subscribeToMirror(conversationId, surfaceId, (e) => events.push(e));
    return { events, off };
  };

  // ── 1. One owner ──────────────────────────────────────────────────────────
  const a = m.createChatSurfaceId();
  const b = m.createChatSurfaceId();
  const c = m.createChatSurfaceId();
  check(new Set([a, b, c]).size === 3, "every mounted surface gets its own id");
  const inA = listen("chat-1", a);
  const inB = listen("chat-1", b);
  const other = listen("chat-2", c);
  check(!m.hasLiveTurn("chat-1"), "a chat nobody is streaming has no live turn");
  check(m.publishLiveTurn("chat-1", turn(a)), "the sender can publish its turn");
  check(m.hasLiveTurn("chat-1") && m.ownLiveTurn("chat-1", a) && !m.ownLiveTurn("chat-1", b), "the sender owns the turn, nobody else does");
  check(m.liveTurnElsewhere("chat-1", b)?.ownerId === a, "another surface sees the turn is running elsewhere");
  check(m.liveTurnElsewhere("chat-1", a) === null, "the owner is not blocked by its own turn");
  check(!m.publishLiveTurn("chat-1", turn(b, "rival")), "a second surface cannot take over a running turn");
  check(m.ownLiveTurn("chat-1", a) !== null, "a refused publish leaves the owner in place");

  // ── 2. Who hears it ───────────────────────────────────────────────────────
  const live = inB.events[0];
  check(inB.events.length === 1 && live?.type === "live" && live.turn.ownerId === a, "the other surface hears the turn, once, and not the refused one");
  check(inA.events.length === 0, "the sender never hears its own turn");
  check(other.events.length === 0, "a different chat hears nothing");

  // ── 3. Settling ───────────────────────────────────────────────────────────
  m.settleConversation("chat-1", b);
  check(m.ownLiveTurn("chat-1", a) && inA.events.length === 0, "a surface that isn't the owner cannot end the turn");
  m.settleConversation("chat-1", a);
  check(!m.hasLiveTurn("chat-1"), "the owner settling releases the chat");
  check(inB.events.at(-1)?.type === "settled" && inA.events.length === 0, "the others are told to reload, the sender is not");
  check(m.publishLiveTurn("chat-1", turn(b)), "after settling, another surface can send the next turn");
  m.settleConversation("chat-1", b);
  const count = inB.events.length;
  m.settleConversation("chat-1", a);
  check(inB.events.length === count + 1, "a change outside a turn (a saved title, a mark) still tells the others");
  check(m.viewCount("chat-1") === 2 && m.viewCount("nobody") === 0, "the views of a chat are counted");
  inB.off();
  check(m.viewCount("chat-1") === 1, "a view that closed is not counted");
  m.settleConversation("chat-1", a);
  check(inB.events.length === count + 1, "an unmounted surface hears nothing more");
  const first = listen("chat-3", a);
  const second = listen("chat-3", a); // an effect re-run subscribes before the old cleanup lands
  first.off();
  m.settleConversation("chat-3", b);
  check(second.events.length === 1, "a stale cleanup does not remove the newer subscription");

  // ── 4. The surfaces use it ────────────────────────────────────────────────
  const binding = read("lib/domain/ai/use-conversation-binding.ts");
  const engine = read("lib/domain/ai/use-conversation-engine.ts");
  const persist = binding.split("const persistTurns = useCallback(")[1]?.split("\n  }, [")[0] ?? "";
  const guard = persist.search(/liveTurnElsewhere\(/);
  const save = persist.search(/fetch\(/);
  check(guard >= 0 && save > guard, "the binding asks whether the turn is someone else's BEFORE saving messages");
  check(/publishLiveTurn\(/.test(binding) && /settleConversation\(/.test(binding) && /subscribeToMirror\(/.test(binding), "the binding publishes, settles and listens");
  const resume = engine.search(/hasLiveTurn\(conversationId\)/);
  check(resume >= 0 && resume < engine.search(/void resumeStream\(\);/), "the engine does not re-attach to a stream another surface is reading");
  const block = read("lib/domain/editor/extensions/blocks/prompt-input-client.tsx");
  const parked = block.split("function park(")[1]?.split("\nfunction ")[0] ?? "";
  const retaken = block.split("function takeParked(")[1]?.split("\nfunction ")[0] ?? "";
  check(/viewCount\(chat\.conversationId\) <= 1\) \{\s*useChatUnreadStore\.getState\(\)\.markUnread\(/.test(parked), "a note closed mid-reply marks its chat unread, unless another view shows it");
  check(/markRead\(chat\.conversationId\)/.test(retaken), "coming back to the note clears the mark");
  const leaving = binding.split("// Leaving (unmount")[1]?.split("// Viewer side")[0] ?? "";
  check(/!closedRef\.current \|\| !isActiveRef\.current \|\| viewCount\(conversationId\) <= 1\)/.test(leaving) && /publishLiveTurn\(/.test(leaving), "a view closed mid-reply keeps its turn, and keeps passing it on, while another view shows the chat");
  check(/\|\| closedRef\.current\) settleConversation\(/.test(persist), "a closed view releases its turn once it has saved");
  check(!/new EventSource\(/.test(binding), "a chat surface does not open an event stream of its own");

  if (failures > 0) {
    console.error(`\n✗ conversation mirror: ${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("✓ conversation mirror: one owner per turn, every view kept in step");
}

void main();
