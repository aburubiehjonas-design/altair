import { workGearPdf } from "@/lib/services/administratif/administratif-remises";
import { todayParis } from "@/lib/web/scope";
import { pdfResponse } from "../../pdf-response";

/** Fiches de remise des équipements de protection en PDF (?e=<établissement>), réservées à la gestion de la conformité. */
export const GET = (req: Request) =>
  pdfResponse(req, "equipements-remis.pdf", async (ctx, e) => {
    const at = todayParis();
    return { bytes: await workGearPdf(ctx, e, at), at };
  });
