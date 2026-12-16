import { originTrialTokens } from "@/lib/domain/webmcp/origin-trial";

/**
 * The origin-trial tags Chrome reads to switch WebMCP on for this origin
 * (MCP-APPS-PLAN §7). Renders nothing unless `WEBMCP_ORIGIN_TRIAL_TOKEN` is set.
 *
 * React moves a `<meta>` rendered anywhere into the document head. It is mounted
 * in the workspace layout only: that is the one place the tools are registered,
 * so no other page announces a feature it does not use.
 */
export function WebMcpOriginTrial() {
  return (
    <>
      {originTrialTokens(process.env.WEBMCP_ORIGIN_TRIAL_TOKEN).map((token) => (
        <meta key={token} httpEquiv="origin-trial" content={token} />
      ))}
    </>
  );
}
