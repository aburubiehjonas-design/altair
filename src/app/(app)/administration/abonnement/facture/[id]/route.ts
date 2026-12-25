import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { canSubscribe, memberInvoice, memberMandate } from "@/lib/services/billing/subscription";
import { invoiceResponse, isId, plainResponse } from "@/lib/web/billing-pdf";

/** Facture ou avoir en PDF, pour le propriétaire du compte ; ouverte aussi quand l'accès est fermé. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession({ arret: true });
  if (!s?.ctx) return plainResponse("Non authentifié", 401);
  if (!hasPermission(s.ctx, "structure.manage") || !canSubscribe(s.ctx)) return plainResponse("Accès refusé", 403);
  const { id } = await params;
  const i = isId(id) ? await memberInvoice(s.ctx, id) : null;
  if (!i) return plainResponse("Facture introuvable.", 404);
  return invoiceResponse(i, i.mandateId ? await memberMandate(s.ctx, i.mandateId) : null);
}
