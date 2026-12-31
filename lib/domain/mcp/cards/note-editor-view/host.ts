/**
 * The MCP Apps side of the View: JSON-RPC over postMessage with whatever app embeds it.
 *
 * Only the standard (SEP-1865, 2026-01-26, plus `viewState` from the current draft).
 * Nothing asks which app this is: each feature is used when the host says it has it.
 */

type Json = Record<string, unknown>;

export interface HostContext {
  theme?: string;
  styles?: { variables?: Record<string, unknown> };
  displayMode?: string;
  availableDisplayModes?: string[];
  safeAreaInsets?: { top?: number; right?: number; bottom?: number; left?: number };
  viewState?: Json | null;
}

export interface HostCapabilities {
  openLinks?: Json;
  serverTools?: Json;
  viewState?: { maxBytes?: number; readOnly?: boolean };
}

export interface ToolResult {
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: Json;
  _meta?: Json;
  isError?: boolean;
}

export interface HostEvents {
  result(result: ToolResult): void;
  context(context: HostContext): void;
  cancelled(): void;
  /** The host waits for this before it removes the View. */
  teardown(): Promise<void>;
}

const PROTOCOL = "2026-01-26";

export class Host {
  capabilities: HostCapabilities = {};
  context: HostContext = {};
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();

  constructor(private readonly events: HostEvents) {
    window.addEventListener("message", (event) => {
      if (event.source === window.parent) this.receive(event.data as Json);
    });
  }

  async connect(): Promise<void> {
    // eslint-disable-next-line no-console -- the only trace of a stuck host, in its own iframe
    const slow = setTimeout(() => console.warn("garden-note-editor: no reply to ui/initialize yet"), 3000);
    try {
      const reply = (await this.request("ui/initialize", {
        protocolVersion: PROTOCOL,
        appInfo: { name: "garden-note-editor", version: "1" },
        appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
      })) as { hostCapabilities?: HostCapabilities; hostContext?: HostContext } | undefined;
      this.capabilities = reply?.hostCapabilities ?? {};
      this.merge(reply?.hostContext);
      this.notify("ui/notifications/initialized");
    } finally {
      clearTimeout(slow);
    }
  }

  callTool(name: string, args: Json): Promise<ToolResult> {
    return this.request("tools/call", { name, arguments: args }) as Promise<ToolResult>;
  }

  async openLink(url: string): Promise<void> {
    if (this.capabilities.openLinks) {
      const done = await this.request("ui/open-link", { url }).then(() => true, () => false);
      if (done) return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async requestDisplayMode(mode: string): Promise<void> {
    const reply = (await this.request("ui/request-display-mode", { mode })) as { mode?: string } | undefined;
    if (reply?.mode) this.merge({ displayMode: reply.mode });
  }

  /** Kept by the host for this View alone: neither the model nor the server gets it. */
  setViewState(state: Json | null): void {
    const offer = this.capabilities.viewState;
    if (!offer || offer.readOnly) return;
    const tooBig = state !== null && new TextEncoder().encode(JSON.stringify(state)).length > (offer.maxBytes ?? 0);
    if (!tooBig) this.request("ui/set-view-state", { state }).catch(() => undefined);
  }

  resized(width: number, height: number): void {
    this.notify("ui/notifications/size-changed", { width, height });
  }

  private merge(context: HostContext | undefined): void {
    if (!context || typeof context !== "object") return;
    this.context = { ...this.context, ...context };
    this.events.context(this.context);
  }

  private post(message: Json): void {
    window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  }

  private notify(method: string, params: Json = {}): void {
    this.post({ method, params });
  }

  private request(method: string, params: Json): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.post({ id, method, params });
    });
  }

  private receive(message: Json): void {
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.method === undefined) {
      const waiting = this.waiting.get(message.id as number);
      if (!waiting) return;
      this.waiting.delete(message.id as number);
      if (message.error) waiting.reject(new Error(String((message.error as Json).message ?? "refused")));
      else waiting.resolve(message.result);
      return;
    }
    const params = (message.params ?? {}) as Json;
    switch (message.method) {
      case "ui/notifications/tool-result":
        return this.events.result(params as ToolResult);
      case "ui/notifications/host-context-changed":
        return this.merge(params as HostContext);
      case "ui/notifications/tool-cancelled":
        return this.events.cancelled();
      case "ui/resource-teardown":
        void this.events.teardown().finally(() => {
          if (message.id !== undefined) this.post({ id: message.id, result: {} });
        });
        return;
      default:
        // The standard allows the host to ping.
        if (message.id !== undefined) {
          if (message.method === "ping") this.post({ id: message.id, result: {} });
          else this.post({ id: message.id, error: { code: -32601, message: "Method not found" } });
        }
    }
  }
}
