import { nomSur } from "@/lib/files/nom-fichier";
import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { hygieneProofFile } from "@/lib/services/haccp/haccp-personnel";

/** Attestation de formation hygiène (photo ou PDF) : à montrer au contrôleur, depuis l'HACCP. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  // Audit 60 métiers A-10 (v0.553) : la tablette partagée de cuisine ne montre jamais les pièces des salariés.
  if (s.tablet) return new Response("Accès refusé", { status: 403 });
  try {
    const f = await hygieneProofFile(s.ctx, (await params).id);
    if (!f) return new Response("Attestation introuvable", { status: 404 });
    const name = nomSur(f.fileName, f.mime).replace(/[^\w.-]/g, "_");
    return new Response(new Uint8Array(f.data), {
      headers: {
        "Content-Type": f.mime,
        "Content-Disposition": `inline; filename="${name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
