import { routeSession } from "@/lib/auth/session";
import { isPlatformAdmin, PlatformActionError } from "@/lib/services/platform/platform";
import { invoicesCsv } from "@/lib/services/billing/invoice-export";
import { plainResponse } from "@/lib/web/billing-pdf";
import { requestIp } from "@/lib/web/request-ip";

/** Factures d'ALTAIR d'un mois en CSV, réservées au fondateur ; chaque téléchargement est tracé (C14-165). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s || !(await isPlatformAdmin(s.user.id))) return plainResponse("Introuvable.", 404);
  try {
    const f = await invoicesCsv(s.user.id, new URL(req.url).searchParams.get("mois") ?? "", { ip: requestIp(req) });
    return new Response(f.body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${f.fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PlatformActionError) return plainResponse(e.message, 409);
    throw e;
  }
}
