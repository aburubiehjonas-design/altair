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
    // AP2-08 (v0.741) : une petite page lisible (ouverte dans le navigateur du téléphone) au lieu d'un texte brut, sans
    // accuser la fiche du salarié quand il manque une information de l'établissement.
    if (e instanceof HrDocumentError) return problemPage(req, e.message);
    console.error("[mes documents]", e);
    return new Response("Erreur technique", { status: 500 });
  }
}

const escape = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function problemPage(req: Request, message: string) {
  // Ouvert depuis une application des stores (/ouvrir) : la phrase seule, mise en page là-bas (HACCP, tour 180).
  if (!(req.headers.get("accept") ?? "").includes("text/html"))
    return new Response(`${message} Votre responsable peut compléter ces informations ; réessayez ensuite.`, {
      status: 422,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Document pas encore disponible</title><style>body{font-family:system-ui,sans-serif;background:#f7f6f2;color:#1c2430;margin:0;display:grid;min-height:100dvh;place-items:center;padding:24px}main{max-width:28rem;background:#fff;border:1px solid #e4e1d8;border-radius:16px;padding:24px}h1{font-size:1.15rem;margin:0 0 8px}p{line-height:1.5;color:#4a5260;margin:0 0 16px}a{display:inline-block;min-height:44px;line-height:44px;padding:0 16px;border-radius:12px;background:#1f2d4d;color:#fff;text-decoration:none;font-weight:600}</style></head><body><main><h1>Ce document n'est pas encore disponible</h1><p>${escape(message)}</p><p>Votre responsable peut compléter ces informations ; réessayez ensuite.</p><a href="/mon-planning/documents">Retour à mes documents</a></main></body></html>`;
  return new Response(html, {
    status: 422,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
