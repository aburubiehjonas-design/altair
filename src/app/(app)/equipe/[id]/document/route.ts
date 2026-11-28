import { currentSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HrDocumentError, generateHrDocument } from "@/lib/services/hr-documents";
import type { HrDocKind } from "@/lib/team/documents";

const KINDS: HrDocKind[] = ["contrat", "avenant", "attestation", "certificat", "avertissement", "fin_essai", "renouvellement_essai", "acompte"];
const OPTION_KEYS = ["warningKind", "rank", "date", "detail", "endDate", "amount", "month", "vacationHours"] as const;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const { id } = await params;
  const url = new URL(req.url);
  const kind = url.searchParams.get("type") as HrDocKind;
  if (!KINDS.includes(kind)) return new Response("Type de document inconnu", { status: 400 });
  try {
    const options = Object.fromEntries(OPTION_KEYS.map((k) => [k, url.searchParams.get(k) ?? undefined]));
    const { bytes, fileName } = await generateHrDocument(s.ctx, id, kind, url.searchParams.get("c"), undefined, options);
    return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${url.searchParams.get("dl") === "1" ? "attachment" : "inline"}; filename="${fileName}"`, "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof HrDocumentError) return new Response(e.message, { status: 422, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    console.error("[documents RH]", e);
    return new Response("Erreur technique", { status: 500 });
  }
}
