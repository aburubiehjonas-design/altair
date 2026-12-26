import { allergenMatrixPdf } from "@/lib/services/purchasing/recipe-prints";
import { isId, pdfResponse } from "@/lib/web/pdf-imprime";

/** Allergènes de la carte en PDF (?e=établissement) : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request) {
  const e = new URL(req.url).searchParams.get("e") ?? "";
  return pdfResponse(req, "recipes.view", async (ctx) => (isId(e) ? allergenMatrixPdf(ctx, e) : null));
}
