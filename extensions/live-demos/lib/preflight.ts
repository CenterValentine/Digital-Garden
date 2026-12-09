/**
 * Publish preflight: what stops a Live Demo from going out, and what only
 * deserves a warning. Runs before every publish, the AI's included (D3).
 *
 * The secret scan matters most. A static site can't keep a secret: every
 * file it serves is readable by anyone. A key pasted into `app.js` is a
 * leaked key, so publishing is BLOCKED. Keys belong in the demo's `.env` item
 * (L4), where only the gateway reads them.
 *
 * Pure — no Prisma, no React. Pinned by `pnpm demos:host:check`.
 */

import type { DemoPathPlan } from "./paths";

export type DemoPreflightSeverity = "block" | "warn" | "info";

export interface DemoPreflightIssue {
  severity: DemoPreflightSeverity;
  code: string;
  message: string;
  path?: string;
}

export interface DemoPreflightFile {
  path: string;
  size: number;
  /** Text content for HTML/code items; omitted for binary uploads. */
  text?: string;
}

export interface DemoPreflightResult {
  blocked: boolean;
  issues: DemoPreflightIssue[];
}

export const MAX_DEMO_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_DEMO_SITE_BYTES = 200 * 1024 * 1024;

/**
 * Credentials that must never ship in a public file. Tuned for precision:
 * a false positive blocks a pitch, so each pattern is anchored to a
 * vendor's distinctive prefix and a realistic length.
 */
export const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "Stripe secret key", pattern: /\b[sr]k_(?:live|test)_[0-9a-zA-Z]{16,}/ },
  { name: "Anthropic API key", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { name: "OpenAI API key", pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/ },
  { name: "Slack token", pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}/ },
  { name: "GitHub token", pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{30,}|\bgithub_pat_[0-9A-Za-z_]{40,}/ },
  { name: "AWS access key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "Resend API key", pattern: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/ },
  { name: "private key", pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
  // L4 vendor profiles (§15.8 layer 1: a key in a site file is public, test mode or not).
  { name: "Stripe webhook signing secret", pattern: /\bwhsec_[0-9a-zA-Z]{24,}/ },
  { name: "HubSpot private app token", pattern: /\bpat-[a-z]{2}\d-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/ },
  { name: "Intercom access token", pattern: /\bdG9rOj[A-Za-z0-9+/_-]{30,}={0,2}/ },
];

/** Keys that are often public by design (browser keys), so worth a look but not a block. */
const PUBLIC_KEY_HINTS: Array<{ name: string; pattern: RegExp }> = [
  { name: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  // Publishable, so not a leak — but a demo should run Stripe in test mode (pk_test_).
  { name: "Stripe LIVE publishable key", pattern: /\bpk_live_[0-9a-zA-Z]{16,}/ },
];

export function preflightDemo(plan: DemoPathPlan, files: DemoPreflightFile[]): DemoPreflightResult {
  const issues: DemoPreflightIssue[] = [];

  if (!plan.entries.some((entry) => entry.path === "index.html")) {
    issues.push({
      severity: "block",
      code: "missing-index",
      message: "The demo has no index.html at its top level, so its address would show nothing.",
    });
  }
  for (const collision of plan.collisions) {
    issues.push({
      severity: "block",
      code: "path-collision",
      path: collision.path,
      message: `${collision.nodeIds.length} items would publish as "${collision.path}". Rename one.`,
    });
  }
  for (const problem of plan.invalid) {
    issues.push({ severity: "block", code: "invalid-name", path: problem.title, message: `"${problem.title}": ${problem.reason}` });
  }

  let total = 0;
  for (const file of files) {
    total += file.size;
    if (file.size > MAX_DEMO_FILE_BYTES) {
      issues.push({ severity: "block", code: "file-too-large", path: file.path, message: `${file.path} is larger than 25 MB.` });
    }
    if (file.text === undefined) continue;
    for (const secret of SECRET_PATTERNS) {
      if (secret.pattern.test(file.text)) {
        issues.push({
          severity: "block",
          code: "secret-in-file",
          path: file.path,
          message: `${file.path} contains what looks like a ${secret.name}. Anyone can read a demo's files. Move the key into the demo's .env item.`,
        });
      }
    }
    for (const hint of PUBLIC_KEY_HINTS) {
      if (hint.pattern.test(file.text)) {
        issues.push({
          severity: "warn",
          code: "public-key",
          path: file.path,
          message: `${file.path} contains a ${hint.name}. Fine if it's a browser key restricted to the demo's address; otherwise move it to .env.`,
        });
      }
    }
    if (/\bhttps?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/.test(file.text)) {
      issues.push({
        severity: "warn",
        code: "localhost-link",
        path: file.path,
        message: `${file.path} links to localhost, which won't work for anyone opening the demo.`,
      });
    }
  }
  if (total > MAX_DEMO_SITE_BYTES) {
    issues.push({ severity: "block", code: "site-too-large", message: "The site is larger than 200 MB in total." });
  }

  for (const skipped of plan.skipped) {
    issues.push({ severity: "info", code: "not-published", path: skipped.title, message: `"${skipped.title}": ${skipped.reason}` });
  }

  return { blocked: issues.some((issue) => issue.severity === "block"), issues };
}
