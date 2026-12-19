import { coreChecks } from "@/lib/services/platform/supervision";
import { logged } from "@/lib/fallback";

export const dynamic = "force-dynamic";

/**
 * Sonde de santé : application, base de données et migrations (toutes celles de l'image appliquées en base, ADR-185).
 * Utilisée par Docker, par le déploiement (la version reste l'ancienne si la sonde échoue) et par une surveillance
 * extérieure. Ne divulgue aucune information interne : seulement « ok » ou « degraded ».
 */
export async function GET() {
  const checks = await coreChecks().catch(logged("api/health", null));
  const ok = !!checks && !checks.some((c) => c.status === "panne");
  return Response.json(
    { status: ok ? "ok" : "degraded" },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
