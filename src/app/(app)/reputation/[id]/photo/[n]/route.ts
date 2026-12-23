import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readReviewPhoto } from "@/lib/services/marketing/review-photos";

/** Photo jointe à un avis Google : servie seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "reviews.view")) return new Response("Accès refusé", { status: 403 });
  const { id, n } = await params;
  const photo = /^\d{1,2}$/.test(n) ? await readReviewPhoto(s.ctx, id, Number(n)).catch(() => null) : null;
  if (!photo) return new Response("Photo introuvable", { status: 404 });
  return new Response(photo.data, {
    headers: {
      "Content-Type": photo.mime,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  });
}
