import { recipePdf } from "@/lib/services/purchasing/recipe-prints";
import { isId, pdfResponse } from "@/lib/web/pdf-imprime";

/** Fiche technique en PDF : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return pdfResponse(req, "recipes.view", async (ctx, org) => (isId(id) ? recipePdf(ctx, id, org) : null));
}
