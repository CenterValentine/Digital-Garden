import type { Metadata, Viewport } from "next";
import React from "react";
import { headers } from "next/headers";
import localFont from "next/font/local";
import "./globals.css";
// After globals.css on purpose: unlayered and later, so a role utility beats a
// component's own rule at equal specificity. See scripts/generate-palettes.ts.
import "./roles.generated.css";

import Head from "./layout/head";
import NavBar from "@/components/client/nav/NavBar";
import { Toaster } from "@/components/client/ui/sonner";
import { SettingsInitializer } from "@/components/settings/SettingsInitializer";
import { ThemeProvider, THEME_SCRIPT } from "@/lib/features/theme";
import { DevWorktreeBanner, withDevWorktreeTitle } from "@/lib/features/dev-banner";

const geistSans = localFont({
  src: "../public/fonts/liberation-sans-regular.ttf",
  variable: "--font-geist-sans",
  display: "swap",
});

const geistMono = localFont({
  src: "../public/fonts/cascadia-code-regular.woff2",
  variable: "--font-geist-mono",
  display: "swap",
});

// Google fonts are SELF-HOSTED (public/fonts/google/, variable latin subsets
// from Fontsource, SIL OFL 1.1). `next/font/google` fetched them at build time,
// and since 2026-12-06 Google sometimes answers with `/l/font?kit=…&skey=…`
// URLs that Next 16.0.10's Turbopack can't parse, failing builds at random.
// Local files take Google out of the build. See public/fonts/google/README.md.

// Per-provider chat fonts approximating each brand's typography. Exposed
// as CSS variables consumed by the AI provider themes
// (`lib/design/system/ai-providers.ts`): Claude → a refined serif,
// ChatGPT → a neutral grotesque (Inter ≈ Söhne), Gemini → Google's Roboto.
const claudeSerif = localFont({
  src: "../public/fonts/google/source-serif-4-latin-wght-normal.woff2",
  weight: "200 900",
  variable: "--font-claude",
  display: "swap",
});
const gptSans = localFont({
  src: "../public/fonts/google/inter-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-gpt",
  display: "swap",
});
const geminiSans = localFont({
  src: "../public/fonts/google/roboto-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-gemini",
  display: "swap",
});

// Personal site (davidvalentine.org) typography. Consumed by the
// `.personal-home` token scope in globals.css and the (personal) page routes:
// Newsreader → serif display + body, JetBrains Mono → labels/kickers,
// Caveat → hand-written margin annotations.
const newsreader = localFont({
  src: [
    { path: "../public/fonts/google/newsreader-latin-wght-normal.woff2", weight: "200 800", style: "normal" },
    { path: "../public/fonts/google/newsreader-latin-wght-italic.woff2", weight: "200 800", style: "italic" },
  ],
  variable: "--font-newsreader",
  display: "swap",
});
const jetbrainsMono = localFont({
  src: "../public/fonts/google/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  variable: "--font-jetbrains-mono",
  display: "swap",
});
const caveat = localFont({
  src: "../public/fonts/google/caveat-latin-wght-normal.woff2",
  weight: "400 700",
  variable: "--font-caveat",
  display: "swap",
});

// Base metadata for every route. Exported through `generateMetadata` (not a
// static `metadata` const) so the title can be prefixed with the worktree/branch
// in dev — Next forbids exporting both from one segment.
const DESCRIPTION =
  "thinketh — a digital knowledge garden. Connected notes that any AI can work from, with you, not instead of you.";
// The app's own name (THINKETH-REBRAND-PLAN.md D4). Published sites override
// all of this with their own name (tenantSiteMetadata), so it never reaches
// a tenant's pages.
const baseMetadata: Metadata = {
  title: {
    default: "thinketh",
    template: "%s · thinketh",
  },
  description: DESCRIPTION,
  applicationName: "thinketh",
  keywords: ["notes", "knowledge management", "second brain", "digital garden", "thinketh"],
  authors: [{ name: "David Valentine" }],
  openGraph: {
    type: "website",
    siteName: "thinketh",
    title: "thinketh",
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "thinketh",
    description: DESCRIPTION,
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-32x32.png", type: "image/png", sizes: "32x32" },
      { url: "/favicon-16x16.png", type: "image/png", sizes: "16x16" },
    ],
    shortcut: ["/favicon.ico"],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
    other: [
      {
        rel: "icon",
        url: "/android-chrome-192x192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        rel: "icon",
        url: "/android-chrome-512x512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  },
  manifest: "/site.webmanifest",
};

export async function generateMetadata(): Promise<Metadata> {
  // Identical to baseMetadata in production; in dev the title gains a
  // `[worktree/branch]` prefix so tabs from different checkouts are
  // distinguishable. See lib/features/dev-banner/title.ts.
  return {
    ...baseMetadata,
    title: await withDevWorktreeTitle(baseMetadata.title),
  };
}

export const viewport: Viewport = {
  themeColor: "#ffffff",
  // width=device-width, initial-scale=1 — without this, mobile browsers assume
  // a ~980px desktop canvas and shrink the whole app to fit. Zoom is left
  // ENABLED (no maximumScale / userScalable:false) — pinch-to-zoom is a WCAG
  // 1.4.4 accessibility requirement, and disabling it is a common a11y bug.
  width: "device-width",
  initialScale: 1,
  // resizes-content: when the on-screen keyboard opens, shrink the layout
  // viewport (and thus dvh units) instead of letting the keyboard overlay
  // fixed content. This is what keeps the editor above the keyboard — it
  // pairs with the shell's h-[calc(100dvh-56px)] container. Inert on desktop.
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Per-request nonce from the proxy. Inert until the M-2 CSP rollout
  // adds `script-src 'nonce-{value}' 'strict-dynamic'` to the response
  // headers — at which point this attribute is what keeps the theme
  // script executing under strict CSP. Browsers ignore the attribute
  // when no referencing CSP is present, so this is safe to land now.
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/*
          Pre-hydration theme application. Runs synchronously during HTML
          parse so .dark is on <html> before first paint — no FOUC.
          The script writes data-theme and data-theme-pref attributes that
          the SSR HTML doesn't have, so suppressHydrationWarning on <html>
          tells React the diff on this element is expected. Same escape
          hatch next-themes uses for this exact case.
          See lib/features/theme/script.ts.
        */}
        {/* suppressHydrationWarning: browsers wipe the nonce ATTRIBUTE once CSP
            is active (nonce-hiding, readable only via the .nonce property), so
            hydration always sees "" vs the SSR value. The script ran at parse
            time — the diff is expected and harmless. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
        />
        <Head />
      </head>
      <body className={`min-h-dvh w-full relative ${geistSans.variable} ${geistMono.variable} ${claudeSerif.variable} ${gptSans.variable} ${geminiSans.variable} ${newsreader.variable} ${jetbrainsMono.variable} ${caveat.variable}`}>

        {/* Initialize user settings on mount */}
        <SettingsInitializer />
        {/* Keep <html class="dark"> in sync as preference or OS scheme changes */}
        <ThemeProvider>
          {/* Note: /notes route has its own NotesNavBar */}
          {/* The navbar is hidden via CSS when notes layout renders */}
          <div className="notes-route-hides-default-nav">
            <NavBar />
          </div>
          <main className="pt-20 notes-route-no-padding">{children}</main>
          {/* Toast notifications - positioned in top-right corner */}
          {/* Notes route has navbar at 56px, so toasts appear below it via CSS */}
          <Toaster
            position="top-right"
            expand={false}
            richColors
            visibleToasts={3}
            duration={5000}
            closeButton
          />
        </ThemeProvider>
        {/* Dev-only: names the worktree/branch this localhost is serving.
            Renders nothing outside `next dev`. */}
        <DevWorktreeBanner />
      </body>
    </html>
  );
}
