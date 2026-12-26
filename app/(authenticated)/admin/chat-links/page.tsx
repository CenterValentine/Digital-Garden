/**
 * Admin — Chat links
 *
 * The one switch for the chip that leads back to the chat that wrote a note
 * (CHAT-PROVENANCE-PLAN D28). Off at launch. It hides only what the owner sees:
 * the garden keeps recording which chat wrote each note either way.
 */

import { getSurfaceStyles } from "@/lib/design/system";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { PLATFORM_SETTINGS } from "@/lib/domain/platform-settings/registry";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { PlatformSettingSwitch } from "@/components/admin/PlatformSettingSwitch";

export const dynamic = "force-dynamic";

export default async function AdminChatLinksPage() {
  await requireRole("owner");
  const show = await getPlatformSetting("chatProvenance.show");
  const glass0 = getSurfaceStyles("glass-0");
  const card = { background: glass0.background, backdropFilter: glass0.backdropFilter };
  const spec = PLATFORM_SETTINGS["chatProvenance.show"];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Chat links</h1>
        <p className="text-muted-foreground mt-2">
          Where an AI-written note came from, and the way back to the chat that wrote it.
        </p>
      </div>

      <div className="border border-black/10 dark:border-white/10 rounded-lg p-6" style={card}>
        <PlatformSettingSwitch settingKey="chatProvenance.show" label={spec.label} description={spec.description} initialValue={show} />
      </div>
    </div>
  );
}
