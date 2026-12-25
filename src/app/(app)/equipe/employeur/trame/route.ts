import { nomSur } from "@/lib/files/nom-fichier";
import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { downloadTrame } from "@/lib/services/team/contract-trames";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Téléchargement de la trame Word déposée par l'établissement pour un poste (v0.656), pour la relire. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const sp = new URL(req.url).searchParams;
  try {
    const t = await downloadTrame(s.ctx, sp.get("e") ?? "", (sp.get("poste") ?? "").replaceAll("\0", ""));
    if (!t) return new Response("Introuvable", { status: 404 });
    const name = nomSur(t.fileName, DOCX).replace(/[^\w.\- ]+/g, "_");
    return new Response(Buffer.from(t.bytes), {
      headers: {
        "Content-Type": DOCX,
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
