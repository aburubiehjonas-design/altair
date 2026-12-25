import { readPublicGooglePostImage } from "@/lib/services/marketing/google-posts-visuels";

export const dynamic = "force-dynamic";

/**
 * Image d'une actualité Google planifiée, en cours de publication ou publiée, lue par Google au moment de la publication
 * (media.sourceUrl). Adresse non devinable (24 octets aléatoires) ; rien n'est servi pour un brouillon ou une annulation.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const img = await readPublicGooglePostImage((await params).token);
  if (!img) return new Response("Introuvable", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(new Uint8Array(img.data), {
    headers: {
      "Content-Type": img.mime,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
      "Content-Disposition": "inline",
    },
  });
}
