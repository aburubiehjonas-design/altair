import { productionSheetPdf } from "@/lib/services/purchasing/recipe-prints";
import { isId, pdfResponse } from "@/lib/web/pdf-imprime";

/** Fiche de fabrication en PDF (?portions=40) : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const portions = new URL(req.url).searchParams.get("portions");
  return pdfResponse(req, "recipes.view", async (ctx, org) =>
    isId(id) ? productionSheetPdf(ctx, id, portions, org) : null,
  );
}
