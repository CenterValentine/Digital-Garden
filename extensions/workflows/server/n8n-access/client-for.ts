/**
 * Which n8n key acts for a garden user: the ONE place callers ask (plan §0).
 *
 * - Owner → `undefined`: the instance owner key (`N8N_API_KEY`), their own n8n.
 * - Member/admin → their managed account's key (created on first use), so the
 *   flows and credentials they make live in their own n8n space and n8n itself
 *   refuses cross-member access, on top of the garden's own ownership checks.
 * - Guest → refused.
 *
 * `fallbackToInstance` is for clean-up only (deactivate/delete a flow whose
 * member was demoted and lost their key): the owner key can still reach it.
 * Later, connecting a user's own n8n plugs in here too.
 */
import { prisma } from "@/lib/database/client";

import type { N8nAuth } from "../engines/n8n/client";
import {
  activeN8nApiKey,
  ensureN8nAccount,
  N8nAccountError,
  roleMayUseN8n,
  roleSignsInManually,
} from "./account";

export async function n8nAuthFor(
  userId: string,
  options: { fallbackToInstance?: boolean } = {}
): Promise<N8nAuth | undefined> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user) throw new N8nAccountError("No such user", "not_member");
  if (roleSignsInManually(user.role)) return undefined;

  if (options.fallbackToInstance) {
    const key = await activeN8nApiKey(userId).catch(() => null);
    if (key && roleMayUseN8n(user.role)) return { apiKey: key };
    return undefined;
  }

  const { secrets } = await ensureN8nAccount(userId);
  return { apiKey: secrets.apiKey };
}
