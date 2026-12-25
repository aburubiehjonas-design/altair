import { routeSession } from "@/lib/auth/session";
import { imageRelue } from "@/lib/http/relue";
import { readProfilePhoto } from "@/lib/services/account/profile-photo";

/** Photo du compte connecté, et de lui seul. Un visage ne se rouvre jamais sans connexion (C13-148). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s || s.tablet) return new Response("Non authentifié", { status: 401 });
  const data = await readProfilePhoto(s.user.id);
  if (!data) return new Response("Aucune photo", { status: 404 });
  return imageRelue(req, data, "image/jpeg");
}
