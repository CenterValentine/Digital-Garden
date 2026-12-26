import type { PublishItemSummary } from "../state/publish-store";

export function isLive(item: PublishItemSummary): boolean {
  return item.state === "published";
}

/** Its section is on another site: published or not, no address reaches it. */
export function isMisplaced(item: PublishItemSummary): boolean {
  return item.publicUrl === null;
}

export function canPublish(item: PublishItemSummary): boolean {
  return (
    // A failed check doesn't hide Publish: publishing checks again, which is
    // how a fixed article gets out of "blocked".
    item.state !== "archived" && !isMisplaced(item)
  );
}

export function canSchedule(item: PublishItemSummary): boolean {
  return item.state !== "archived" && item.state !== "published";
}

export function hasPendingChanges(item: PublishItemSummary): boolean {
  return item.hasPendingChanges;
}
