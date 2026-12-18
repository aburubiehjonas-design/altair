import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { hygieneSignatureImage } from "@/lib/services/haccp/haccp-personnel";

/** Dernière signature des règles d'hygiène d'un salarié (image PNG). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  // Audit 60 métiers A-10 (v0.553) : la tablette partagée de cuisine ne montre jamais les pièces des salariés.
  if (s.tablet) return new Response("Accès refusé", { status: 403 });
  try {
    const png = await hygieneSignatureImage(s.ctx, (await params).id);
    if (!png) return new Response("Signature introuvable", { status: 404 });
    return new Response(new Uint8Array(png), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
