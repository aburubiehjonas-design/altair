import { routeSession } from "@/lib/auth/session";
import { readFamilyImage } from "@/lib/services/purchasing/purchase-families";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";
import { fileFailure } from "@/lib/http/file-failure";

/** Image importée d'une catégorie de produits (v0.356) : servie aux seules personnes du restaurant qui voient les achats. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const { data, mime } = await readFamilyImage(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch (e) {
    return fileFailure(e, "achats/mercuriales/categories/image", "Image introuvable");
  }
}
