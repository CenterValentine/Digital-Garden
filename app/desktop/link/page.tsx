/**
 * "Link this Mac" — opened in the owner's default browser by the desktop app
 * (lib/domain/desktop/link.ts has the whole flow).
 *
 * Same order as /oauth/authorize: the request is validated BEFORE the session,
 * so a malformed request never bounces through sign-in. Signed-out owners go to
 * /sign-in with the full link URL (query included) as the return path. Sign-in
 * happens here, in a real browser, so passkeys work.
 */

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/infrastructure/auth/session";
import { DESKTOP_LINK_PATH, parseDesktopLinkRequest } from "@/lib/domain/desktop/link";
import { DesktopLinkConsent } from "@/components/auth/DesktopLinkConsent";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Link this Mac — Digital Garden",
  robots: { index: false, follow: false },
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-start justify-center bg-background px-4 py-12 text-foreground">
      <div className="w-full max-w-lg rounded-xl border border-black/10 bg-background p-6 shadow-sm dark:border-white/10">
        {children}
      </div>
    </main>
  );
}

export default async function DesktopLinkPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const parsed = parseDesktopLinkRequest(raw);

  if (!parsed.ok || !parsed.request) {
    return (
      <Shell>
        <h1 className="text-lg font-semibold">This link request can&apos;t be completed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{parsed.reason}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          Start again from the Digital Garden app: choose <strong>Sign in with your browser</strong>.
        </p>
      </Shell>
    );
  }

  const session = await getSession();
  if (!session) {
    const { challenge, state, port, deviceName } = parsed.request;
    const query = new URLSearchParams({ challenge, state, port: String(port), device: deviceName });
    redirect(`/sign-in?redirect=${encodeURIComponent(`${DESKTOP_LINK_PATH}?${query.toString()}`)}`);
  }

  return (
    <Shell>
      <DesktopLinkConsent
        request={parsed.request}
        signedInAs={session.user.email ?? session.user.username ?? session.user.id}
      />
    </Shell>
  );
}
