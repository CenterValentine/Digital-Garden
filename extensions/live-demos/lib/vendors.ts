/**
 * Vendor profiles (LIVE-DEMOS-PLAN §15.3, V1): what differs per third-party
 * service, as DATA. One `vendor` action kind runs every profile through the
 * same safety work (host from the profile, declared path and inputs, secret
 * injected server-side, response stripped, caps, logs).
 *
 * No `generic` profile in v1 (V13): every host a demo can reach is listed
 * here, so DG never sends a request to an address a page chose. A new vendor
 * is a new entry, reviewed in a PR.
 *
 * Pure and client-safe (no secrets, no fetch) — the server runs the probes.
 */

export type VendorId = "stripe" | "hubspot" | "intercom";
export const VENDOR_IDS: readonly VendorId[] = ["stripe", "hubspot", "intercom"];

export type AccountKind = "test" | "sandbox" | "production" | "unknown";

export interface VendorProbe {
  method: "GET";
  path: string;
  /** Read the vendor's answer into an account id and kind. */
  parse: (json: unknown) => { accountId: string; kind: AccountKind; label?: string } | null;
}

export interface VendorProfile {
  id: VendorId;
  label: string;
  /** Every request goes to this origin, exactly. */
  baseUrl: string;
  /** A declared path must start with one of these. */
  pathPrefixes: string[];
  /** Paths a demo may never call: billed features, account administration. */
  deniedPaths: RegExp[];
  bodyEncoding: "json" | "form";
  extraHeaders?: Record<string, string>;
  /** Key shapes refused on save, on every call and in site files (§15.8 layer 1). */
  liveKeyPatterns: RegExp[];
  /** Key shapes that identify this vendor's secret keys (for the save-time probe). */
  keyPatterns: RegExp[];
  probe: VendorProbe;
  /** Stripe accepts any metadata key, so its creates are tagged `<bodyKey>.dg_demo = <slug>`; others list created ids instead (V9). */
  recordTag?: { bodyKey: string };
  /** Owner-side cleanup of a created record (V9): DELETE <path with :id>. Never callable from a page (V4). */
  deleteRecordPath?: (createPath: string) => string | null;
  /** Where the owner finds a created record. */
  recordUrl?: (accountId: string, createPath: string, id: string) => string | null;
}

function obj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export const VENDOR_PROFILES: Record<VendorId, VendorProfile> = {
  stripe: {
    id: "stripe",
    label: "Stripe",
    baseUrl: "https://api.stripe.com",
    pathPrefixes: ["/v1/"],
    // Payouts, transfers, Connect and account changes move money or reshape the account.
    deniedPaths: [/^\/v1\/(payouts|transfers|accounts|application_fees|topups|issuing|treasury|terminal)(\/|$)/],
    bodyEncoding: "form",
    liveKeyPatterns: [/^(sk|rk|pk)_live_/],
    keyPatterns: [/^(sk|rk)_test_[A-Za-z0-9]+/],
    probe: {
      method: "GET",
      path: "/v1/account",
      parse: (json) => {
        const a = obj(json);
        const id = typeof a?.id === "string" ? a.id : null;
        if (!id) return null;
        const settings = obj(obj(a?.settings)?.dashboard);
        // A test key IS the tell for Stripe; the call only names the account.
        return { accountId: id, kind: "test", label: typeof settings?.display_name === "string" ? settings.display_name : undefined };
      },
    },
    recordTag: { bodyKey: "metadata" },
    // Customers and products delete; checkout sessions expire and prices archive, so those stay listed only.
    deleteRecordPath: (createPath) => (/^\/v1\/(customers|products)$/.test(createPath) ? `${createPath}/:id` : null),
    recordUrl: (_account, createPath, id) => {
      const m = /^\/v1\/(customers|checkout\/sessions|payment_intents|products|prices|subscriptions|invoices)$/.exec(createPath);
      return m ? `https://dashboard.stripe.com/test/${m[1].replace("checkout/sessions", "checkout/sessions")}/${id}` : null;
    },
  },
  hubspot: {
    id: "hubspot",
    label: "HubSpot",
    baseUrl: "https://api.hubapi.com",
    pathPrefixes: ["/crm/", "/marketing/v3/forms", "/conversations/v3/", "/visitor-identification/"],
    // Account, user and billing administration; bulk import/export.
    deniedPaths: [/^\/(settings|account-info|integrations|oauth)\b/, /\/imports\b/, /\/exports\b/],
    bodyEncoding: "json",
    liveKeyPatterns: [],
    keyPatterns: [/^pat-[a-z0-9]+-[0-9a-f-]{20,}$/],
    probe: {
      method: "GET",
      path: "/account-info/v3/details",
      parse: (json) => {
        const a = obj(json);
        const id = a?.portalId;
        if (typeof id !== "number" && typeof id !== "string") return null;
        const type = String(a?.accountType ?? "");
        const kind: AccountKind = type === "DEVELOPER_TEST" ? "test" : type === "SANDBOX" ? "sandbox" : type === "STANDARD" ? "production" : "unknown";
        return { accountId: String(id), kind, label: type || undefined };
      },
    },
    deleteRecordPath: (createPath) => (/^\/crm\/v3\/objects\/[a-z_]+$/.test(createPath) ? `${createPath}/:id` : null),
    recordUrl: (account, createPath, id) => {
      const m = /^\/crm\/v3\/objects\/(contacts|companies|deals|tickets)$/.exec(createPath);
      const typeIds: Record<string, string> = { contacts: "0-1", companies: "0-2", deals: "0-3", tickets: "0-5" };
      return m ? `https://app.hubspot.com/contacts/${account}/record/${typeIds[m[1]]}/${id}` : null;
    },
  },
  intercom: {
    id: "intercom",
    label: "Intercom",
    baseUrl: "https://api.intercom.io",
    pathPrefixes: ["/contacts", "/conversations", "/companies", "/events", "/tags", "/data_attributes", "/articles", "/help_center"],
    // Admins, teams, and anything that messages real people in bulk.
    deniedPaths: [/^\/(admins|teams|me)\b/, /^\/messages\b/, /^\/news\b/],
    bodyEncoding: "json",
    extraHeaders: { "Intercom-Version": "2.11", Accept: "application/json" },
    liveKeyPatterns: [],
    keyPatterns: [],
    probe: {
      method: "GET",
      path: "/me",
      parse: (json) => {
        const app = obj(obj(json)?.app);
        const id = typeof app?.id_code === "string" ? app.id_code : null;
        if (!id) return null;
        // Intercom has no production tell (§15.2): only listed workspaces pass.
        return { accountId: id, kind: "unknown", label: typeof app?.name === "string" ? app.name : undefined };
      },
    },
    deleteRecordPath: (createPath) => (createPath === "/contacts" ? "/contacts/:id" : null),
    recordUrl: (account, createPath, id) => (createPath === "/contacts" ? `https://app.intercom.com/a/apps/${account}/users/${id}/all-conversations` : null),
  },
};

export function isVendorId(value: unknown): value is VendorId {
  return typeof value === "string" && (VENDOR_IDS as readonly string[]).includes(value);
}

/** A live (production) key of ANY vendor — refused on save, on every call, and in published files. */
export function liveKeyVendor(value: string): VendorId | null {
  for (const id of VENDOR_IDS) {
    if (VENDOR_PROFILES[id].liveKeyPatterns.some((re) => re.test(value.trim()))) return id;
  }
  return null;
}

/** Which vendor a secret key looks like, for the save-time probe; null = unknown until an action uses it. */
export function vendorForKey(value: string): VendorId | null {
  for (const id of VENDOR_IDS) {
    if (VENDOR_PROFILES[id].keyPatterns.some((re) => re.test(value.trim()))) return id;
  }
  return null;
}

/** May a call use an account the probe classified so? Production never; unknown only if the owner listed it. */
export function accountAllowed(kind: AccountKind, listed: boolean): { ok: boolean; reason?: string } {
  if (kind === "production") return { ok: false, reason: "the key belongs to a production account; demos use test accounts only" };
  if (kind === "test" || kind === "sandbox") return { ok: true };
  return listed ? { ok: true } : { ok: false, reason: "the account isn't on your Test accounts list (Settings → Extensions → Live Demos)" };
}

export const VENDOR_LIMITS = {
  perVisitorPerMinute: 10,
  perDemoPerDayDefault: 200,
  perDemoPerDayMax: 1_000,
  /** Every demo pinned to one vendor account, together. */
  perAccountPerDay: 2_000,
  requestMaxBytes: 64 * 1024,
  responseMaxBytes: 512 * 1024,
  timeoutMs: 10_000,
  /** A pin older than this is re-probed before the next call. */
  pinMaxAgeMs: 24 * 60 * 60 * 1000,
} as const;
