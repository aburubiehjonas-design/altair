import { routeSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { readPostingPhoto } from "@/lib/services/compliance/compliance-postings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Photo justificative d'une affiche installée (?e=<établissement>&code=<affiche>). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "compliance.view")) return new Response("Accès refusé", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const e = sp.get("e") ?? "",
    code = sp.get("code") ?? "";
  if (!UUID.test(e)) return new Response("Établissement invalide.", { status: 400 });
  try {
    const p = await readPostingPhoto(s.ctx, e, code);
    if (!p) return new Response("Aucune photo.", { status: 404 });
    return new Response(new Uint8Array(p.bytes), {
      headers: { "Content-Type": p.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (error instanceof ComplianceError) return new Response("Introuvable", { status: 404 });
    throw error;
  }
}
