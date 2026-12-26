"use client";

import { useEffect, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { ChatVendor } from "@/lib/domain/chat-provenance/identity-pure";
import "./chat-provenance.css";

interface ChatProvenancePanelProps {
  menuRef: RefObject<HTMLDivElement | null>;
  menuStyle: CSSProperties | undefined;
  vendor: ChatVendor;
  children: ReactNode;
}

/**
 * The floating surface under the chip's menu and the toolbar mark's popover.
 *
 * Portalled to the body for the same reason every menu in this app is: the
 * toolbar scrolls sideways (`overflow-x-auto`) and the breadcrumb clips
 * (`overflow-hidden`), and either would cut a menu that stayed inside them. The
 * vendor class travels with the portal because the mark colors are scoped to it.
 *
 * Only mounted while open, so the effect below runs once per opening: it puts
 * keyboard focus on the first action, the way the toolbar's Copy menu does, so
 * the menu is usable without a mouse.
 */
export function ChatProvenancePanel({ menuRef, menuStyle, vendor, children }: ChatProvenancePanelProps) {
  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"], button')?.focus();
  }, [menuRef]);

  if (!menuStyle) return null;
  return createPortal(
    <div ref={menuRef} style={menuStyle} className={`dg-chat-panel dg-chat-v-${vendor} z-[130]`}>
      {children}
    </div>,
    document.body,
  );
}
