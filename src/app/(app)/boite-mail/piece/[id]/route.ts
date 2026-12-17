import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readMailDocumentFile } from "@/lib/services/core/mailbox";

/** Pièce jointe gardée d'un e-mail : servie seulement aux personnes qui voient la boîte. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "mail.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const { data, mime, name } = await readMailDocumentFile(s.ctx, (await params).id);
    const file = (name ?? "piece.pdf").replace(/["\\\r\n]/g, "");
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, max-age=600",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `inline; filename="${file.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file)}`,
      },
    });
  } catch {
    return new Response("Pièce introuvable", { status: 404 });
  }
}
