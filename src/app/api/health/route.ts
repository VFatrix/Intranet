import { NextResponse } from "next/server";
import { db } from "@/lib/db";

/**
 * Liveness check for the container and the reverse proxy. It touches the
 * database rather than just returning 200, so a server that is up but cannot
 * reach its own data is reported as unhealthy instead of quietly failing.
 */
export async function GET() {
  try {
    const row = db().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number };
    return NextResponse.json({ ok: true, staff: row.n }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
