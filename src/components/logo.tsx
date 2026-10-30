/* eslint-disable @next/next/no-img-element */
import { BRANDS, GROUP, type Brand } from "@/lib/brand";

/**
 * The logos are SVGs exported from the supplied artwork, so they stay crisp at
 * any size. Height is given and width follows, because the three marks have
 * quite different proportions — the EAN swoosh is nearly square, the Avemel
 * wordmarks are wide.
 *
 * Plain <img> rather than next/image: these are small vector files with no
 * resizing to do, and it keeps them usable in any context without config.
 */

export function GroupLogo({ height = 48, className = "" }: { height?: number; className?: string }) {
  return (
    <img
      src={GROUP.logo}
      alt={GROUP.name}
      style={{ height }}
      className={`w-auto ${className}`}
    />
  );
}

export function BrandLogo({
  brand,
  height = 44,
  className = "",
}: {
  brand: Brand;
  height?: number;
  className?: string;
}) {
  return (
    <img
      src={brand.logo}
      alt={brand.name}
      style={{ height }}
      className={`w-auto ${className}`}
    />
  );
}

/** Looks a brand up by division code and renders it, or renders nothing. */
export function DivisionLogo({ code, height = 32 }: { code: string | null; height?: number }) {
  const brand = BRANDS.find((b) => b.code === code?.toUpperCase());
  if (!brand) return null;
  return <BrandLogo brand={brand} height={height} />;
}
