/**
 * "Link this Mac" gate (lib/domain/desktop/link.ts).
 *
 * The desktop browser sign-in mints a full web session plus a Finder sync
 * token. Three properties keep that safe, none visible to tsc or eslint:
 *
 * 1. THE REDIRECT NEVER LEAVES THIS MACHINE. The client supplies only a port;
 *    the callback is always http://127.0.0.1:<port>/callback. A request that
 *    could name a host would hand the code to anyone.
 * 2. PKCE IS REAL S256. Checked against RFC 7636 Appendix B's test vector, so a
 *    "simplification" to plain comparison or a different encoding fails here.
 * 3. INPUT IS SHAPE-CHECKED. Malformed challenges, states, ports and codes are
 *    refused before anything is stored or redeemed.
 *
 * Run: pnpm desktop:link:check
 */
import {
  desktopDeviceGrant,
  isDesktopLinkCode,
  isPkceVerifier,
  loopbackCallbackUrl,
  parseDesktopLinkRequest,
  pkceChallengeFor,
  sanitizeDeviceName,
  verifyPkce,
} from "@/lib/domain/desktop/link";

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}

// RFC 7636 Appendix B.
const RFC_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const RFC_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const STATE = "s7Jx_-0b1dQ3kLmN9pZr";

// ── 1. Loopback only ────────────────────────────────────────────────────────
const callback = new URL(loopbackCallbackUrl(51234, "dglink_" + "a".repeat(64), STATE));
check(callback.protocol === "http:" && callback.hostname === "127.0.0.1", "callback is http://127.0.0.1");
check(callback.port === "51234" && callback.pathname === "/callback", "callback uses the given port and /callback");
check(callback.searchParams.get("state") === STATE, "callback carries state back");

const valid = { challenge: RFC_CHALLENGE, state: STATE, port: "51234", device: "Studio Mac" };
const ok = parseDesktopLinkRequest(valid);
check(ok.ok && ok.request?.port === 51234 && ok.request.deviceName === "Studio Mac", "a well-formed request parses");
check(parseDesktopLinkRequest({ ...valid, port: 51234 }).ok, "a numeric port (JSON body) parses");
check(!parseDesktopLinkRequest({ ...valid, port: "80" }).ok, "privileged port refused");
check(!parseDesktopLinkRequest({ ...valid, port: "99999" }).ok, "out-of-range port refused");
check(!parseDesktopLinkRequest({ ...valid, port: "51234@evil.example" }).ok, "port can't smuggle a host");
check(!parseDesktopLinkRequest({ ...valid, port: undefined }).ok, "missing port refused");

// ── 2. PKCE S256 ────────────────────────────────────────────────────────────
check(pkceChallengeFor(RFC_VERIFIER) === RFC_CHALLENGE, "S256 matches RFC 7636 Appendix B");
check(verifyPkce(RFC_VERIFIER, RFC_CHALLENGE), "the right verifier passes");
check(!verifyPkce(RFC_VERIFIER.replace(/.$/, "j"), RFC_CHALLENGE), "a wrong verifier fails");
check(!verifyPkce(RFC_CHALLENGE, RFC_CHALLENGE), "plain (challenge as verifier) fails");
check(!verifyPkce("short", RFC_CHALLENGE), "a malformed verifier fails");
check(!isPkceVerifier("a".repeat(42)) && isPkceVerifier("a".repeat(43)), "verifier length floor is 43 (RFC 7636 §4.1)");

// ── 3. Shape checks ─────────────────────────────────────────────────────────
check(!parseDesktopLinkRequest({ ...valid, challenge: RFC_CHALLENGE + "x" }).ok, "44-char challenge refused");
check(!parseDesktopLinkRequest({ ...valid, challenge: "has spaces in it".padEnd(43, "a") }).ok, "non-base64url challenge refused");
check(!parseDesktopLinkRequest({ ...valid, state: "short" }).ok, "short state refused");
check(isDesktopLinkCode("dglink_" + "0f".repeat(32)), "a minted code shape is recognised");
check(!isDesktopLinkCode("dglink_" + "0f".repeat(31)) && !isDesktopLinkCode("dgmcp_" + "0f".repeat(32)), "other shapes are not codes");

check(sanitizeDeviceName("Mac\u0000\u001b[31mbook") === "Mac[31mbook", "control characters stripped");
check(sanitizeDeviceName("x".repeat(200)).length === 60, "device name bounded");
check(sanitizeDeviceName(undefined) === "this Mac" && sanitizeDeviceName("   ") === "this Mac", "blank device → 'this Mac'");

// ── Grant defaults ──────────────────────────────────────────────────────────
const grant = desktopDeviceGrant("Studio Mac");
check(grant.capabilities.includes("garden:sync"), "device token can sync");
check(grant.name.includes("Studio Mac") && grant.name.length <= 120, "device token is named for the Mac");

if (failures > 0) {
  console.error(`\ndesktop:link:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("desktop:link:check — loopback-only redirect, S256 PKCE and input shapes hold");
