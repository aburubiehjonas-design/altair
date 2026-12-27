import { mondayOf } from "@/lib/team/planning";
import { objectivePdf } from "@/lib/services/administratif/administratif-objectifs-envois";
import { todayParis } from "@/lib/web/scope";
import { pdfResponse } from "../../../pdf-response";
import { shownWeek } from "../../periods";

/** Point de la semaine en PDF (v0.805) : &jour=AAAA-MM-JJ, &equipe=1 pour la version sans salaires. */
export const GET = (req: Request) =>
  pdfResponse(req, "point-de-la-semaine.pdf", async (ctx, e, q) => {
    const today = todayParis();
    const at = mondayOf(shownWeek(q.get("jour"), today));
    return { bytes: await objectivePdf(ctx, e, "semaine", at, today, q.get("equipe") === "1"), at };
  });
