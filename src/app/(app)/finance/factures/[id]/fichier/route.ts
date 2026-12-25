import { nomSur } from "@/lib/files/nom-fichier";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { PennylaneError } from "@/lib/pennylane/client";
import { invoiceFile } from "@/lib/services/finance/invoice-detail";
import { contentDisposition } from "@/lib/purchasing/order-pdf-link";

/**
 * Fichier d'une facture Pennylane (v0.540), servi par ALTAIR : relu chez Pennylane à chaque ouverture (lien valable
 * 30 minutes), affiché dans la page de la facture ; « ?dl=1 » : téléchargé.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "finance.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Facture introuvable", { status: 404 });
  let out;
  try {
    out = await invoiceFile(s.ctx, id);
  } catch (e) {
    if (e instanceof PennylaneError) return new Response(e.message, { status: 502 });
    throw e;
  }
  if (!out) return new Response("Fichier de la facture indisponible chez Pennylane.", { status: 404 });
  const dl = new URL(req.url).searchParams.get("dl") === "1";
  return new Response(Buffer.from(out.bytes), {
    headers: {
      "Content-Type": out.type,
      "Content-Disposition": contentDisposition(
        dl ? "attachment" : "inline",
        nomSur(out.fileName, out.type, "facture"),
      ),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
