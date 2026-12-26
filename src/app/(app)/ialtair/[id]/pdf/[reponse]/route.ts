import { DROITS_LECTURE } from "@/lib/ialtair/droits";
import { viewOf } from "@/lib/modules/packs";
import { reponsePdf } from "@/lib/services/steering/ialtair-pdf";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { isId, pdfResponse } from "@/lib/web/pdf-imprime";

/** Une réponse d'IA.LTAIR en PDF : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; reponse: string }> }) {
  const { id, reponse } = await params;
  return pdfResponse(req, DROITS_LECTURE, async (ctx, org, s) =>
    s.org && !s.tablet && !isPlanningOnly(ctx) && isId(id) && isId(reponse)
      ? reponsePdf(ctx, { conversation: id, reponse }, viewOf(s.org), org)
      : null,
  );
}
