import { headers } from "next/headers";
import { HaccpError } from "@/lib/haccp/errors";
import { renderKitchenLabelsPdf } from "@/lib/haccp/label-pdf";
import { readPrintToken } from "@/lib/haccp/print-link";
import { isLabelFormat } from "@/lib/haccp/kitchen-labels";
import { publicOrigin } from "@/lib/http/public-origin";
import { labelsForSignedPrint } from "@/lib/services/haccp/kitchen-labels";

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * PDF d'étiquettes pour l'application Brother Smooth Print (v0.319) : elle le télécharge sans la session du navigateur.
 * Le jeton signé (10 minutes) fixe l'organisation et les étiquettes ; une étiquette annulée n'est jamais servie.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const p = readPrintToken((await params).token);
  if (!p) return text("Lien d'impression expiré : relancez l'impression depuis ALTAIR.", 410);
  try {
    const d = await labelsForSignedPrint(p.org, p.ids, { copies: p.copies, baseUrl: publicOrigin(await headers()) });
    const format = isLabelFormat(d.format) ? d.format : "62x100";
    const bytes = await renderKitchenLabelsPdf(d.labels, format);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="etiquette.pdf"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (error) {
    if (error instanceof HaccpError) return text(error.message, 404);
    throw error;
  }
}
