import { routeSession } from "@/lib/auth/session";
import { parseAdminJournalKind } from "@/lib/platform/admin-journal";
import { exportAdminJournal } from "@/lib/services/platform/admin-journal";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { requestIp } from "@/lib/web/request-ip";

/** Journal affiché (type, recherche, dates), en CSV : super-administrateur ALTAIR seulement (404 sinon), journalisé. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s || !(await isPlatformAdmin(s.user.id))) return new Response("Page introuvable", { status: 404 });
  const p = new URL(req.url).searchParams;
  const { body, fileName } = await exportAdminJournal(
    s.user.id,
    {
      kind: parseAdminJournalKind(p.get("type") ?? undefined),
      q: p.get("q") ?? "",
      since: p.get("du") ?? "",
      until: p.get("jusquau") ?? "",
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
