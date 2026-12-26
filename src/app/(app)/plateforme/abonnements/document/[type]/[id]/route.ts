import { routeSession } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { adminInvoice, adminMandate } from "@/lib/services/billing/billing-admin";
import { invoiceResponse, isId, mandateResponse, plainResponse } from "@/lib/web/billing-pdf";

/** Facture ou document signé d'un membre, pour le fondateur. */
export async function GET(_req: Request, { params }: { params: Promise<{ type: string; id: string }> }) {
  const s = await routeSession();
  if (!s || !(await isPlatformAdmin(s.user.id))) return plainResponse("Introuvable.", 404);
  const { type, id } = await params;
  if (!isId(id)) return plainResponse("Introuvable.", 404);
  if (type === "facture") {
    const i = await adminInvoice(s.user.id, id);
    if (i) return invoiceResponse(i, i.mandateId ? await adminMandate(s.user.id, i.mandateId) : null);
  }
  if (type === "mandat") {
    const m = await adminMandate(s.user.id, id);
    if (m) return mandateResponse(m);
  }
  return plainResponse("Introuvable.", 404);
}
