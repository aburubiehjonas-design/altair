import { accidentsPdf } from "@/lib/services/administratif/administratif-registre";
import { todayParis } from "@/lib/web/scope";
import { pdfResponse } from "../../pdf-response";

/** Registre des accidents bénins en PDF (?e=<établissement>), réservé à la gestion de la conformité. */
export const GET = (req: Request) =>
  pdfResponse(req, "registre-accidents-benins.pdf", (ctx, e) => accidentsPdf(ctx, e, todayParis()));
