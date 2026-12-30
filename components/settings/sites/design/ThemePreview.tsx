"use client";

/**
 * The real site, in the draft's design, scaled to fit. It is the same page the
 * preview link opens, so what you see here is what a visitor would get.
 */

import { useCallback, useEffect, useRef, useState } from "react";

export const DEVICES = { desktop: 1200, tablet: 768, phone: 390 } as const;
export type Device = keyof typeof DEVICES;

export function ThemePreview({
  src,
  navigation,
  device,
  mode,
  version,
  onNavigate,
}: {
  /** The page to show. */
  src: string;
  /** Goes up each time the preview is sent somewhere. */
  navigation: number;
  device: Device;
  mode: "light" | "dark";
  /** Goes up each time the draft is saved, to load it again. */
  version: number;
  onNavigate: (pathname: string, search: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const paint = useCallback(() => {
    const root = frame.current?.contentDocument?.documentElement;
    if (!root) return;
    root.classList.toggle("dark", mode === "dark");
    root.setAttribute("data-theme", mode);
  }, [mode]);
  useEffect(paint, [paint]);

  useEffect(() => {
    // Reload in place, so the page and the scroll position stay.
    if (version > 0) frame.current?.contentWindow?.location.reload();
  }, [version]);

  const width = DEVICES[device];
  const scale = size.width ? Math.min(1, size.width / width) : 1;

  return (
    <div ref={box} className="relative min-h-0 flex-1 overflow-hidden surface-base">
      {size.width > 0 ? (
        <iframe
          // A new one each time, so it goes there even after clicking around inside.
          key={navigation}
          ref={frame}
          src={src}
          title="Your site with this theme"
          className="absolute top-0 origin-top-left border-0"
          style={{
            width,
            height: size.height / scale,
            left: Math.max(0, (size.width - width * scale) / 2),
            transform: `scale(${scale})`,
          }}
          onLoad={() => {
            paint();
            const at = frame.current?.contentWindow?.location;
            if (at) onNavigate(at.pathname, at.search);
          }}
        />
      ) : null}
    </div>
  );
}
