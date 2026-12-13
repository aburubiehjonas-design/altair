import { publicKitPhoto } from "@/lib/services/influencers";

/** Photo d'un kit presse partagé (affichée ou téléchargée en qualité d'origine). */
export async function GET(req: Request, { params }: { params: Promise<{ jeton: string; id: string }> }) {
  const { jeton, id } = await params;
  const m = await publicKitPhoto(jeton, id);
  if (!m) return new Response("Introuvable", { status: 404 });
  const dl = new URL(req.url).searchParams.has("dl");
  const ext = m.mime === "image/png" ? "png" : m.mime === "image/webp" ? "webp" : "jpg";
  return new Response(new Uint8Array(m.data), { headers: {
    "Content-Type": m.mime, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex",
    ...(dl ? { "Content-Disposition": `attachment; filename="photo-${id.slice(0, 8)}.${ext}"` } : {}),
  } });
}
