import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// The react-hooks plugin instance eslint-config-next already registered. A flat
// config object that sets "react-hooks/*" rules must declare the plugin itself,
// and importing eslint-plugin-react-hooks by name would depend on a package that
// is only a transitive dependency here. Reusing the same instance is allowed.
const reactHooksPlugin = nextVitals.find((c) => c.plugins?.["react-hooks"])
  ?.plugins["react-hooks"];
if (!reactHooksPlugin) {
  throw new Error(
    "eslint.config.mjs: eslint-config-next no longer registers the react-hooks plugin; update the temporary rule downgrades below.",
  );
}

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // TEMPORARY exception (Next 16.0.10 -> 16.5.3 upgrade). eslint-config-next
  // 16.5.3 pulls eslint-plugin-react-hooks 7.0.1 -> 7.1.1, whose React Compiler
  // analysis reports 159 findings the old version did not (set-state-in-effect
  // 106, immutability 22, refs 20, preserve-manual-memoization 4, use-memo 3,
  // purity 3, static-components 1). Verified by pinning 7.0.1: errors drop to 0.
  // They are real compiler findings, not style noise, so they stay visible as
  // warnings under the --max-warnings ratchet in package.json. Triage them in
  // their own PRs, then restore "error" one rule at a time. Only rules that
  // actually fired are listed; rules-of-hooks and exhaustive-deps are untouched.
  {
    plugins: { "react-hooks": reactHooksPlugin },
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/use-memo": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/static-components": "warn",
    },
  },
  // Allow underscore-prefixed identifiers to be intentionally unused
  // (caught errors, kept-for-signature params, etc.). Standard convention.
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
      // Phase 4: no console.* outside the logger module. Promoted to "error"
      // after the Phase 4 sweep — zero violations in the main app server.
      // Phase 5 deferrals (client code, TipTap extensions, "use client" utils)
      // get the rule turned off via the file-glob override below.
      "no-console": "error",
    },
  },
  // Logger module is the only allowed `console.*` site — it writes directly
  // to process.stdout / process.stderr via its encoders. Same for the
  // instrumentation entry point's startup marker.
  {
    files: [
      "lib/core/logger/**/*.{ts,tsx}",
      "instrumentation.{ts,js}",
      // Smoke test for the logger exercises process.stdout/stderr directly.
      "scripts/smoke-logger.ts",
    ],
    rules: {
      "no-console": "off",
    },
  },
  // Phase 5 deferrals: client-reachable code that still uses console.*
  // (will migrate to the client logger in a future pass per
  // FRONTEND-LOG-CHARTER.md). Each pattern below represents code that has
  // NOT yet been swept; removing a pattern means the rule is enforced there.
  //
  // Already swept (rule enforced):
  //   - components/**/*  (Phase 5.4a–5.4e: ~270+ console.* retired)
  //   - state/**/*       (Phase 5.4e-1: 6 stores migrated)
  //   - hooks/**/*       (no console.* found at sweep time)
  //
  // Still deferred — patterns are broad because minimatch can't match
  // Next.js's `(authenticated)` route group parens cleanly.
  {
    files: [
      // Pages and layouts (not API routes — those keep the rule on)
      "app/**/page.tsx",
      "app/**/page.ts",
      "app/**/layout.tsx",
      "app/**/error.tsx",
      "app/**/not-found.tsx",
      "app/**/loading.tsx",
      "app/**/*Client.tsx",
      "app/**/template.tsx",
      // Utilities transitively reachable from "use client" boundaries
      "lib/domain/content/tag-sync.ts",
      "lib/domain/content/image-refs.ts",
      // Same class as image-refs (and also runs inside the Hocuspocus server,
      // which has never carried the app logger) — migrates in the same sweep.
      "lib/domain/content/window-refs.ts",
      "lib/domain/content/markdown.ts",
      "lib/domain/content/person-mention-sync.ts",
      "lib/domain/content/metadata-validation.ts",
      // TipTap extensions and visualization hooks
      "lib/domain/editor/extensions/**/*.ts",
      "lib/domain/editor/ai/edit-orchestrator.ts",
      "lib/domain/visualization/**/use-collaboration.ts",
      "lib/domain/blocks/registry.ts",
      "lib/design/**/*.ts",
      "lib/design/**/*.tsx",
      // Import service's round-trip-verify is a dev-only debug tool
      "lib/domain/import/round-trip-verify.ts",
      // Extensions (TipTap + browser extension JS)
      "extensions/**/*.tsx",
      "extensions/**/*.ts",
      "extensions/**/*.js",
      "extensions/**/*.mjs",
      // Collaboration runtime is `"use client"`
      "lib/domain/collaboration/runtime.ts",
      // Out-of-scope / not part of the app server pipeline
      "scripts/**/*.ts",
      "scripts/**/*.mjs",
      "scripts/**/*.js",
      "prisma/seed.ts",
      "server/hocuspocus/**/*.ts",
    ],
    rules: {
      "no-console": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Cloudflare Workers: their own strict tsconfig + deps (workers/<name>/).
    "workers/*/node_modules/**",
    "workers/*/.wrangler/**",
    "workers/*/src/index.ts",
    // Bundled browser-extension output — lints its own source separately.
    "extensions/browser-bookmarks/browser-extension/dist/**",
    // Vendored vanilla garden engines for the davidvalentine.org home — design
    // prototype scripts loaded as static assets, not part of our TS source.
    "public/garden/**",
    // De-bundled Field Notes (/blog) engine — same vendored vanilla-JS garden
    // scripts, recovered from the former field-notes.html export.
    "public/blog-engine/**",
    // Design handoffs copied in as reference (docs/design/<name>/): prototype
    // HTML + their bundled runtime (support.js), never imported by the app.
    "docs/design/**",
    // Tesseract worker + WASM cores, copied from node_modules at install/build
    // (scripts/copy-ocr-assets.mjs). Minified third-party code, gitignored.
    "public/ocr/**",
    // Prisma-generated client code (regenerated by `prisma generate`).
    "lib/database/generated/**",
    // Workflow DevKit runtime routes (regenerated by withWorkflow at dev/build).
    "app/.well-known/workflow/**",
    // Local git worktree copies of the same repo.
    ".claude/worktrees/**",
    ".codex/worktrees/**",
    ".worktrees/**",
    // Playwright artifacts.
    "test-results/**",
    "playwright-report/**",
    // Standalone Expo React Native shell — isolated app with its own
    // package.json, tsconfig, and toolchain. Not part of the Next.js build
    // or its lint/typecheck gates. See mobile/README.md.
    "mobile/**",
    // Electron desktop shell — same isolation as mobile/: own package.json,
    // tsconfig, and toolchain. See desktop/README.md.
    "desktop/**",
  ]),
]);

export default eslintConfig;
