"use client";

/**
 * The path, typed. The same choice as the Location map: each updates the
 * other. Says what is in the way, or what will be created, and offers a fix.
 */

import { useId, useState } from "react";
import { cn } from "@/lib/core/utils";
import { absoluteAddress, displayAddress } from "../../lib/client-api";
import {
  newSectionTitles,
  readTypedPath,
  siteForLink,
  withFreeName,
  type LocationPlan,
  type PlacedThing,
  type Placement,
} from "../../lib/location";
import type { SiteMapSite } from "../../lib/site-map";
import { tidyPath } from "../../lib/slug";
import { errorCls, fieldCls, helpCls, labelCls, linkBtn } from "../form-styles";

interface PathFieldProps {
  /** Sites a pasted link may point to. */
  sites: readonly SiteMapSite[];
  site: SiteMapSite;
  placement: Placement;
  plan: LocationPlan;
  thing: PlacedThing;
  /** Name for the last new section, when the form asks for one. */
  sectionTitle?: string;
  /** Typed, or fixed with one of the buttons. */
  onChange: (placement: Placement) => void;
  /** Replaces the usual messages under the field. */
  children?: React.ReactNode;
}

export function PathField(props: PathFieldProps) {
  const { site, placement, plan, thing, onChange } = props;
  const id = useId();
  // Exactly what was typed, while typing: "/writing/" must not lose its slash.
  const [typed, setTyped] = useState<string | null>(null);

  const change = (next: Placement) => {
    setTyped(null);
    onChange(next);
  };
  const created = newSectionTitles(plan.add, props.sectionTitle).map((t) => `“${t}”`);
  const { similar, free } = plan;

  return (
    <div>
      <label htmlFor={id} className={labelCls}>
        Path
      </label>
      <input
        id={id}
        className={cn(fieldCls, "font-mono")}
        value={typed ?? plan.path}
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        aria-invalid={Boolean(plan.error)}
        aria-describedby={`${id}-help`}
        onChange={(e) => {
          const target = siteForLink(props.sites, e.target.value) ?? site;
          setTyped(tidyPath(e.target.value));
          onChange(readTypedPath(target, e.target.value, thing));
        }}
        onBlur={() => setTyped(null)}
      />
      <div id={`${id}-help`} aria-live="polite" className="space-y-1">
        {props.children ?? (
          <>
            {plan.error ? (
              <p className={errorCls}>{plan.error}</p>
            ) : similar ? (
              <p className={helpCls}>
                /{plan.add[0]} would be a new section. You already have {similar.title} at /{similar.slug}.
              </p>
            ) : created.length > 0 ? (
              <p className={helpCls}>This also creates {created.join(" and ")}.</p>
            ) : (
              <p className={helpCls}>Pick a location, or type it here.</p>
            )}
            {(similar || free) && (
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                {similar && (
                  <button
                    type="button"
                    className={linkBtn}
                    onClick={() =>
                      change({ ...placement, parentId: similar.id, add: placement.add.slice(1) })
                    }
                  >
                    Use {similar.title} (/{similar.slug})
                  </button>
                )}
                {free && (
                  <button type="button" className={linkBtn} onClick={() => change(withFreeName(placement, free))}>
                    Use /{free} instead
                  </button>
                )}
              </p>
            )}
          </>
        )}
      </div>
      <p className="mt-2 break-all font-mono text-xs text-ink-muted">
        {displayAddress(absoluteAddress(`${site.publicUrl ?? ""}${plan.path}`))}
      </p>
    </div>
  );
}
