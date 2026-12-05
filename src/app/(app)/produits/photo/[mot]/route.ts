import { routeSession } from "@/lib/auth/session";
import { isPhotoWord, productIllustration } from "@/lib/purchasing/product-images";
import { findProductPhoto } from "@/lib/services/product-photos";

/** Vraie photo d'un produit pour un mot reconnu (« tomate ») ; à défaut, l'illustration livrée avec ALTAIR. */
export async function GET(req: Request, { params }: { params: Promise<{ mot: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const word = decodeURIComponent((await params).mot);
  if (!isPhotoWord(word)) return new Response("Introuvable", { status: 404 });
  const photo = await findProductPhoto(word);
  if (!photo) return new Response(null, { status: 302, headers: { Location: new URL(productIllustration(word), req.url).toString(), "Cache-Control": "private, max-age=3600" } });
  return new Response(new Uint8Array(photo.data), { headers: {
    "Content-Type": photo.mime, "Cache-Control": "private, max-age=604800", "X-Content-Type-Options": "nosniff",
    "X-Photo-Source": "Wikimedia Commons (via Wikipédia)",
  } });
}
