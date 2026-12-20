/**
 * Thinketh site footer (ThinkethFooter.dc.html). Server component — no JS.
 */
import Image from "next/image";
import Link from "next/link";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import type { PricingMode } from "@/lib/domain/platform/pricing-mode";
import { CONTACT_EMAIL, GITHUB_URL, pricingLink, type PlatformPage } from "./links";

function FooterLink({ href, here, children }: { href: string; here?: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} aria-current={here ? "page" : undefined}>
      {children}
    </Link>
  );
}

export function ThinkethFooter({ pricingMode, current }: { pricingMode: PricingMode; current: PlatformPage }) {
  const pricing = pricingLink(pricingMode);
  return (
    <footer className="th-footer">
      <div className="th-footer-grid">
        <div>
          <Link href="/" aria-label="Thinketh home" className="th-footer-brand">
            <Image src={tree} alt="" aria-hidden="true" width={25} height={25} />
            <span>thinketh</span>
          </Link>
          <p className="th-footer-tag">An AI-native notes system for the growing mind.</p>
        </div>
        <div>
          <div className="th-footer-head">Product</div>
          <div className="th-footer-links">
            <FooterLink href="/#connect">Connect your AI</FooterLink>
            <FooterLink href="/#assistant">The assistant</FooterLink>
            <FooterLink href="/#charters">Charters</FooterLink>
            <FooterLink href="/models" here={current === "models"}>
              Supported models
            </FooterLink>
            <FooterLink href="/#publish">Publishing</FooterLink>
            <FooterLink href={pricing.href} here={current === "pricing"}>
              {pricing.label}
            </FooterLink>
          </div>
        </div>
        <div>
          <div className="th-footer-head">Learn</div>
          <div className="th-footer-links">
            <FooterLink href="/about" here={current === "about"}>
              About
            </FooterLink>
            <FooterLink href="/as-a-man-thinketh" here={current === "book"}>
              <i>As a Man Thinketh</i>, 1903
            </FooterLink>
            <FooterLink href="/docs" here={current === "docs"}>
              Docs &amp; guides
            </FooterLink>
            <a href={GITHUB_URL}>Source code</a>
          </div>
        </div>
        <div>
          <div className="th-footer-head">Help</div>
          <div className="th-footer-links">
            <FooterLink href="/contact" here={current === "contact"}>
              Contact
            </FooterLink>
            <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </div>
        </div>
      </div>
      <div className="th-footer-base">
        <span>thinketh.is — © {new Date().getFullYear()}</span>
        <nav aria-label="Legal">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/sign-in">Sign in</Link>
        </nav>
      </div>
    </footer>
  );
}
