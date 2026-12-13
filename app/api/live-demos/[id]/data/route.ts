/** POST a demo database operation (clear / save-seed / reset / delete) — see extensions/live-demos/server/routes.ts. */

import { postDemoData } from "@/extensions/live-demos/server/routes";

export const dynamic = "force-dynamic";

export const POST = postDemoData;
