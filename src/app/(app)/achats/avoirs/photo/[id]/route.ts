import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readCreditPhoto } from "@/lib/services/finance/credit-requests-photos";
import { fileFailure } from "@/lib/http/file-failure";

/** Photo d'une demande d'avoir : servie seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "purchases.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const { data, mime } = await readCreditPhoto(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    return fileFailure(e, "achats/avoirs/photo", "Photo introuvable");
  }
}
