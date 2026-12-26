import { publicOrigin } from "@/lib/http/public-origin";
import { allergenMatrixPdf, allergenPosterPdf } from "@/lib/services/purchasing/recipe-prints";
import { isId, pdfResponse } from "@/lib/web/pdf-imprime";

/** Allergènes de la carte en PDF (?e=établissement), ou affichette avec le QR des clients (&qr=1) : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const e = q.get("e") ?? "";
  return pdfResponse(req, "recipes.view", async (ctx) => {
    if (!isId(e)) return null;
    return q.get("qr") === "1" ? allergenPosterPdf(ctx, e, publicOrigin(req.headers)) : allergenMatrixPdf(ctx, e);
  });
}
