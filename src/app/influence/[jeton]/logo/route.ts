import { landingLogo } from "@/lib/services/influencers";

/** Logo du restaurant sur la page du QR code d'un influenceur. */
export async function GET(_req: Request, { params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const m = await landingLogo(jeton);
  if (!m) return new Response("Introuvable", { status: 404 });
  return new Response(new Uint8Array(m.data), { headers: { "Content-Type": m.mime, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" } });
}
