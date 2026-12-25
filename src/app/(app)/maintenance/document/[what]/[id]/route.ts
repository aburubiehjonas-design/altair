import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readRepairFile } from "@/lib/services/compliance/maintenance-repairs";
import { fileFailure } from "@/lib/http/file-failure";

/** PDF ou photo d'un devis ou d'une facture de réparation : servi seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ what: string; id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "maintenance.view")) return new Response("Accès refusé", { status: 403 });
  const { what, id } = await params;
  if (what !== "devis" && what !== "facture") return new Response("Document introuvable", { status: 404 });
  try {
    const { data, mime, name } = await readRepairFile(s.ctx, what, id);
    const file = (name ?? `${what}.${mime === "application/pdf" ? "pdf" : "jpg"}`).replace(/["\\\r\n]/g, "");
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, max-age=600",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `inline; filename="${file.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file)}`,
      },
    });
  } catch (e) {
    return fileFailure(e, "maintenance/document", "Document introuvable");
  }
}
