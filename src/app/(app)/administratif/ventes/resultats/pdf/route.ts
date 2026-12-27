import { quizResultsPdf } from "@/lib/administratif/sales-pdf";
import { QuizError, quizResults } from "@/lib/services/administratif/administratif-qcm";
import { pdfResponse } from "../../../pdf-response";

/** Résultats d'un QCM en PDF, direction seulement (v0.804) : &jour=AAAA-MM-JJ. */
export const GET = (req: Request) =>
  pdfResponse(req, "resultats-qcm.pdf", async (ctx, e, q) => {
    const r = await quizResults(ctx, e, q.get("jour"));
    if (!r.result) throw new QuizError("Aucun QCM pour le moment.");
    return { bytes: await quizResultsPdf({ establishment: r.establishment, ...r.result }), at: r.result.day };
  });
