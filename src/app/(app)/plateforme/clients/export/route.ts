import { routeSession } from "@/lib/auth/session";
import { parseClientFilter, parseClientSort } from "@/lib/platform/client-filters";
import { exportClients } from "@/lib/services/platform/client-list";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { requestIp } from "@/lib/web/request-ip";

/** Liste des clients affichée (recherche, filtre, tri), en CSV : super-administrateur ALTAIR seulement (404 sinon), journalisé. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s || !(await isPlatformAdmin(s.user.id))) return new Response("Page introuvable", { status: 404 });
  const p = new URL(req.url).searchParams;
  const { body, fileName } = await exportClients(
    s.user.id,
    {
      q: p.get("q") ?? "",
      filter: parseClientFilter(p.get("filtre") ?? undefined),
      sort: parseClientSort(p.get("tri") ?? undefined),
    },
    { ip: requestIp(req) },
  );
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
