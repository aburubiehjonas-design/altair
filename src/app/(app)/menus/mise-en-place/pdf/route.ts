import { planFrom } from "@/lib/recipes/last-plan";
import { productionPlanPdf } from "@/lib/services/purchasing/recipe-prints";
import { pdfResponse } from "@/lib/web/pdf-imprime";

/** Mise en place en PDF (?q_<fiche>=<couverts>) : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request) {
  const plan = planFrom(new URL(req.url).searchParams);
  return pdfResponse(req, "recipes.view", (ctx, org) => productionPlanPdf(ctx, plan, org));
}
