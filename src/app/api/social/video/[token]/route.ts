import { readPublicVideo } from "@/lib/services/marketing/social-video";

export const dynamic = "force-dynamic";

/**
 * Vidéo d'un reel / d'une vidéo Facebook planifiés ou publiés, lue par Meta au moment de la publication (v0.637).
 * Adresse non devinable (24 octets aléatoires) ; rien n'est servi pour une vidéo sans publication programmée ou effacée.
 * Lecture par plages (`Range: bytes=a-b`) acceptée : réponse 206.
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token.replace(/\.(mp4|mov)$/, "");
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") ?? "");
  const range = m ? { start: Number(m[1]), end: m[2] ? Number(m[2]) : null } : null;
  const v = await readPublicVideo(token, range);
  const base = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "X-Content-Type-Options": "nosniff" };
  if (!v) return new Response("Introuvable", { status: m ? 416 : 404, headers: base });
  return new Response(new Uint8Array(v.data), {
    status: m ? 206 : 200,
    headers: {
      ...base,
      "Content-Type": v.mime,
      "Content-Length": String(v.data.byteLength),
      "Accept-Ranges": "bytes",
      "Content-Disposition": "inline",
      ...(m ? { "Content-Range": `bytes ${v.start}-${v.end}/${v.total}` } : {}),
    },
  });
}
