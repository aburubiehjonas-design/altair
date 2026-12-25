import { routeSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { readDeliveryNoteFile } from "@/lib/services/purchasing/supplier-control";
import { pdfPagePhoto } from "@/lib/pdf-engine/page-photo";
import { fileFailure } from "@/lib/http/file-failure";

/** Photo ou PDF d'un bon de livraison lu (?scan=<id>) ; `&page=2` : cette page du PDF en image, pour la voir dans l'application. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "purchases.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  try {
    const q = new URL(req.url).searchParams;
    let f = await readDeliveryNoteFile(s.ctx, id, q.get("scan") ?? "");
    const page = q.get("page");
    if (f?.mime === "application/pdf" && page !== null) {
      const bytes = /^\d{1,2}$/.test(page) && Number(page) > 0 ? await pdfPagePhoto(f.bytes, Number(page)) : null;
      f = bytes && { bytes: new Uint8Array(bytes), mime: "image/jpeg" };
    }
    if (!f) return new Response("Introuvable", { status: 404 });
    return new Response(new Uint8Array(f.bytes), {
      headers: {
        "Content-Type": f.mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    return fileFailure(error, "achats/commandes/bon-de-livraison", "Introuvable");
  }
}
