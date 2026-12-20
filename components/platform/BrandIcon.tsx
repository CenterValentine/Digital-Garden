/**
 * A brand mark from `simple-icons` (CC0), drawn inline. Replaces the
 * prototype's runtime `api.iconify.design` images: no third-party request,
 * no layout shift. Server-safe; pass only the icons a page uses.
 */
export interface SimpleIconData {
  title: string;
  path: string;
}

export function BrandIcon({
  icon,
  size = 18,
  color = "currentColor",
  className,
}: {
  icon: SimpleIconData;
  size?: number;
  color?: string;
  className?: string;
}) {
  return (
    <svg
      role="img"
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={color}
      className={className}
      style={{ display: "block", flex: "none" }}
    >
      <path d={icon.path} />
    </svg>
  );
}
