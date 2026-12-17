import { routeSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { isLabelFormat } from "@/lib/haccp/kitchen-labels";
import { renderKitchenLabelsPdf } from "@/lib/haccp/label-pdf";
import { labelsForPrint } from "@/lib/services/haccp/kitchen-labels";

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Adresse publique d'ALTAIR pour le QR code du lot (APP_URL, sinon l'hôte de la requête derrière le proxy). */
function baseUrl(req: Request) {
  if (process.env.APP_URL) return process.env.APP_URL;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  return host && /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? `${proto === "http" ? "http" : "https"}://${host}` : null;
}

/**
 * PDF d'étiquettes au format exact du rouleau (une page par étiquette et par exemplaire), affiché dans le navigateur :
 * sur iPad ou iPhone, Partager → Imprimer → imprimante Brother AirPrint ; sur ordinateur, imprimer en « taille réelle ».
 * ?ids=a,b (100 au plus) · &copies=n (réimpression) · &format=62x29|62x100|102x152 (sinon celui de la 1re étiquette).
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, "haccp.view")) return text("Accès refusé", 403);
  const sp = new URL(req.url).searchParams;
  const ids = (sp.get("ids") ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const copiesRaw = sp.get("copies");
  const copies =
    copiesRaw && /^\d{1,2}$/.test(copiesRaw) && Number(copiesRaw) >= 1 && Number(copiesRaw) <= 50
      ? Number(copiesRaw)
      : null;
  const format = sp.get("format");
  try {
    const d = await labelsForPrint(s.ctx, ids, { copies, baseUrl: baseUrl(req) });
    const bytes = await renderKitchenLabelsPdf(d.labels, format && isLabelFormat(format) ? format : d.format);
    const name = d.labels.length === 1 ? `etiquette-${d.labels[0]!.lotNumber}` : `etiquettes-${d.labels.length}`;
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${name}.pdf"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof HaccpError) return text(error.message, 404);
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    throw error;
  }
}
