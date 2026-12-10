/** GET the Demos overview — see extensions/live-demos/server/routes.ts. */

import { getOverview } from "@/extensions/live-demos/server/routes";

export const dynamic = "force-dynamic";

export const GET = getOverview;
