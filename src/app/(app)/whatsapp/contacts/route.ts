import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { fileFailure } from "@/lib/http/file-failure";
import { whatsappContacts } from "@/lib/services/marketing/whatsapp";
import { contactsVcf } from "@/lib/whatsapp/rules";

export const dynamic = "force-dynamic";

/**
 * Contacts d'accord WhatsApp (.vcf) d'un établissement (audit Marketing MK-14, v0.584), à importer dans le téléphone du
 * restaurant : la liste de diffusion de WhatsApp Business n'atteint que les numéros enregistrés. Export journalisé.
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const est = new URL(req.url).searchParams.get("e") ?? "";
  try {
    const rows = await whatsappContacts(s.ctx, est, { exported: true });
    return new Response(contactsVcf(rows), {
      headers: {
        "Content-Type": "text/vcard; charset=utf-8",
        "Content-Disposition": 'attachment; filename="clients-whatsapp.vcf"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    return fileFailure(e, "contacts WhatsApp", "Établissement introuvable");
  }
}
