import { routeSession } from "@/lib/auth/session";
import { isolationProbeEnabled, isolationState } from "@/lib/db/isolation-check";
import { tenantDiagnostic } from "@/lib/db/tenant";

export const dynamic = "force-dynamic";

/**
 * Sonde des parcours e2e (ARC-07, v0.619) : rôle PostgreSQL et organisation vus par une vraie requête du serveur construit.
 * Introuvable (404) hors des parcours e2e de la CI (ALTAIR_ENV=test et ALTAIR_E2E_DIAG=1).
 */
export async function GET() {
  if (!isolationProbeEnabled()) return new Response(null, { status: 404 });
  const s = await routeSession();
  if (!s?.ctx) return new Response(null, { status: 401 });
  const [a, b] = await Promise.all([isolationState(), isolationState()]);
  return Response.json(
    { expectedOrg: s.ctx.organizationId, connections: [a, b], ...tenantDiagnostic() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
