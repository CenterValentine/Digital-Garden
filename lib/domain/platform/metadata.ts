import type { Metadata } from "next";

/**
 * Metadata for a thinketh.is page. Titles are absolute ("About · thinketh"),
 * so they never pick up the root layout's template.
 */
export function platformMetadata({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  path: string;
}): Metadata {
  const fullTitle = title === "thinketh" ? title : `${title} · thinketh`;
  return {
    title: { absolute: fullTitle },
    description,
    alternates: { canonical: `https://thinketh.is${path}` },
    openGraph: {
      title: fullTitle,
      description,
      url: `https://thinketh.is${path}`,
      siteName: "thinketh",
      type: "website",
      images: [{ url: "/images/thinketh/logo-tree-night-cut.png", width: 790, height: 800, alt: "The thinketh tree" }],
    },
    twitter: { card: "summary", title: fullTitle, description },
  };
}
