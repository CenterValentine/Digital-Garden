"use client";

/** For those who write CSS and HTML. What isn't safe is left out, and named below. */

import { fieldCls, helpCls, labelCls } from "@/extensions/publishing/components/form-styles";
import { BAND_PARTS, LIMITS, type ThemeContent } from "@/lib/domain/publishing/themes/contract";

const BAND_EXAMPLE = `<div class="masthead">
  <site-logo></site-logo>
  <site-name></site-name>
  <site-links></site-links>
</div>`;

export function CodePanel({ content, onChange }: { content: ThemeContent; onChange: (next: ThemeContent) => void }) {
  const area = (id: string, label: string, value: string, max: number, placeholder: string, set: (next: string) => void) => (
    <div>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <textarea
        id={id}
        rows={8}
        spellCheck={false}
        maxLength={max}
        placeholder={placeholder}
        className={`${fieldCls} font-mono text-xs`}
        // What is typed stays put; it is saved when the box is left.
        defaultValue={value}
        onBlur={(event) => {
          if (event.target.value !== value) set(event.target.value);
        }}
      />
    </div>
  );

  return (
    <div className="space-y-4">
      <p className={helpCls}>The preview updates when you click outside a box.</p>
      {area("theme-css", "CSS", content.css, LIMITS.cssLength, ".pub-title { letter-spacing: -0.02em; }", (css) =>
        onChange({ ...content, css }),
      )}
      {area("theme-band", "Your own top band (HTML)", content.band.html, LIMITS.htmlLength, BAND_EXAMPLE, (html) =>
        onChange({ ...content, band: { ...content.band, html } }),
      )}
      <details className="text-xs text-ink-muted">
        <summary className="cursor-pointer text-ink">What the top band can place</summary>
        <ul className="mt-1 space-y-0.5">
          {Object.entries(BAND_PARTS).map(([name, what]) => (
            <li key={name}>
              <code className="font-mono text-ink">&lt;{name}&gt;</code> {what}
            </li>
          ))}
        </ul>
      </details>
      {area("theme-background", "Behind the page (HTML, SVG, CSS)", content.backgroundHtml, LIMITS.htmlLength, "<svg viewBox=\"0 0 100 100\">…</svg>", (backgroundHtml) =>
        onChange({ ...content, backgroundHtml }),
      )}
      <p className={helpCls}>Scripts, forms and anything loaded from another website are left out.</p>
    </div>
  );
}
