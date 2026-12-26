import { receptionPdf } from "@/lib/services/haccp/haccp-fiches-pdf";
import { isId, pdfResponse } from "@/lib/web/pdf-imprime";

/** Contrôle à réception en PDF : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return pdfResponse(req, "haccp.view", async (ctx, org) => (isId(id) ? receptionPdf(ctx, id, org) : null));
}
