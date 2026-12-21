import { withWorkflow } from "workflow/next";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Emit a self-contained server bundle at .next/standalone so the app can run
  // under any Node runtime (Docker, Coolify, a bare VM) and not only on Vercel's
  // build-output API. Vercel ignores this key, so it is inert for Vercel deploys
  // and only costs a slightly longer build. Keeping it on permanently means the
  // portable path is always exercised rather than discovered under pressure.
  output: "standalone",
  // Skip Next.js's built-in TypeScript pass during `next build`. It's
  // redundant with the project's own `pnpm typecheck` (tsc --noEmit) that
  // runs locally and in .github/workflows/quality.yml. The in-build pass
  // also loads the entire project graph plus the ~40k-LOC generated
  // Prisma client on top of the freshly-released webpack heap, which
  // OOM-SIGKILLs Vercel's 8GB build container.
  //
  // Next.js 16 decoupled ESLint from the build pipeline entirely — there
  // is no equivalent `eslint.ignoreDuringBuilds` flag, and ESLint no
  // longer runs during `next build` by default. `pnpm lint` (with the
  // --max-warnings 175 ratchet) is the sole authoritative gate.
  typescript: {
    ignoreBuildErrors: true,
  },
  // One worker for "Collecting page data" (and static generation) instead of
  // the default cpus-1. Each worker loads the whole server module graph, so
  // on Vercel's 8 GB builder three of them plus the main process ran out of
  // memory: #360's preview (2026-12-14) and its production build of 2e8d1f90
  // (2026-12-15: NEXT_NO_ROUTES_MANIFEST after 16m, with an OOM event) both
  // stalled silently at that step. One worker trades a little build time for
  // a bounded peak; applied everywhere so local builds still predict Vercel.
  //
  // Source maps are OFF for the build by default. Turbopack builds them for
  // every server chunk (a measured production build wrote 339 MB of `.map`
  // files for ~104 MB of source) and Next's own memory guide lists source maps
  // as a build-memory lever. The cost: server stack traces in Vercel logs point
  // into minified chunks. To diagnose a production error, set
  // TURBOPACK_SOURCE_MAPS=1 on that build (Vercel project env var for a preview
  // deploy, or on the command line locally), then turn it back off.
  //
  // If Vercel builds still OOM after this, the next lever is the heap cap in
  // package.json `vercel-build` (--max-old-space-size=5120 -> 4096): the flag
  // does not enlarge the 8 GB container, it only lets V8 hold more before it
  // collects, and Turbopack's native memory sits outside that heap. A guarded
  // local build at 4096 peaked at 4.81 GB total. Untested on Vercel; try it
  // only if the build OOMs again. Not a substitute for upgrading Next.
  experimental: {
    cpus: 1,
    turbopackSourceMaps: process.env.TURBOPACK_SOURCE_MAPS === "1",
    // Next 16.4+ defaults this to "security": every `next build` (Vercel
    // included) loads the upgrade tooling and queries security advisories over
    // the network, and `next dev` appends a managed block to AGENTS.md (see
    // `agentRules` below). Off, ordinary builds skip the tooling entirely.
    agentUpgrade: false,
  },
  // Next 16.3+ makes `next dev` write managed instruction blocks into AGENTS.md.
  // Here AGENTS.md is a symlink to CLAUDE.md (the owner's instructions), so the
  // write would land in CLAUDE.md on every `pnpm dev`. `false` also removes an
  // existing block. `experimental.agentFeedback` is off by default; leave it so.
  agentRules: false,
  // Exclude native modules from server component bundling (Next.js 16+)
  serverExternalPackages: [
    // FFmpeg packages (video processing)
    'fluent-ffmpeg',
    '@ffmpeg-installer/ffmpeg',
    '@ffmpeg-installer/darwin-arm64',
    '@ffmpeg-installer/linux-x64',
    '@ffmpeg-installer/win32-x64',
    // Canvas (PDF processing)
    'canvas',
    // Sharp (image processing)
    'sharp',
    // JSDOM (used by components/public/TipTapContent.tsx to server-render
    // TipTap JSON via ProseMirror's DOMSerializer). Large dep, no benefit
    // to bundling. Note: jsdom is also pinned to ^26.1.0 in package.json
    // because jsdom@27+ pulls in @exodus/bytes (ESM-only) which crashes
    // with ERR_REQUIRE_ESM on Vercel's Rust runtime loader regardless of
    // bundler externalization (the first attempt at 8c6eca8 just added
    // these entries and it kept failing — see davidvalentine.org/blog/*
    // page_render:failed traces on 2026-05-21). Keep the version pin in
    // place; revisit when @exodus/bytes ships a CJS shim or Vercel's
    // loader supports require(esm) for top-level-await-free modules.
    'jsdom',
  ],
  // Webpack configuration for production builds (Vercel uses --webpack flag)
  webpack: (config, { isServer }) => {
    if (isServer) {
      // Externalize native modules to prevent bundling
      config.externals = [
        ...(Array.isArray(config.externals) ? config.externals : [config.externals || {}]),
        'fluent-ffmpeg',
        '@ffmpeg-installer/ffmpeg',
        'canvas',
        'sharp',
        'jsdom',
      ];
    }
    return config;
  },
  // `/<path>/<slug>.md` is the Markdown alternate of a published page for AI
  // readers (MCP-APPS-PLAN §8). The route 404s on any host that serves no
  // published site, and for anything that isn't a published item.
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/:path+.md", destination: "/api/public/markdown/:path+" },
      ],
    };
  },
  // Security headers for visualization iframes
  async headers() {
    return [
      {
        // Apply CSP to visualization routes
        source: "/content/visualization/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              // Allow diagrams.net iframe
              "frame-src https://embed.diagrams.net https://*.diagrams.net",
              // Allow inline scripts for React and Next.js
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              // Allow inline styles for Tailwind CSS
              "style-src 'self' 'unsafe-inline'",
              // Allow images from diagrams.net CDN
              "img-src 'self' data: https: blob:",
              // Allow connections to API
              "connect-src 'self'",
            ].join("; "),
          },
        ],
      },
      {
        source: "/extension-overlay/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: https: blob:",
              "connect-src 'self' http: https:",
              "frame-ancestors *",
            ].join("; "),
          },
        ],
      },
      {
        // Embed routes are loaded inside the browser extension iframe — both
        // the in-page overlay (ancestor = any web page) and the side panel
        // (ancestor = chrome-extension://<id>).
        //
        // CSP subtlety: `frame-ancestors *` matches ONLY network schemes
        // (http/https/ws/wss) — custom schemes like chrome-extension:// must
        // be listed explicitly or the side panel gets ERR_BLOCKED_BY_RESPONSE.
        // When NEXT_PUBLIC_EMBED_EXTENSION_IDS is set, only those extension
        // origins may frame embeds; unset (dev) allows any extension.
        source: "/embed/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: https: blob:",
              "connect-src 'self' http: https: wss: ws:",
              "frame-src https://embed.diagrams.net https://*.diagrams.net",
              `frame-ancestors * ${
                process.env.NEXT_PUBLIC_EMBED_EXTENSION_IDS?.trim()
                  ? process.env.NEXT_PUBLIC_EMBED_EXTENSION_IDS.split(",")
                      .map((id) => `chrome-extension://${id.trim()}`)
                      .filter((s) => s !== "chrome-extension://")
                      .join(" ")
                  : "chrome-extension:"
              }`,
            ].join("; "),
          },
        ],
      },
    ];
  },
  // Pin local dev to the active worktree. Without this, nested worktrees can
  // make Turbopack infer the parent repository as the workspace root.
  turbopack: {
    root: process.cwd(),
  },
};

export default withWorkflow(nextConfig);
