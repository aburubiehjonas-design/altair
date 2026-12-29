import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { auditEntryDetail } from "@/lib/services/compliance/audit-journal";
import { retourPossible } from "@/lib/services/compliance/journal-retour";

/** Détail d'une ligne du journal, lu à l'ouverture (PERF-22). Droit « audit.view ». */
export async function GET(req: Request) {
  const s = await routeSession({ arret: true });
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const d = await auditEntryDetail(s.ctx, new URL(req.url).searchParams.get("id") ?? "");
    if (!d) return new Response("Introuvable", { status: 404 });
    return Response.json(
      { ...d, retour: retourPossible(s.ctx, d) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
