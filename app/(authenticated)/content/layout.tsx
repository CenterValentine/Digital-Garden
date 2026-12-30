/**
 * Notes Layout (Server Component)
 *
 * Renders panel structure immediately, before JavaScript loads.
 * ResizablePanels handles only the interactive resizing.
 */

// app/(authenticated)/content/layout.tsx
import { Suspense } from "react";
import { getSurfaceStyles } from "@/lib/design/system";
import { GardenGate } from "@/extensions/garden/server/GardenGate";
import { ConditionalNotesLayout } from "@/components/content/ConditionalNotesLayout";
import { NotesLayoutMarker } from "@/components/content/NotesLayoutMarker";
import { PageLifecycle, WebVitalsReporter } from "@/lib/features/observability";
import { DeferredStoreHydrator } from "@/lib/features/stores/deferred-store-hydrator";
import { ReadAloudMiniPlayer } from "@/components/content/tts/ReadAloudMiniPlayer";
import { PdfTextReader } from "@/components/content/tts/PdfTextReader";
import { EmailVerificationBanner } from "@/components/content/EmailVerificationBanner";
import { WebMcpOriginTrial } from "@/components/content/WebMcpOriginTrial";

export default function NotesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const glass0 = getSurfaceStyles("glass-0");

  return (
    <>
      {/* Inline style to immediately hide default navbar before CSS loads */}
      <style dangerouslySetInnerHTML={{
        __html: `
          .notes-route-hides-default-nav { display: none !important; }
          .notes-route-no-padding { padding-top: 0 !important; }
        `
      }} />

      <div className="notes-layout-page">
        {/* Mark body element to trigger CSS for hiding default navbar */}
        <NotesLayoutMarker />

        {/* Chrome's WebMCP origin-trial tags (only when a token is configured) */}
        <WebMcpOriginTrial />

        {/* Observability — page lifecycle markers and Core Web Vitals */}
        <PageLifecycle route="/content" />
        <WebVitalsReporter route="/content" />

        {/* Hydrate non-critical persisted zustand stores after first paint */}
        <DeferredStoreHydrator />

        {/* Conditional layout: full panels or just children (fullscreen) */}
        <ConditionalNotesLayout glass0={glass0}>
          {children}
        </ConditionalNotesLayout>

        {/* Garden lab — owner only by default; renders nothing for anyone else */}
        <Suspense fallback={null}>
          <GardenGate />
        </Suspense>

        {/* Floating "read aloud" transport — visible only during playback */}
        <ReadAloudMiniPlayer />

        {/* Draggable extracted-text reader for PDFs/docs (select → Speak) */}
        <PdfTextReader />

        {/* "Confirm your email" card — unverified password accounts only */}
        <EmailVerificationBanner />
      </div>
    </>
  );
}
