/**
 * "Have we seen this browser before?" for the new-sign-in email.
 *
 * A long-lived httpOnly cookie holds a random device id; UserDevice stores
 * its hash per user. IP addresses are deliberately not used — they change
 * on every network and would cry wolf.
 */

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/database/client";
import { hashToken } from "./tokens";

export const DEVICE_COOKIE = "dg_device";
// Chrome caps cookie lifetime at 400 days.
const DEVICE_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

export interface DeviceCheck {
  /** True when this browser is new for this user AND the user already had another device. */
  shouldAlert: boolean;
}

/**
 * Call after a successful sign-in, inside the route handler (it reads and
 * sets a cookie). The account's FIRST device never alerts — that covers
 * sign-up and every existing user's first sign-in after this shipped.
 */
export async function recordSignInDevice(userId: string, userAgent: string | null): Promise<DeviceCheck> {
  const cookieStore = await cookies();
  let deviceId = cookieStore.get(DEVICE_COOKIE)?.value ?? "";
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(deviceId)) {
    deviceId = randomBytes(24).toString("base64url");
  }
  cookieStore.set(DEVICE_COOKIE, deviceId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: DEVICE_COOKIE_MAX_AGE,
    path: "/",
  });

  const deviceHash = hashToken(deviceId);
  const known = await prisma.userDevice.findUnique({
    where: { userId_deviceHash: { userId, deviceHash } },
    select: { id: true },
  });
  if (known) {
    await prisma.userDevice.update({ where: { id: known.id }, data: { lastSeenAt: new Date() } });
    return { shouldAlert: false };
  }

  const otherDevices = await prisma.userDevice.count({ where: { userId } });
  await prisma.userDevice.create({
    data: { userId, deviceHash, userAgent: userAgent ? userAgent.slice(0, 512) : null },
  });
  return { shouldAlert: otherDevices > 0 };
}

/** "Chrome on macOS"-style label for the email. Best effort; falls back to the raw string. */
export function describeUserAgent(userAgent: string | null): string {
  if (!userAgent) return "an unknown browser";
  const browser =
    /Edg\//.test(userAgent) ? "Edge"
    : /OPR\/|Opera/.test(userAgent) ? "Opera"
    : /Vivaldi/.test(userAgent) ? "Vivaldi"
    : /Firefox\//.test(userAgent) ? "Firefox"
    : /Chrome\//.test(userAgent) ? "Chrome"
    : /Safari\//.test(userAgent) ? "Safari"
    : null;
  const os =
    /iPhone|iPad/.test(userAgent) ? "iOS"
    : /Android/.test(userAgent) ? "Android"
    : /Mac OS X/.test(userAgent) ? "macOS"
    : /Windows/.test(userAgent) ? "Windows"
    : /Linux/.test(userAgent) ? "Linux"
    : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? userAgent.slice(0, 80);
}
