import { publicMenuCardPage } from "@/lib/services/menu-cards";

/** Image d'une page de la carte en ligne (v0.380) : le PDF final, textes modifiés compris. Publique tant que la carte est en ligne. */
export async function GET(_req: Request, { params }: { params: Promise<{ jeton: string; n: string }> }) {
  const { jeton, n } = await params;
  const pageNo = Number(n);
  if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > 8) return new Response("Page invalide", { status: 400 });
  const img = await publicMenuCardPage(jeton, pageNo);
  if (!img) return new Response("Carte introuvable", { status: 404 });
  return new Response(new Uint8Array(img), { headers: {
    "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex",
  } });
}
