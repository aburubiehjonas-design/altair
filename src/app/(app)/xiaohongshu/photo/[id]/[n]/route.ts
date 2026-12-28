import { routeSession } from "@/lib/auth/session";
import { DomainError } from "@/lib/errors";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { readXhsPhoto } from "@/lib/services/marketing/xiaohongshu-publications";

/** Photo n d'une publication Xiaohongshu, recadrée en 1080 × 1440, à enregistrer ou partager. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const { id, n } = await params;
  try {
    const jpeg = await readXhsPhoto(s.ctx, id, Number(n));
    if (!jpeg) return new Response("Photo introuvable", { status: 404 });
    return new Response(new Uint8Array(jpeg), {
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Disposition": `attachment; filename="xiaohongshu-${Number(n)}.jpg"`,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof DomainError || e instanceof PermissionDeniedError)
      return new Response("Photo introuvable", { status: 404 });
    throw e;
  }
}
