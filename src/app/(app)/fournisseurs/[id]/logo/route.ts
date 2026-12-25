import { routeSession } from "@/lib/auth/session";
import { supplierLogo } from "@/lib/services/purchasing/supplier-directory";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";
import { fileFailure } from "@/lib/http/file-failure";

/** Logo d'un fournisseur (déposé par le restaurant) ; droits vérifiés par le service. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const { id } = await params;
  try {
    const p = await supplierLogo(s.ctx, id);
    if (!p) return new Response("Logo introuvable", { status: 404 });
    return new Response(new Uint8Array(p.data), { headers: photoHeaders(p.mime) });
  } catch (e) {
    return fileFailure(e, "fournisseurs/logo", "Logo introuvable");
  }
}
