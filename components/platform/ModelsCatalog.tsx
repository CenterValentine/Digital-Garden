"use client";

import { useMemo, useState } from "react";

/** A model as the catalog shows it (serializable — passed from the server page). */
export interface CatalogItem {
  id: string;
  name: string;
  type: string;
}

const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  xai: "xAI",
  spacexai: "SpaceXAI",
  zai: "Z.ai",
  moonshotai: "Moonshot AI",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  meta: "Meta",
  alibaba: "Alibaba",
  minimax: "MiniMax",
  bytedance: "ByteDance",
  microsoft: "Microsoft",
  nvidia: "NVIDIA",
  perplexity: "Perplexity",
  cohere: "Cohere",
  amazon: "Amazon",
  recraft: "Recraft",
  reflection: "Reflection",
  "fish-audio": "Fish Audio",
  assemblyai: "AssemblyAI",
  elevenlabs: "ElevenLabs",
  vercel: "Vercel",
  morph: "Morph",
  inception: "Inception",
};
const LEAD = ["anthropic", "openai", "google", "spacexai", "xai", "deepseek", "mistral", "meta"];
const KINDS = ["Text", "Image", "Video", "Audio", "Embedding", "Other"] as const;
type Kind = (typeof KINDS)[number];
const LIMIT = 10;

function kindOf(type: string): Kind {
  const t = type.toLowerCase();
  if (t.includes("embed")) return "Embedding";
  if (t.includes("image")) return "Image";
  if (t.includes("video")) return "Video";
  if (/speech|audio|transcri|tts|voice|realtime/.test(t)) return "Audio";
  if (t.includes("language") || t.includes("text") || t === "chat") return "Text";
  return "Other";
}

function providerName(key: string): string {
  return PROVIDER_NAMES[key] ?? key.replace(/(^|-)\w/g, (s) => s.toUpperCase());
}

/**
 * Search + type pills + provider groups (Thinketh Models.dc.html). Provider
 * marks arrive as SVG path data from the server so `simple-icons` never ships
 * to the browser.
 */
export function ModelsCatalog({ models, iconPaths }: { models: readonly CatalogItem[]; iconPaths: Readonly<Record<string, string>> }) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState<"All" | Kind>("All");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const all = useMemo(
    () => models.map((m) => ({ ...m, kind: kindOf(m.type), provider: m.id.split("/")[0] ?? m.id })),
    [models],
  );
  const kinds = useMemo(() => ["All" as const, ...KINDS.filter((k) => all.some((m) => m.kind === k))], [all]);

  const q = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const by = new Map<string, { key: string; name: string; models: typeof all }>();
    for (const m of all) {
      const pname = providerName(m.provider);
      if (type !== "All" && m.kind !== type) continue;
      if (q && !(m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || pname.toLowerCase().includes(q))) continue;
      const group = by.get(m.provider) ?? { key: m.provider, name: pname, models: [] };
      group.models.push(m);
      by.set(m.provider, group);
    }
    const rank = (k: string) => {
      const i = LEAD.indexOf(k);
      return i < 0 ? 99 : i;
    };
    return [...by.values()].sort(
      (a, b) => rank(a.key) - rank(b.key) || b.models.length - a.models.length || a.name.localeCompare(b.name),
    );
  }, [all, type, q]);

  return (
    <>
      <div className="th-models-bar">
        <label className="th-models-search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#6f6857" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search models or providers" aria-label="Search models" />
        </label>
        <div className="th-models-types" role="group" aria-label="Model type">
          {kinds.map((k) => (
            <button key={k} type="button" aria-pressed={k === type} onClick={() => setType(k)}>
              {k}
            </button>
          ))}
        </div>
      </div>

      {groups.length === 0 ? <p className="th-models-empty">No models match that search.</p> : null}

      {groups.map((g) => {
        const expanded = !!open[g.key] || !!q;
        const extra = g.models.length - LIMIT;
        const shown = expanded ? g.models : g.models.slice(0, LIMIT);
        const iconPath = iconPaths[g.key];
        return (
          <div key={g.key} className="th-models-group">
            <div className="th-models-provider">
              {iconPath ? (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="#8a8270" aria-hidden="true" className="th-models-logo">
                  <path d={iconPath} />
                </svg>
              ) : (
                <span aria-hidden="true" className="th-models-initial">
                  {g.name[0]?.toUpperCase()}
                </span>
              )}
              <div>
                <div className="th-models-pname">{g.name}</div>
                <div className="th-models-count">
                  {g.models.length} {g.models.length === 1 ? "model" : "models"}
                </div>
              </div>
            </div>
            <div className="th-models-list">
              {shown.map((m) => (
                <span key={m.id} title={m.id} className="th-models-chip">
                  <span className="th-models-name">{m.name}</span>
                  <span className="th-models-kind">{m.kind}</span>
                </span>
              ))}
              {extra > 0 && !q ? (
                <button type="button" className="th-models-more" onClick={() => setOpen((s) => ({ ...s, [g.key]: !s[g.key] }))}>
                  {expanded ? "Show fewer" : `+ ${extra} more`}
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </>
  );
}
