/**
 * Server-side write for notification email preferences (the unsubscribe
 * link uses it). The kinds, defaults and readers are client-safe in
 * ./email-kinds.ts.
 */

import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { isEmailableKind, readEmailKinds } from "./email-kinds";

export { EMAIL_KIND_DEFAULTS, isEmailableKind, wantsEmailFor, type EmailableKind } from "./email-kinds";

/** Turn one kind's email on/off for a user. Read-modify-write; everything else in settings is preserved. */
export async function setEmailKindPreference(userId: string, kind: string, enabled: boolean): Promise<boolean> {
  if (!isEmailableKind(kind)) return false;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { settings: true } });
  if (!user) return false;
  const settings = (typeof user.settings === "object" && user.settings !== null
    ? { ...(user.settings as Record<string, unknown>) }
    : {}) as Record<string, unknown>;
  const notifications = (typeof settings.notifications === "object" && settings.notifications !== null
    ? { ...(settings.notifications as Record<string, unknown>) }
    : {}) as Record<string, unknown>;
  notifications.emailKinds = { ...readEmailKinds(settings), [kind]: enabled };
  settings.notifications = notifications;
  await prisma.user.update({
    where: { id: userId },
    data: { settings: settings as unknown as Prisma.InputJsonValue },
  });
  return true;
}
