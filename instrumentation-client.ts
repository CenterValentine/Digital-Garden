/**
 * Runs in the browser before the app hydrates, so before any schema is built.
 *
 * Zod asks once, when the first object schema is built, whether it may compile
 * parsers with `new Function`. Published pages forbid that
 * (lib/domain/platform/published-policy.ts). Zod copes, but the browser files a
 * violation report on every page view, and those crowd real ones out of
 * /api/csp-report's per-minute allowance. With compiling off, it never asks.
 *
 * Pinned by `pnpm publishing:safety:check`.
 */
import { config } from "zod/v4/core";

config({ jitless: true });
