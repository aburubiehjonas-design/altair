import { quizResultsPdf } from "@/lib/administratif/sales-pdf";
import { QuizError, quizResults } from "@/lib/services/administratif/administratif-qcm";
import { pdfResponse } from "../../../pdf-response";

/** Résultats d'un QCM en PDF, direction seulement (v0.804) : &jour=AAAA-MM-JJ. */
export const GET = (req: Request) =>
  pdfResponse(req, "resultats-qcm.pdf", async (ctx, e, q) => {
    const r = await quizResults(ctx, e, q.get("jour"));
    if (!r.result) throw new QuizError("Aucun QCM pour le moment.");
    // Un vieux lien donnait sans le dire les notes d'un autre jour (C05-147).
    const day = q.get("jour");
    if (day && day !== r.result.day) throw new QuizError("Ce QCM n'existe plus : les notes s'effacent après 12 mois.");
    return { bytes: await quizResultsPdf({ establishment: r.establishment, ...r.result }), at: r.result.day };
  });
