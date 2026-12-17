import { routeSession } from "@/lib/auth/session";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { downloadTrame } from "@/lib/services/team/contract-trames";

/** Téléchargement d'une trame déposée (Word d'origine de l'avocat), pour la relire. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s) return new Response("Non authentifié", { status: 401 });
  try {
    const t = await downloadTrame(s.user.id, new URL(req.url).searchParams.get("poste") ?? "");
    if (!t) return new Response("Introuvable", { status: 404 });
    const name = t.fileName.replace(/[^\w.\- ]+/g, "_");
    return new Response(Buffer.from(t.bytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof PlatformAccessError) return new Response("Introuvable", { status: 404 });
    throw e;
  }
}
