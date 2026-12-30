import type { ReactNode } from "react";

/**
 * The line under a reply. Outside the ledger it is just the hover actions.
 * In Scribe's ledger the flourish leads that line and says the reply's state:
 * drawing while it is written, still once done, absent while Scribe waits for
 * a yes (or when the turn failed).
 */
export function AssistantFoot({
  ledger,
  state,
  writing,
  done,
  children,
}: {
  ledger: boolean;
  state: "writing" | "waiting" | "done";
  writing: ReactNode;
  done: ReactNode;
  children: ReactNode;
}) {
  if (!ledger) return <>{children}</>;
  return (
    <div className="flex min-h-6 flex-wrap items-center gap-3">
      {state === "writing" ? writing : state === "done" ? done : null}
      {children}
    </div>
  );
}
