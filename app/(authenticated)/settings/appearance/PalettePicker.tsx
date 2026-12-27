/**
 * The look: which palette is applied, and for a family with accents (Thinketh), which accent.
 *
 * Two radio groups from the same component the Theme section uses, so keyboard and screen
 * reader behavior is the shared one. Choosing a family selects its first palette; choosing an
 * accent selects that palette. The accent swatches show each accent's own color for the mode in
 * effect (the same accent is darker on paper than on the dark ground), and are data, not themed
 * classes: they must look the same in every palette.
 */

"use client";

import { RadioCardGroup, type RadioCardOption } from "@/components/settings/ui";
import { PALETTE_FAMILIES, getPaletteFamily } from "@/lib/design/palettes";
import { usePalettePreference, useResolvedTheme } from "@/lib/features/theme";

export function PalettePicker({ onSelect }: { onSelect: (paletteId: string) => void }) {
  const current = usePalettePreference();
  const resolved = useResolvedTheme();
  const family = getPaletteFamily(current);

  const familyOptions: RadioCardOption<string>[] = PALETTE_FAMILIES.map((f) => ({
    value: f.id,
    title: f.label,
    description: f.description,
  }));

  const accentOptions: RadioCardOption<string>[] = family.palettes.flatMap((p) =>
    p.accent
      ? [
          {
            value: p.id,
            title: p.accent.label,
            description: p.description,
            icon: (
              <span
                aria-hidden
                className="inline-block h-4 w-4 rounded-full"
                style={{ backgroundColor: resolved === "dark" ? p.accent.dark : p.accent.light }}
              />
            ),
          },
        ]
      : [],
  );

  return (
    <div className="space-y-4">
      <RadioCardGroup
        aria-label="Look"
        value={family.id}
        onValueChange={(id) => {
          if (id === family.id) return;
          const next = PALETTE_FAMILIES.find((f) => f.id === id);
          if (next) onSelect(next.palettes[0].id);
        }}
        options={familyOptions}
      />
      {accentOptions.length > 1 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Accent</p>
          <RadioCardGroup
            aria-label="Accent"
            value={current}
            onValueChange={(id) => {
              if (id !== current) onSelect(id);
            }}
            options={accentOptions}
            columns={2}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Some screens still use the original colors, so they look the same in every look. They are
        moving over one area at a time.
      </p>
    </div>
  );
}
