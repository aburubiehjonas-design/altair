import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { RECIPE_TEMPLATE_HEAD, RECIPE_TEMPLATE_ROWS } from "@/lib/imports/recipe-file";

/** Modèle Excel d'import de fiches techniques (une ligne par ingrédient, exemples fictifs). Aucune donnée du compte. */
export async function GET() {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "recipes.manage")) return new Response("Accès refusé", { status: 403 });
  const body = await xlsxDoc("Fiches techniques", RECIPE_TEMPLATE_HEAD, RECIPE_TEMPLATE_ROWS);
  return new Response(body as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="modele-fiches-techniques.xlsx"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
