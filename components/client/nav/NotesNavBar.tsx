"use client";

import NotesLogo from "../logo/NotesLogo";
import ProfileMenu from "./ProfileMenu";
import NotificationBell from "../notifications/NotificationBell";
import { FeedbackDialog } from "../feedback/FeedbackDialog";
import { getSurfaceStyles } from "@/lib/design/system";
import { GardenBarButton } from "@/extensions/garden/components/GardenBarButton";
import { useGardenStore } from "@/extensions/garden/state/garden-store";
import { gardenOpening } from "@/extensions/garden/motion";

/**
 * NotesNavBar - Minimal navbar for the notes application
 *
 * Features:
 * - Compact 56px height
 * - Logo in top-left corner
 * - Profile menu in top-right corner
 * - No navigation links (focused on note-taking)
 * - Matches glass-0 surface style for consistency with panels
 */
export default function NotesNavBar() {
  const glass0 = getSurfaceStyles("glass-0");
  // While the garden is down, the bar's line has left to become its lower edge.
  const gardenOpen = useGardenStore((s) => s.open);
  const { riseMs } = gardenOpening(useGardenStore((s) => s.openingId));

  return (
    <nav
      className={`fixed top-0 left-0 right-0 z-[100] border-b h-[56px] ${
        gardenOpen ? "border-transparent shadow-none" : "border-white/10 shadow-sm"
      }`}
      style={{
        background: glass0.background,
        backdropFilter: glass0.backdropFilter,
        // The bar's line cross-fades with the garden's: out as that one lights,
        // back in over the last moments of its rise.
        transition: gardenOpen
          ? "border-color 350ms ease, box-shadow 350ms ease"
          : `border-color 320ms ease ${riseMs - 320}ms, box-shadow 320ms ease ${riseMs - 320}ms`,
      }}
    >
      <div className="w-full h-full px-4 flex items-center justify-between">
        {/* Left: Logo */}
        <NotesLogo />

        {/* Garden lab: renders only for users the server let in. */}
        <GardenBarButton />

        {/* Right: Notifications + Profile Menu */}
        <div className="flex items-center gap-2">
          <NotificationBell />
          <ProfileMenu />
        </div>
      </div>
      {/* Portals to <body>; mounted here so it exists wherever ProfileMenu
          does (IDE, settings, admin) and the editor's slash command can open it. */}
      <FeedbackDialog />
    </nav>
  );
}
