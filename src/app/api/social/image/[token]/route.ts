import { readPublicPostImage } from "@/lib/services/marketing/social-images";

export const dynamic = "force-dynamic";

/**
 * Image d'une publication planifiée ou publiée, lue par Meta au moment de la publication (Instagram exige une adresse
 * publique et du JPEG). Adresse non devinable (24 octets aléatoires) ; rien n'est servi pour un brouillon à valider ou une
 * annulation. `?n=2` : deuxième photo d'un carrousel. `?cadre=instagram` : recadrée au centre si le fil Instagram la refuse.
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const q = new URL(req.url).searchParams;
  const n = Number(q.get("n") ?? "1");
  const img = await readPublicPostImage(
    (await params).token.replace(/\.jpg$/, ""),
    n,
    undefined,
    q.get("cadre") === "instagram",
  );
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
