import type { NextRequest } from "next/server";

/** The visitor's IP for per-IP rate limits (Vercel sets x-forwarded-for). */
export function clientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}
