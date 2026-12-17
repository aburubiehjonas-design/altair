import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  DOC_OPTION_KEYS,
  HrDocumentError,
  generateContractDocx,
  generateHrDocument,
} from "@/lib/services/team/hr-documents";
import type { HrDocKind } from "@/lib/team/documents";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";

const KINDS: HrDocKind[] = [
  "contrat",
  "avenant",
  "attestation",
  "certificat",
  "avertissement",
  "fin_essai",
  "renouvellement_essai",
  "acompte",
  "solde_tout_compte",
  "releve_heures",
];
/** Documents RH journalisés (ADR-110) : confidentiels ; attestation et certificat de travail exclus, comme pour les fichiers salariés. */
const LOGGED: HrDocKind[] = [
  "contrat",
  "avenant",
  "avertissement",
  "fin_essai",
  "renouvellement_essai",
  "acompte",
  "solde_tout_compte",
  "releve_heures",
];
const OPTION_KEYS = DOC_OPTION_KEYS;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const { id } = await params;
  const url = new URL(req.url);
  const kind = url.searchParams.get("type") as HrDocKind;
  if (!KINDS.includes(kind)) return new Response("Type de document inconnu", { status: 400 });
  try {
    // CDI rempli depuis la trame de l'avocat, au format Word (v0.271).
    if (kind === "contrat" && url.searchParams.get("format") === "docx") {
      const { bytes, fileName } = await generateContractDocx(s.ctx, id, url.searchParams.get("c") ?? "");
      await logGeneratedDownload(s.ctx, {
        permission: "team.manage",
        source: "generated_hr_document",
        entityId: id,
        fileName,
        disposition: "attachment",
        bytes,
        ip: requestIp(req),
      });
      return new Response(Buffer.from(bytes), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const options = Object.fromEntries(OPTION_KEYS.map((k) => [k, url.searchParams.get(k) ?? undefined]));
    const { bytes, fileName } = await generateHrDocument(
      s.ctx,
      id,
      kind,
      url.searchParams.get("c"),
      undefined,
      options,
    );
    const dl = url.searchParams.get("dl") === "1";
    if (LOGGED.includes(kind))
      await logGeneratedDownload(s.ctx, {
        permission: "team.manage",
        source: "generated_hr_document",
        entityId: id,
        fileName,
        disposition: dl ? "attachment" : "inline",
        bytes,
        ip: requestIp(req),
      });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${dl ? "attachment" : "inline"}; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof HrDocumentError)
      return new Response(e.message, { status: 422, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    console.error("[documents RH]", e);
    return new Response("Erreur technique", { status: 500 });
  }
}
