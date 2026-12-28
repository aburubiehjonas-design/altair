import { safetyRegisterPdf } from "@/lib/services/administratif/administratif-registre-pdf";
import { todayParis } from "@/lib/web/scope";
import { pdfResponse } from "../../pdf-response";

/** Registre de sécurité en PDF (?e=<établissement>), sans les accidents. */
export const GET = (req: Request) =>
  pdfResponse(req, "registre-de-securite.pdf", async (ctx, e) => {
    const at = todayParis();
    return { bytes: await safetyRegisterPdf(ctx, e, at), at };
  });
