import { DROITS_LECTURE } from "@/lib/ialtair/droits";
import { viewOf } from "@/lib/modules/packs";
import { reponsePdf } from "@/lib/services/steering/ialtair-pdf";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { isId, pdfResponse } from "@/lib/web/pdf-imprime";

/** Une réponse d'IA.LTAIR en PDF (?r=réponse) : Content-Disposition posé par `pdfResponse`. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = new URL(req.url).searchParams.get("r") ?? "";
  return pdfResponse(req, DROITS_LECTURE, async (ctx, org, s) =>
    s.org && !s.tablet && !isPlanningOnly(ctx) && isId(id) && isId(r)
      ? reponsePdf(ctx, { conversation: id, reponse: r }, viewOf(s.org), org)
      : null,
  );
}
