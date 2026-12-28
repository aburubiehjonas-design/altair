import { accidentsPdf } from "@/lib/services/administratif/administratif-registre-pdf";
import { todayParis } from "@/lib/web/scope";
import { pdfResponse } from "../../pdf-response";

/** Registre des accidents bénins en PDF (?e=<établissement>), réservé à la gestion de la conformité. */
export const GET = (req: Request) =>
  pdfResponse(req, "registre-accidents-benins.pdf", async (ctx, e) => {
    const at = todayParis();
    return { bytes: await accidentsPdf(ctx, e, at), at };
  });
