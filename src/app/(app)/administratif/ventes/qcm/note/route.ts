import { quizNotePdf } from "@/lib/services/administratif/administratif-ventes";
import { pdfResponse } from "../../../pdf-response";

/** Note d'information à lire avant l'envoi (v0.804). */
export const GET = (req: Request) => pdfResponse(req, "note-information-qcm.pdf", (ctx, e) => quizNotePdf(ctx, e));
