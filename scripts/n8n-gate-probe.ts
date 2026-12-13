/**
 * `pnpm n8n:gate:probe` — from outside, with no ticket, no cookie and no garden
 * header, every n8n host must refuse the editor, its API and the public API,
 * and still let webhooks through to n8n. Run after deploying the Worker and
 * again after taking Cloudflare Access off (runbook 3.6). Network only; no keys.
 */
const HOSTS = ["n8n.thinketh.is", "n8n.davidvalentine.org"];

interface Probe {
  path: string;
  accept?: string;
  /** Acceptable statuses. */
  expect: number[];
  /** For redirects: the Location must start with this (per host). */
  location?: (host: string) => string;
  why: string;
}

const PROBES: Probe[] = [
  { path: "/", accept: "text/html", expect: [302], location: (h) => `https://${h.slice(4)}/n8n/enter`, why: "the editor bounces to the garden" },
  { path: "/workflow/1", accept: "text/html", expect: [302], location: (h) => `https://${h.slice(4)}/n8n/enter`, why: "a deep link bounces to the garden" },
  { path: "/rest/settings", expect: [401], why: "the editor's API needs the gate" },
  { path: "/rest/users", expect: [401], why: "the user list needs the gate" },
  { path: "/rest/login", expect: [401], why: "n8n's login needs the gate" },
  { path: "/api/v1/workflows", expect: [403], why: "the public API is garden-only" },
  { path: "/rest/invitations/x/accept", expect: [403], why: "invites are garden-only" },
  { path: "/__dg/enter", accept: "text/html", expect: [200], why: "the entry page is served by the Worker" },
  { path: "/webhook/dg-probe-does-not-exist", expect: [404], why: "webhooks reach n8n (unknown path → n8n's 404)" },
];

// A file with no import/export is a global script to tsc, so its `main` collides
// with every other script's `main` (scripts/measure-tool-prefix.ts, TS2393).
export {};

async function main() {
  let failures = 0;
  for (const host of HOSTS) {
    console.log(host);
    for (const probe of PROBES) {
      let line: string;
      try {
        const res = await fetch(`https://${host}${probe.path}`, {
          method: "GET",
          redirect: "manual",
          headers: probe.accept ? { Accept: probe.accept } : {},
          signal: AbortSignal.timeout(15_000),
        });
        const loc = res.headers.get("location") ?? "";
        const statusOk = probe.expect.includes(res.status);
        const locOk = !probe.location || loc.startsWith(probe.location(host));
        const accessLeft = loc.includes("cloudflareaccess.com");
        const ok = statusOk && locOk && !accessLeft;
        if (!ok) failures += 1;
        line = `  ${ok ? "ok  " : "FAIL"} ${res.status} ${probe.path} — ${probe.why}${accessLeft ? " (Cloudflare Access still answers)" : ""}${!locOk ? ` (Location: ${(loc || "none").slice(0, 80)})` : ""}`;
      } catch (error) {
        failures += 1;
        line = `  FAIL ${probe.path} — ${error instanceof Error ? error.message : String(error)}`;
      }
      console.log(line);
    }
  }
  if (failures) {
    console.error(`\n${failures} probe(s) failed.`);
    process.exit(1);
  }
  console.log("\nEvery n8n host refuses strangers and passes webhooks.");
}

void main();
