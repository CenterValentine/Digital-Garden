"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  Shield,
  LogOut,
  MessageSquare,
  Bug,
  Settings,
  Sun,
  Moon,
  Monitor,
  SunMoon,
} from "lucide-react";
import type { SessionData } from "@/lib/infrastructure/auth/types";
import { getSurfaceStyles } from "@/lib/design/system";
import { publishSignedOut } from "@/lib/infrastructure/auth/client-session-events";
import { forgetAccountBrowserState } from "@/state/account-browser-state";
import { clientLogger } from "@/lib/core/logger/client";
import { useThemePreference, type ThemePreference } from "@/lib/features/theme";
import { useSettingsStore } from "@/state/settings-store";
import { openFeedbackDialog } from "@/state/feedback-dialog-store";

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Monitor },
];

export default function ProfileMenu() {
  const router = useRouter();
  const [session, setSession] = useState<SessionData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const themePreference = useThemePreference();
  const setUISettings = useSettingsStore((s) => s.setUISettings);

  const glass1 = getSurfaceStyles("glass-1");

  // Fetch session on mount
  useEffect(() => {
    fetch("/api/auth/session")
      .then((res) => res.json())
      .then((data: { success: boolean; data: SessionData | null }) => {
        if (data.success && data.data) {
          setSession(data.data);
        }
        setIsLoading(false);
      })
      .catch(() => {
        setIsLoading(false);
      });
  }, []);

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const handleSignOut = async () => {
    try {
      // Call sign-out API
      const response = await fetch("/api/auth/sign-out", { method: "POST" });

      if (!response.ok) {
        throw new Error("Sign out failed");
      }

      // Clear local session state
      setSession(null);
      forgetAccountBrowserState();
      publishSignedOut("manual");

      // Close the menu
      setIsOpen(false);

      // Use full page navigation to ensure clean session clear
      // This prevents any stale client state from persisting
      window.location.href = "/";
    } catch (error) {
      clientLogger.error({
        layer: "ui",
        event: "sign_out:caught",
        summary: "sign-out handler failed",
        error,
      });
      // Even on error, try to navigate home
      window.location.href = "/";
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
        Loading...
      </div>
    );
  }

  if (!session) {
    return null; // Don't show menu if not authenticated
  }

  const userInitial = session.user.username.charAt(0).toUpperCase();

  return (
    <div className="relative" ref={menuRef}>
      {/* Profile Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-white/5 transition-colors"
        aria-expanded={isOpen}
        aria-haspopup="true"
      >
        {/* Avatar Circle */}
        {/* A solid gold disc with the on-gold letter: gold text on a 20% gold tint of itself was 1.95:1. */}
        <div className="h-8 w-8 rounded-full bg-gold-primary border border-gold-primary flex items-center justify-center">
          <span className="text-on-gold font-semibold text-sm">
            {userInitial}
          </span>
        </div>

        {/* Username - with truncation for long names */}
        <span className="text-foreground font-medium text-sm max-w-[120px] truncate">
          {session.user.username}
        </span>

        {/* Chevron */}
        <ChevronDown
          className={`h-4 w-4 text-muted-foreground transition-transform ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div
          className="absolute right-0 top-full mt-2 w-56 rounded-lg border border-white/10 shadow-lg overflow-hidden animate-in slide-in-from-top-2 duration-150 z-[200] bg-card/95"
          style={{
            backdropFilter: glass1.backdropFilter,
          }}
        >
          {/* User Info Header */}
          <div className="px-4 py-3 border-b border-white/10">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-gold-primary border border-gold-primary flex items-center justify-center">
                <span className="text-on-gold font-semibold text-base">
                  {userInitial}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-foreground font-medium text-sm truncate">
                  {session.user.username}
                </p>
              </div>
            </div>
          </div>

          {/* Menu Items */}
          <div className="py-1">
            {/* Role Display */}
            <div className="px-4 py-2 flex items-center gap-3 text-muted-foreground">
              <Shield className="h-4 w-4 text-gold-primary" />
              <span className="text-sm">
                Role: <span className="text-foreground font-medium">{session.user.role}</span>
              </span>
            </div>

            {/* Theme Mode */}
            <div className="px-4 py-2 flex items-center gap-3 text-sm text-foreground">
              <SunMoon className="h-4 w-4 text-gold-primary" />
              <span className="flex-1">Theme</span>
              <div
                className="flex items-center gap-0.5 rounded-md border border-white/10 bg-white/5 p-0.5"
                role="radiogroup"
                aria-label="Theme mode"
              >
                {THEME_OPTIONS.map(({ value, label, Icon }) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={themePreference === value}
                    title={`${label} mode`}
                    onClick={() => void setUISettings({ theme: value })}
                    className={`p-1.5 rounded transition-colors cursor-pointer ${
                      themePreference === value
                        ? "bg-gold-primary/20 text-gold-primary"
                        : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                ))}
              </div>
            </div>

            {/* Divider */}
            <div className="h-px bg-white/10 my-1" />

            {/* Settings */}
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                router.push("/settings");
              }}
              className="w-full px-4 py-2 flex items-center gap-3 text-sm text-foreground hover:bg-white/5 transition-colors text-left"
            >
              <Settings className="h-4 w-4 text-gold-primary" />
              <span>Settings</span>
            </button>

            {/* Admin Panel (Owner Only) */}
            {session.user.role === "owner" && (
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  router.push("/admin");
                }}
                className="w-full px-4 py-2 flex items-center gap-3 text-sm text-foreground hover:bg-white/5 transition-colors text-left"
              >
                <Shield className="h-4 w-4 text-purple-400" />
                <span>Admin Panel</span>
              </button>
            )}

            {/* Divider */}
            <div className="h-px bg-white/10 my-1" />

            {/* Send Feedback / Report an Issue — the in-app form (FeedbackDialog),
                opened on the matching template. */}
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                openFeedbackDialog("feature");
              }}
              className="w-full px-4 py-2 flex items-center gap-3 text-sm text-foreground hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <MessageSquare className="h-4 w-4 text-gold-primary" />
              <span>Send Feedback</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                openFeedbackDialog("bug");
              }}
              className="w-full px-4 py-2 flex items-center gap-3 text-sm text-foreground hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <Bug className="h-4 w-4 text-gold-primary" />
              <span>Report an Issue</span>
            </button>

            {/* Divider */}
            <div className="h-px bg-white/10 my-1" />

            {/* Sign Out */}
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full px-4 py-2 flex items-center gap-3 text-sm text-foreground hover:bg-white/5 transition-colors text-left cursor-pointer"
            >
              <LogOut className="h-4 w-4 text-gold-primary" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
