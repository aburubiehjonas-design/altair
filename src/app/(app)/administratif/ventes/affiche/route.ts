import { salesPosterPdf } from "@/lib/administratif/sales-pdf";
import { salesGuide } from "@/lib/services/administratif/administratif-ventes";
import { parisDate } from "@/lib/team/clock";
import { pdfResponse } from "../../pdf-response";

/** Affiche A4 des étapes de vente (v0.804). */
export const GET = (req: Request) =>
  pdfResponse(req, "etapes-de-vente.pdf", async (ctx, e) => {
    const g = await salesGuide(ctx, e);
    return salesPosterPdf({ ...g, updatedOn: g.updatedAt && parisDate(g.updatedAt) });
  });
