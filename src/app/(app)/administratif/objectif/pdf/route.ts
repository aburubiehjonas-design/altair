import { objectivePdf } from "@/lib/services/administratif/administratif-objectifs-envois";
import { todayParis } from "@/lib/web/scope";
import { pdfResponse } from "../../pdf-response";
import { shownMonth } from "../periods";

/** Plan du mois en PDF (v0.805) : &mois=AAAA-MM, &equipe=1 pour la version sans salaires. */
export const GET = (req: Request) =>
  pdfResponse(req, "plan-du-mois.pdf", async (ctx, e, q) => {
    const today = todayParis();
    const at = shownMonth(q.get("mois"), today.slice(0, 7));
    return { bytes: await objectivePdf(ctx, e, "plan", at, today, q.get("equipe") === "1"), at };
  });
