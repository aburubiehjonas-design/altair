import { routeSession } from "@/lib/auth/session";
import { readScreenshot } from "@/lib/services/core/feedback";
import { fileFailure } from "@/lib/http/file-failure";

/** Image jointe à une demande : servie seulement à qui peut lire la demande (son auteur et la direction). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const { data, mime } = await readScreenshot(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    return fileFailure(e, "idees/capture", "Capture introuvable");
  }
}
