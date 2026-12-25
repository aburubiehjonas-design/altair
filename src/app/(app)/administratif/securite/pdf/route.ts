import { safetyRegisterPdf } from "@/lib/services/administratif/administratif-registre";
import { todayParis } from "@/lib/web/scope";
import { pdfResponse } from "../../pdf-response";

/** Registre de sécurité en PDF (?e=<établissement>), sans les accidents. */
export const GET = (req: Request) =>
  pdfResponse(req, "registre-de-securite.pdf", (ctx, e) => safetyRegisterPdf(ctx, e, todayParis()));
