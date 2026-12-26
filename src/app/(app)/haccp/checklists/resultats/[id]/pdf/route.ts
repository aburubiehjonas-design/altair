import { checklistRunPdf } from "@/lib/services/haccp/haccp-fiches-pdf";
import { isId, pdfResponse } from "@/lib/web/pdf-imprime";

/** Liste de contrôle remplie en PDF : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return pdfResponse(req, "haccp.view", async (ctx, org) => (isId(id) ? checklistRunPdf(ctx, id, org) : null));
}
