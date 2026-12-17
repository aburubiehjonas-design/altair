import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HrDocumentError, generateOwnDocument } from "@/lib/services/team/hr-documents";

/** Le salarié télécharge son attestation employeur (ou son certificat de travail après son départ). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const type = new URL(req.url).searchParams.get("type");
  if (type !== "attestation" && type !== "certificat" && type !== "acompte")
    return new Response("Type de document inconnu", { status: 400 });
  const sp = new URL(req.url).searchParams;
  try {
    const { bytes, fileName } = await generateOwnDocument(s.ctx, type, undefined, {
      amount: sp.get("amount") ?? undefined,
      month: sp.get("month") ?? undefined,
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof HrDocumentError)
      return new Response(`${e.message} Demandez à votre responsable de compléter votre fiche.`, {
        status: 422,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    console.error("[mes documents]", e);
    return new Response("Erreur technique", { status: 500 });
  }
}
