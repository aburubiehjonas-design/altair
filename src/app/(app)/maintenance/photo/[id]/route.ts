import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readIssuePhoto } from "@/lib/services/compliance/maintenance-lecture";
import { fileFailure } from "@/lib/http/file-failure";

/** Photo d'une panne : servie seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "maintenance.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const { data, mime } = await readIssuePhoto(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        // Une photo retirée ou remplacée ne se revoit pas dans la mémoire du navigateur.
        "Cache-Control": "private, no-cache",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    return fileFailure(e, "maintenance/photo", "Photo introuvable");
  }
}
