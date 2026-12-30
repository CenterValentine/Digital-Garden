"use client";

import NotesLogo from "../logo/NotesLogo";
import ProfileMenu from "./ProfileMenu";
import NotificationBell from "../notifications/NotificationBell";
import { FeedbackDialog } from "../feedback/FeedbackDialog";
import { getSurfaceStyles } from "@/lib/design/system";
import { GardenBarButton } from "@/extensions/garden/components/GardenBarButton";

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

  return (
    <nav
      className="fixed top-0 left-0 right-0 z-[100] border-b border-white/10 h-[56px] shadow-sm"
      style={{
        background: glass0.background,
        backdropFilter: glass0.backdropFilter,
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
