import { routeSession } from "@/lib/auth/session";
import { readProfilePhoto } from "@/lib/services/account/profile-photo";

/** Photo du compte connecté, et de lui seul. L'adresse porte la date du dépôt : gardée par le navigateur jusqu'au changement. */
export async function GET() {
  const s = await routeSession();
  if (!s || s.tablet) return new Response("Non authentifié", { status: 401 });
  const data = await readProfilePhoto(s.user.id);
  if (!data) return new Response("Aucune photo", { status: 404 });
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=604800, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
