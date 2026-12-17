import { routeSession } from "@/lib/auth/session";
import { readLibraryPhoto } from "@/lib/services/purchasing/product-photo-library";

/** Photo de la photothèque ALTAIR (v0.366) : réservée aux utilisateurs connectés, gardée une semaine par le navigateur. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const photo = await readLibraryPhoto((await params).id);
  if (!photo) return new Response("Introuvable", { status: 404 });
  return new Response(new Uint8Array(photo.data), {
    headers: {
      "Content-Type": photo.mime,
      "Cache-Control": "private, max-age=604800",
      "X-Content-Type-Options": "nosniff",
      "X-Photo-Source": "Photothèque ALTAIR",
    },
  });
}
