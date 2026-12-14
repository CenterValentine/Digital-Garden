"use client";

/**
 * Thinketh site nav — the handoff's "Horizon" variant (ThinkethNav.dc.html).
 *
 * The wide/narrow switch is CSS (`@media (max-width: 860px)` in thinketh.css),
 * not matchMedia, so the server HTML is already right and nothing jumps on
 * hydration. JS only owns the Product panel and the mobile sheet.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import type { PricingMode } from "@/lib/domain/platform/pricing-mode";
import { PRODUCT_ITEMS, pricingLink, primaryCta, type PlatformPage } from "./links";

const PRODUCT_CLOSE_DELAY_MS = 140;

export function ThinkethNav({ pricingMode, current }: { pricingMode: PricingMode; current: PlatformPage }) {
  const [productOpen, setProductOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }, []);
  const openProduct = useCallback(() => {
    clearCloseTimer();
    setProductOpen(true);
  }, [clearCloseTimer]);
  const closeProductSoon = useCallback(() => {
    clearCloseTimer();
    closeTimer.current = setTimeout(() => setProductOpen(false), PRODUCT_CLOSE_DELAY_MS);
  }, [clearCloseTimer]);
  const shutProduct = useCallback(() => {
    clearCloseTimer();
    setProductOpen(false);
  }, [clearCloseTimer]);

  // Escape closes both the Product panel and the sheet.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setProductOpen(false);
      setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The open sheet locks page scroll; widening past the breakpoint closes it.
  useEffect(() => {
    if (!menuOpen) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    const wide = window.matchMedia("(min-width: 861px)");
    const onWide = () => {
      if (wide.matches) setMenuOpen(false);
    };
    wide.addEventListener("change", onWide);
    return () => {
      root.style.overflow = previous;
      wide.removeEventListener("change", onWide);
    };
  }, [menuOpen]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  const pricing = pricingLink(pricingMode);
  const cta = primaryCta(pricingMode);
  const closeMenu = () => setMenuOpen(false);

  return (
    <>
      <nav aria-label="Main" className="th-nav">
        <Link href="/" aria-label="Thinketh home" className="th-nav-logo">
          <span aria-hidden="true" className="th-nav-line" data-nav-line="" />
          <Image src={tree} alt="" aria-hidden="true" className="th-nav-tree" width={78} height={78} priority data-thread-home="" />
          <span className="th-nav-name">
            <span className="th-wordmark">thinketh</span>
            <span className="th-tagline">Digital knowledge garden</span>
          </span>
        </Link>

        <div className="th-nav-links">
          <div className="th-product" onMouseEnter={openProduct} onMouseLeave={closeProductSoon}>
            <button
              type="button"
              className="th-nav-link"
              aria-expanded={productOpen}
              aria-haspopup="true"
              onClick={() => {
                clearCloseTimer();
                setProductOpen((open) => !open);
              }}
            >
              Product
              <svg className="th-nav-caret" width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
                <path d="M2 3.5l3 3 3-3" />
              </svg>
            </button>
            {productOpen && (
              <div className="th-product-pop">
                <div className="th-product-panel">
                  {PRODUCT_ITEMS.map((item) => (
                    <Link key={item.title} href={item.href} className="th-product-item" onClick={shutProduct}>
                      <span className="th-product-title">{item.title}</span>
                      <span className="th-product-line">{item.line}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
          <Link href="/about" className="th-nav-link" aria-current={current === "about" ? "page" : undefined}>
            How it works
          </Link>
          <Link href={pricing.href} className="th-nav-link" aria-current={current === "pricing" ? "page" : undefined}>
            {pricing.label}
          </Link>
        </div>

        <div className="th-nav-right">
          <Link href="/sign-in" className="th-signin">
            Sign in
          </Link>
          <Link href={cta.href} className="th-nav-cta">
            {cta.label}
          </Link>
          <button
            type="button"
            className="th-menu-btn"
            aria-expanded={menuOpen}
            aria-label="Menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
              <path d={menuOpen ? "M4 4l12 12M16 4L4 16" : "M3 6h14M3 10h14M3 14h14"} />
            </svg>
          </button>
        </div>
      </nav>

      {menuOpen && (
        <div role="dialog" aria-label="Menu" className="th-sheet">
          <div className="th-sheet-head">Product</div>
          {PRODUCT_ITEMS.map((item) => (
            <Link key={item.title} href={item.href} className="th-sheet-item" onClick={closeMenu}>
              <span className="th-product-title">{item.title}</span>
              <span className="th-product-line">{item.line}</span>
            </Link>
          ))}
          <div className="th-sheet-rows">
            <Link href="/about" onClick={closeMenu}>
              How it works
            </Link>
            <Link href={pricing.href} onClick={closeMenu}>
              {pricing.label}
            </Link>
            <Link href="/sign-in">Sign in</Link>
          </div>
          <Link href={cta.href} className="th-sheet-cta" onClick={closeMenu}>
            {cta.label}
          </Link>
        </div>
      )}
    </>
  );
}
