import { withTenant } from "@/lib/db/tenant";
import { contentDisposition, readOrderPdfToken } from "@/lib/purchasing/order-pdf-link";
import { orderPdf } from "@/lib/services/purchasing/orders-envoi";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { getOrganization } from "@/lib/services/account/structure";
import { requestIp } from "@/lib/web/request-ip";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";

const text = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });

/**
 * Bon de commande ouvert dans le navigateur du téléphone depuis une application des stores (v0.441) : ce navigateur n'a
 * pas la session de l'application. Le jeton signé (10 minutes, src/lib/purchasing/order-pdf-link.ts) fixe l'organisation,
 * la commande et le périmètre d'établissements de la personne ; il ne donne que la lecture de ce bon.
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const p = readOrderPdfToken((await params).token);
  if (!p) return text("Lien expiré : appuyez de nouveau sur « Télécharger le bon de commande » dans ALTAIR.", 410);
  const ctx: AccessContext = {
    userId: p.user,
    organizationId: p.org,
    role: "viewer",
    permissions: new Set(["purchases.view"]),
    establishmentIds: p.est,
  };
  return withTenant(p.org, async () => {
    // Hors du périmètre de la personne (établissement retiré depuis) : même réponse qu'une commande inconnue.
    const out = await orderPdf(ctx, p.order, (await getOrganization(ctx))?.name ?? "ALTAIR").catch((e) => {
      if (e instanceof PermissionDeniedError) return null;
      throw e;
    });
    if (!out) return text("Commande introuvable.", 404);
    await logGeneratedDownload(ctx, {
      permission: "purchases.view",
      source: "generated_report",
      fileName: out.fileName,
      disposition: "attachment",
      bytes: out.bytes,
      ip: requestIp(req),
    });
    return new Response(Buffer.from(out.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition("attachment", out.fileName),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex",
      },
    });
  });
}
