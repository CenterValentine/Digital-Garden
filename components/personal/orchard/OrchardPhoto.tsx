"use client";

/**
 * OrchardPhoto — a photo slot. Renders the photo once ORCHARD_PHOTOS[id].src
 * is set; until then, a placeholder that shows the shot brief (what to shoot,
 * and when), so the page doubles as its own shot list.
 */

import Image from "next/image";
import {
  ORCHARD_PHOTOS,
  type OrchardPhoto as PhotoEntry,
  type PhotoId,
} from "./orchard-data";

const SIZES: Record<PhotoEntry["aspect"], string> = {
  wide: "(max-width: 860px) 100vw, 860px",
  square: "(max-width: 640px) 100vw, 280px",
  tall: "(max-width: 640px) 100vw, 360px",
};

export function OrchardPhoto({
  id,
  caption,
  className,
}: {
  id: PhotoId;
  caption?: string;
  className?: string;
}) {
  const photo: PhotoEntry = ORCHARD_PHOTOS[id];
  const frame = `orc-photo orc-photo--${photo.aspect}${className ? ` ${className}` : ""}`;

  if (photo.src) {
    return (
      <figure className={frame}>
        <div className="orc-photo-img">
          <Image src={photo.src} alt={photo.alt} fill sizes={SIZES[photo.aspect]} />
        </div>
        {caption && <figcaption className="orc-photo-cap">{caption}</figcaption>}
      </figure>
    );
  }

  return (
    <figure className={`${frame} is-empty`} aria-label={`Photo to come: ${photo.alt}`}>
      <div className="orc-photo-img">
        <span className="orc-photo-id">Photo · {id}</span>
        <span className="orc-photo-brief">{photo.brief}</span>
        <span className="orc-photo-when">{photo.when}</span>
      </div>
      {caption && <figcaption className="orc-photo-cap">{caption}</figcaption>}
    </figure>
  );
}
