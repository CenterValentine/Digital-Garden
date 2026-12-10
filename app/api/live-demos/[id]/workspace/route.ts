/** POST (start the dev server) / DELETE (pause) a demo's cloud workspace — see extensions/live-demos/server/routes.ts. */

import { deleteWorkspace, postWorkspace } from "@/extensions/live-demos/server/routes";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const POST = postWorkspace;
export const DELETE = deleteWorkspace;
