import { pool } from "@/lib/db/client";

export const dynamic = "force-dynamic";

/** Sonde de santé : application + base de données. Ne divulgue aucune information interne. */
export async function GET() {
  try {
    await pool.query("SELECT 1");
    return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ status: "degraded" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
