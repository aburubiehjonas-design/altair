import { routeSession } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { adsEditorCsv, DAILY_BUDGETS_CENTS } from "@/lib/platform/promotion-kit";

export const dynamic = "force-dynamic";

/** Fichier des campagnes ALTAIR pour Google Ads Editor (administrateur ALTAIR seulement, sinon « introuvable »). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s || !(await isPlatformAdmin(s.user.id))) return new Response("Introuvable", { status: 404 });
  const asked = Number(new URL(req.url).searchParams.get("budget"));
  const budget = (DAILY_BUDGETS_CENTS as readonly number[]).includes(asked) ? asked : DAILY_BUDGETS_CENTS[1];
  return new Response(`\uFEFF${adsEditorCsv(budget)}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="altair-campagnes-google-ads-${budget / 100}-euros-par-jour-en-tout.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
