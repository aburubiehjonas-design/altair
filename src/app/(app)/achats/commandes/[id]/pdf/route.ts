import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { orderPdf } from "@/lib/services/purchasing/orders";
import { contentDisposition } from "@/lib/purchasing/order-pdf-link";

/** Bon de commande en PDF (v0.216), le même que celui joint à l'e-mail du fournisseur ; « ?dl=1 » : téléchargé sous « BC-…-Fournisseur-date.pdf » (v0.441). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "purchases.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Commande introuvable", { status: 404 });
  const out = await orderPdf(s.ctx, id, s.org?.name ?? "ALTAIR");
  if (!out) return new Response("Commande introuvable", { status: 404 });
  const dl = new URL(req.url).searchParams.get("dl") === "1";
  await logGeneratedDownload(s.ctx, {
    permission: "purchases.view",
    source: "generated_report",
    fileName: out.fileName,
    disposition: dl ? "attachment" : "inline",
    bytes: out.bytes,
    ip: requestIp(req),
  });
  return new Response(Buffer.from(out.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": contentDisposition(dl ? "attachment" : "inline", out.fileName),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
