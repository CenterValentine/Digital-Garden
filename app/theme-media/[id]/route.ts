/**
 * A site's logo or background picture, served from the page's own address
 * (PUBLISHED-THEMES-PLAN §6). The public file links redirect to storage, and
 * browsers refuse a redirected picture as a CSS mask.
 */
import { NextResponse, type NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { loadThemeImage } from "@/lib/domain/publishing/themes/server/images";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRouteTrace(req, { route: "/theme-media/[id]" }, async () => {
    const image = await loadThemeImage((await params).id);
    if (!image) return new NextResponse("Not found", { status: 404 });
    return new NextResponse(image.body, {
      headers: {
        "Content-Type": image.contentType,
        "Content-Length": String(image.size),
        // The address is the picture: a new file gets a new id.
        "Cache-Control": "public, max-age=31536000, immutable",
        // An SVG opened on its own must not run anything.
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
        // The sealed background frame has no origin of its own, and a mask
        // needs permission to load. These pictures are public either way.
        "Access-Control-Allow-Origin": "*",
      },
    });
  });
}
