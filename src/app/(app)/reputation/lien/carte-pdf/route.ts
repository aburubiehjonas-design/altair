import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { ReviewCardError, exportReviewCardPdf } from "@/lib/services/marketing/review-card";
import { publicOrigin } from "@/lib/http/public-origin";

/**
 * PDF de la carte d'avis enregistrée : `establishmentId`, `fond` (fond perdu en mm : 0, 3 ou 5), `traits` (1 = traits de coupe),
 * `planche` (1 = cartes posées sur une feuille A4). Téléchargement seulement, rien n'est envoyé.
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "reviews.view")) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  // Identifiant mal formé : refus clair, plus une requête en base qui échoue en erreur serveur (audit des bugs du 20/12).
  if (!/^[0-9a-f-]{36}$/i.test(q.get("establishmentId") ?? ""))
    return new Response("Établissement inconnu", { status: 400 });
  try {
    const { bytes, fileName } = await exportReviewCardPdf(
      s.ctx,
      q.get("establishmentId") ?? "",
      { bleed: Number(q.get("fond") ?? 3), marks: q.get("traits") === "1", sheet: q.get("planche") === "1" },
      undefined,
      publicOrigin(req.headers),
    );
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof ReviewCardError) return new Response(e.message, { status: 400 });
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé à cet établissement", { status: 403 });
    throw e;
  }
}
