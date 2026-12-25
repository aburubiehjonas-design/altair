import { routeSession } from "@/lib/auth/session";
import { isPlatformAdmin, PlatformActionError } from "@/lib/services/platform/platform";
import { batchXml } from "@/lib/services/billing/collections";
import { requestIp } from "@/lib/web/request-ip";
import { plainResponse } from "@/lib/web/billing-pdf";

/** Fichier de prélèvements SEPA (pain.008), réservé au fondateur ; chaque téléchargement est tracé. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s || !(await isPlatformAdmin(s.user.id))) return plainResponse("Introuvable.", 404);
  try {
    const f = await batchXml(s.user.id, (await params).id, { ip: requestIp(req) });
    return new Response(f.xml, {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="${f.name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof PlatformActionError) return plainResponse(e.message, 409);
    throw e;
  }
}
