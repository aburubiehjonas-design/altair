import { creditRequestPdf } from "@/lib/services/finance/credit-request-pdf";
import { isId, pdfResponse } from "@/lib/web/pdf-imprime";

/** Demande d'avoir en PDF : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return pdfResponse(req, "purchases.view", async (ctx, org) => (isId(id) ? creditRequestPdf(ctx, id, org) : null));
}
