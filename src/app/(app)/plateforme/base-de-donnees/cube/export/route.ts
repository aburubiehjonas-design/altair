import { routeSession } from "@/lib/auth/session";
import { DbExplorerError } from "@/lib/services/platform/db-explorer";
import { exportCube } from "@/lib/services/platform/db-cube";

/** Export Excel du cube (lot 5 Base de données, v0.493) : mêmes paramètres que la page, super-administrateur seulement, journalisé. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s) return new Response("Non authentifié", { status: 401 });
  const p = new URL(req.url).searchParams;
  try {
    const { file, name } = await exportCube(s.user.id, {
      sujet: p.get("sujet") ?? undefined,
      lignes: p.get("lignes") ?? undefined,
      colonnes: p.get("colonnes") ?? undefined,
      mesure: p.get("mesure") ?? undefined,
      mois: Number(p.get("mois")) || undefined,
      org: p.get("org") ?? undefined,
    });
    return new Response(Buffer.from(file), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof DbExplorerError) return new Response("Introuvable", { status: 404 });
    throw e;
  }
}
