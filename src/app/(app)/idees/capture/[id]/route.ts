import { routeSession } from "@/lib/auth/session";
import { readScreenshot } from "@/lib/services/core/feedback";

/** Image jointe à une demande : servie seulement à qui peut lire la demande (son auteur et la direction). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const { data, mime } = await readScreenshot(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch {
    return new Response("Capture introuvable", { status: 404 });
  }
}
