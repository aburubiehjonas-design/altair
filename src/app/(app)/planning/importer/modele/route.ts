import { requirePage } from "@/lib/auth/session";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { csvDoc } from "@/lib/reports/period";
import { planningImportModel } from "@/lib/services/team/planning-import";

/** Tableau de la semaine à remplir dans Excel, avec les noms de l'équipe (tour 253). */
export async function GET(req: Request) {
  const s = await requirePage("team.manage");
  const q = new URL(req.url).searchParams;
  const est = q.get("e") ?? "",
    week = q.get("semaine") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(est) || !isCalendarDay(week))
    return new Response("Paramètres invalides", { status: 400 });
  try {
    const m = await planningImportModel(s.ctx, est, week);
    return new Response(csvDoc(m.head, m.rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${m.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof DomainError) return new Response(e.message, { status: 400 });
    throw e;
  }
}
