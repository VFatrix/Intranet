import { db } from "./db";
import type { OfficeLocation } from "./types";

export interface Fix {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
}

export interface FenceResult {
  location: OfficeLocation | null;
  /** Metres to the nearest active site, or null when no sites are configured. */
  distance: number | null;
  /** True when the fix falls inside that site's radius. */
  inFence: boolean | null;
}

export function officeLocations(includeInactive = false): OfficeLocation[] {
  return db()
    .prepare(`SELECT * FROM office_locations ${includeInactive ? "" : "WHERE active = 1"} ORDER BY name`)
    .all() as OfficeLocation[];
}

/** Great-circle distance in metres between two coordinates. */
export function distanceMetres(a: Fix, b: { latitude: number; longitude: number }): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);

  const h =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/**
 * Match a position against the configured sites, choosing the nearest one.
 *
 * The device's own accuracy figure is added to the site radius before judging,
 * so a staff member standing in the office with a poor GPS lock is not wrongly
 * flagged as off site. Being outside the fence never blocks a clock-in — it is
 * recorded and surfaced to admin, who decide what it means.
 */
export function checkFence(fix: Fix | null): FenceResult {
  if (!fix || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)) {
    return { location: null, distance: null, inFence: null };
  }

  const sites = officeLocations();
  if (sites.length === 0) return { location: null, distance: null, inFence: null };

  let nearest = sites[0];
  let best = distanceMetres(fix, sites[0]);
  for (const site of sites.slice(1)) {
    const d = distanceMetres(fix, site);
    if (d < best) {
      best = d;
      nearest = site;
    }
  }

  const tolerance = Math.min(fix.accuracy ?? 0, 500);
  return { location: nearest, distance: best, inFence: best <= nearest.radius_metres + tolerance };
}

export function formatDistance(metres: number | null): string {
  if (metres === null || metres === undefined) return "—";
  if (metres < 1000) return `${metres} m`;
  return `${(metres / 1000).toFixed(1)} km`;
}
