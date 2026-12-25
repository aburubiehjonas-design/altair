import { routeSession } from "@/lib/auth/session";
import { readRequestScreenshot } from "@/lib/services/platform/platform-feedback";
import { fileFailure } from "@/lib/http/file-failure";

/** Image jointe à la demande d'un restaurant, pour les administrateurs ALTAIR seulement (droit relu par le service). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s) return new Response("Non authentifié", { status: 401 });
  try {
    const { data, mime } = await readRequestScreenshot(s.user.id, (await params).id);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    return fileFailure(e, "plateforme/demandes/capture", "Introuvable");
  }
}
