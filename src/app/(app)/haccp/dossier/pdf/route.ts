import { fileSlug } from "@/lib/web/csv";
import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { dossierPeriodError } from "@/lib/services/haccp/haccp-dossier";
import { sealedHaccpDossier } from "@/lib/services/haccp/haccp-seal";
import { todayParis } from "@/lib/web/scope";
import { publicOrigin } from "@/lib/http/public-origin";
import { decouperPeriode } from "@/lib/haccp/decoupe-periode";

const isDate = (v: string | null): v is string =>
  !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
/**
 * Tour 7 HACCP (v0.863) : un refus (dates inversées, plus d'un an, période trop chargée) ouvrait une page blanche avec une
 * ligne de texte brut, sans retour possible. Depuis le formulaire (navigation), retour sur la page Dossier avec un code
 * connu (jamais un texte libre dans l'adresse) et les dates saisies ; un appel direct garde le texte et son statut.
 */
export type DossierRefus = "etablissement" | "periode" | "longue" | "trop" | "introuvable";
const jour = (iso: string) => iso.split("-").reverse().join("/");
function refuse(req: Request, code: DossierRefus, text: string, status: number) {
  const nav =
    req.headers.get("sec-fetch-mode") === "navigate" || (req.headers.get("accept") ?? "").includes("text/html");
  if (nav) {
    const sp = new URL(req.url).searchParams;
    const back = new URLSearchParams({ refus: code });
    for (const k of ["e", "from", "to"] as const) {
      const v = sp.get(k);
      if (v && /^[0-9a-zA-Z-]{1,36}$/.test(v)) back.set(k, v);
    }
    return new Response(null, {
      status: 303,
      headers: { Location: `/haccp/dossier?${back}`, "Cache-Control": "no-store" },
    });
  }
  // Hors du formulaire (application des stores) : pas de boutons, le premier morceau à demander est dans la phrase.
  const sp = new URL(req.url).searchParams;
  const [a] =
    code === "trop" || code === "longue" ? decouperPeriode({ from: sp.get("from")!, to: sp.get("to")! }, code) : [];
  const exemple = a ? ` Par exemple, d'abord du ${jour(a.from)} au ${jour(a.to)}.` : "";
  return new Response(`${text}${exemple}`, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
/** Dossier HACCP scellé en PDF pour un établissement et une période (un an au plus) : QR de vérification, empreinte conservée. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const e = sp.get("e") ?? "",
    from = sp.get("from"),
    to = sp.get("to");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(e))
    return refuse(req, "etablissement", "Établissement invalide.", 400);
  if (!isDate(from) || !isDate(to)) return refuse(req, "periode", "Période invalide.", 400);
  const period = { from, to };
  const err = dossierPeriodError(period);
  if (err) return refuse(req, err.startsWith("Période trop longue") ? "longue" : "periode", err, 400);
  try {
    const origin = publicOrigin(req.headers);
    const d = await sealedHaccpDossier(s.ctx, e, period, origin);
    const fileName = `dossier-haccp-${fileSlug(d.establishmentName)}-${from}-${to}-${todayParis()}.pdf`;
    await logGeneratedDownload(s.ctx, {
      permission: "haccp.view",
      source: "generated_report",
      fileName,
      disposition: "attachment",
      bytes: new Uint8Array(d.bytes),
      ip: requestIp(req),
    });
    return new Response(new Uint8Array(d.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    // Refus métier (période trop chargée, établissement introuvable…) : le motif est transmis tel quel, il dit quoi faire.
    if (error instanceof HaccpError)
      return refuse(req, error.code === "introuvable" ? "introuvable" : "trop", error.message, 422);
    if (error instanceof PermissionDeniedError)
      return new Response("Accès refusé", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    throw error;
  }
}
