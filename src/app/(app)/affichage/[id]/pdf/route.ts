import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { isBleed, isPosterFormat, posterFileName } from "@/lib/affichage/rules";
import { PosterError, exportPosterPdf } from "@/lib/services/posters";

/**
 * PDF d'une affiche enregistrée : `format` (dont « libre » : la taille libre enregistrée), `orientation`, `fond` (fond perdu en mm : 0, 3 ou 5), `traits` (1 = traits de coupe),
 * `planche` (1 = petits formats posés plusieurs fois sur une feuille A4). Téléchargement seulement, rien n'est envoyé.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const format = q.get("format") ?? "a4", orientation = q.get("orientation") === "paysage" ? "paysage" : "portrait";
  const bleed = Number(q.get("fond") ?? 3);
  if (!isPosterFormat(format) || !isBleed(bleed)) return new Response("Format ou fond perdu invalide", { status: 400 });
  try {
    const { bytes, poster, sheet } = await exportPosterPdf(s.ctx, (await params).id, { format, orientation, bleed, marks: q.get("traits") === "1", sheet: q.get("planche") === "1" });
    const name = posterFileName(poster.title, format, "pdf", poster.customSize).replace(/\.pdf$/, sheet ? "-planche.pdf" : ".pdf");
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch (e) {
    if (e instanceof PosterError) return new Response("Affiche introuvable", { status: 404 });
    throw e;
  }
}
