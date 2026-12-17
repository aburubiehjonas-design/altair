import { SALES_TEMPLATE_EXAMPLE } from "@/lib/imports/sales-csv";
import { SALES_V2_TEMPLATE_EXAMPLE } from "@/lib/imports/sales-csv-v2";
import { routeSession } from "@/lib/auth/session";

/** Modèles téléchargeables : ALTAIR v1 (par défaut, inchangé) ou ALTAIR v2 enrichi (`?format=v2`). */
export async function GET(req: Request) {
  if (!(await routeSession())) return new Response("Non authentifié", { status: 401 });
  const v2 = new URL(req.url).searchParams.get("format") === "v2";
  return new Response("\uFEFF" + (v2 ? SALES_V2_TEMPLATE_EXAMPLE : SALES_TEMPLATE_EXAMPLE), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${v2 ? "altair-modele-ventes-v2.csv" : "altair-modele-ventes.csv"}"`,
    },
  });
}
