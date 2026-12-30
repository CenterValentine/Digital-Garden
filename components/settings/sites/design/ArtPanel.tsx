"use client";

/** The site's logo, and what sits behind the page. */

import { useRef, useState } from "react";
import { Trash2, Upload } from "lucide-react";
import { fieldCls, errorCls, helpCls, labelCls } from "@/extensions/publishing/components/form-styles";
import {
  LAYER_ATTACH,
  LIMITS,
  type LayerAttach,
  type SiteBrand,
  type ThemeContent,
  type ThemeLayer,
} from "@/lib/domain/publishing/themes/contract";
import { errorText, themeApi, type ThemeImage } from "./client";
import { groupTitle, iconBtn, smallBtn } from "./controls";

const ACCEPT = "image/svg+xml,image/png,image/jpeg,image/webp,image/avif,image/gif";
const GRADIENT = "linear-gradient(180deg, rgba(201, 162, 39, 0.16), transparent 55%)";

/** Pick one of the site's pictures, or add a new one. */
function PictureField({
  label,
  value,
  images,
  onAdd,
  onChange,
}: {
  label: string;
  value: string | null | undefined;
  images: ThemeImage[];
  onAdd: (file: File) => Promise<ThemeImage | null>;
  onChange: (id: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const picture = images.find((image) => image.id === value);
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-12 flex-none items-center justify-center overflow-hidden rounded border border-(--edge) surface-base">
          {picture ? (
            // eslint-disable-next-line @next/next/no-img-element -- the site's own picture, at its real address
            <img src={picture.url} alt="" className="max-h-full max-w-full" />
          ) : null}
        </span>
        <select
          aria-label={label}
          className={`${fieldCls} min-w-0 flex-1 py-1.5`}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value || null)}
        >
          <option value="">None</option>
          {images.map((image, i) => (
            <option key={image.id} value={image.id}>
              Picture {images.length - i}
              {image.width ? ` (${image.width}×${image.height})` : ""}
            </option>
          ))}
        </select>
        <button type="button" className={smallBtn} onClick={() => input.current?.click()}>
          <Upload className="h-3.5 w-3.5" aria-hidden />
          Upload
        </button>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="hidden"
          aria-label={`Upload: ${label}`}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            const added = await onAdd(file);
            if (added) onChange(added.id);
          }}
        />
      </div>
    </div>
  );
}

export function ArtPanel({
  tenantId,
  content,
  siteBrand,
  images,
  onImages,
  onChange,
}: {
  tenantId: string;
  content: ThemeContent;
  siteBrand: SiteBrand;
  images: ThemeImage[];
  onImages: (images: ThemeImage[]) => void;
  onChange: (next: ThemeContent) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const brand = { ...siteBrand, ...content.brand };

  const add = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.set("tenantId", tenantId);
      form.set("file", file);
      const image = await themeApi<ThemeImage>("/images", { form });
      onImages([image, ...images.filter((other) => other.id !== image.id)]);
      return image;
    } catch (err) {
      setError(errorText(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const setLayers = (layers: ThemeLayer[]) => onChange({ ...content, layers });
  const setLayer = (index: number, patch: Partial<ThemeLayer>) =>
    setLayers(content.layers.map((layer, i) => (i === index ? { ...layer, ...patch } : layer)));
  const addLayer = (patch: Partial<ThemeLayer>) =>
    setLayers([
      ...content.layers,
      { mode: "both", attach: "fixed", fit: "cover", focalX: 50, focalY: 50, opacity: 1, ...patch },
    ]);
  const full = content.layers.length >= LIMITS.layers;

  return (
    <div className="space-y-5">
      {error ? <p role="alert" className={errorCls}>{error}</p> : null}
      {busy ? <p role="status" className={helpCls}>Adding your picture…</p> : null}

      <div className="space-y-3">
        <p className={groupTitle}>Logo</p>
        <PictureField
          label="Logo"
          value={brand.logoLight}
          images={images}
          onAdd={add}
          onChange={(id) => onChange({ ...content, brand: { ...content.brand, logoLight: id } })}
        />
        <PictureField
          label="Logo on dark"
          value={brand.logoDark}
          images={images}
          onAdd={add}
          onChange={(id) => onChange({ ...content, brand: { ...content.brand, logoDark: id } })}
        />
        <p className={helpCls}>The logo belongs to your site, so every theme shows it. SVG or a transparent PNG works best.</p>
      </div>

      <div className="space-y-3">
        <p className={groupTitle}>Background</p>
        {content.layers.map((layer, i) => (
          <fieldset key={i} className="space-y-2 rounded-md border border-(--edge) p-2.5">
            <legend className="px-1 text-xs font-medium text-ink">Layer {i + 1}</legend>
            {layer.gradient !== undefined && !layer.image ? (
              <label className="block">
                <span className={labelCls}>Gradient (CSS)</span>
                <textarea
                  rows={2}
                  className={`${fieldCls} font-mono text-xs`}
                  key={layer.gradient}
                  defaultValue={layer.gradient}
                  maxLength={600}
                  onBlur={(event) => {
                    if (event.target.value !== layer.gradient) setLayer(i, { gradient: event.target.value });
                  }}
                />
              </label>
            ) : (
              <>
                <PictureField label="Picture" value={layer.image} images={images} onAdd={add} onChange={(id) => setLayer(i, { image: id ?? undefined })} />
                <PictureField label="Picture on phones (optional)" value={layer.phoneImage} images={images} onAdd={add} onChange={(id) => setLayer(i, { phoneImage: id ?? undefined })} />
              </>
            )}
            <div className="grid grid-cols-2 gap-2">
              <select aria-label="When it shows" className={fieldCls} value={layer.mode} onChange={(e) => setLayer(i, { mode: e.target.value as ThemeLayer["mode"] })}>
                <option value="both">Light and dark</option>
                <option value="light">Light only</option>
                <option value="dark">Dark only</option>
              </select>
              <select aria-label="As the page scrolls" className={fieldCls} value={layer.attach} onChange={(e) => setLayer(i, { attach: e.target.value as LayerAttach })}>
                {(Object.entries(LAYER_ATTACH) as [LayerAttach, string][]).map(([id, label]) => (
                  <option key={id} value={id}>{label}</option>
                ))}
              </select>
              <select aria-label="Size" className={fieldCls} value={layer.fit} onChange={(e) => setLayer(i, { fit: e.target.value as ThemeLayer["fit"] })}>
                <option value="cover">Fill the page</option>
                <option value="contain">Fit inside</option>
                <option value="auto">Its own size</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-ink-muted">
                Strength
                <input type="range" min={0} max={1} step={0.05} value={layer.opacity} className="min-w-0 flex-1 accent-(--color-primary)" onChange={(e) => setLayer(i, { opacity: Number(e.target.value) })} />
              </label>
            </div>
            <button type="button" className={iconBtn} aria-label={`Remove layer ${i + 1}`} onClick={() => setLayers(content.layers.filter((_, j) => j !== i))}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </button>
          </fieldset>
        ))}
        <div className="flex gap-2">
          <button type="button" className={smallBtn} disabled={full} onClick={() => addLayer({})}>Add a picture</button>
          <button type="button" className={smallBtn} disabled={full} onClick={() => addLayer({ gradient: GRADIENT })}>Add a gradient</button>
        </div>
        <p className={helpCls}>Up to {LIMITS.layers} layers sit behind the page. The first is furthest back.</p>
      </div>
    </div>
  );
}
