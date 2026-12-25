import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { canSubscribe, memberMandate } from "@/lib/services/billing/subscription";
import { isId, mandateResponse, plainResponse } from "@/lib/web/billing-pdf";

/** Abonnement et mandat signés, en PDF, pour le propriétaire du compte. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession({ arret: true });
  if (!s?.ctx) return plainResponse("Non authentifié", 401);
  if (!hasPermission(s.ctx, "structure.manage") || !canSubscribe(s.ctx)) return plainResponse("Accès refusé", 403);
  const { id } = await params;
  const m = isId(id) ? await memberMandate(s.ctx, id) : null;
  return m ? mandateResponse(m) : plainResponse("Document introuvable.", 404);
}
