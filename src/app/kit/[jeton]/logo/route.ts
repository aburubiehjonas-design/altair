import { publicKitLogo } from "@/lib/services/influencers";

/** Logo du kit presse partagé (téléchargeable). */
export async function GET(req: Request, { params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const m = await publicKitLogo(jeton);
  if (!m) return new Response("Introuvable", { status: 404 });
  const dl = new URL(req.url).searchParams.has("dl");
  const ext = m.mime === "image/png" ? "png" : m.mime === "image/webp" ? "webp" : "jpg";
  return new Response(new Uint8Array(m.data), { headers: {
    "Content-Type": m.mime, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex",
    ...(dl ? { "Content-Disposition": `attachment; filename="logo.${ext}"` } : {}),
  } });
}
