import { nomSur } from "@/lib/files/nom-fichier";
import { routeSession } from "@/lib/auth/session";
import { SpaceError } from "@/lib/services/team/employee-commun";
import { readEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { requestIp } from "@/lib/web/request-ip";

/**
 * Téléchargement d'un fichier de salarié : la direction (team.sensitive en plus pour la santé), ou le salarié lui-même si le
 * fichier lui est visible. Les fichiers confidentiels et restreints sont inscrits au journal des téléchargements.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const { id } = await params;
  try {
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    const ip = requestIp(req);
    const f = await readEmployeeFile(s.ctx, id, { disposition: dl ? "attachment" : "inline", ip });
    const name = encodeURIComponent(nomSur(f.fileName, f.mime));
    return new Response(new Uint8Array(f.data), {
      headers: {
        "Content-Type": f.mime,
        "Content-Disposition": `${dl ? "attachment" : "inline"}; filename*=UTF-8''${name}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof SpaceError) return new Response("Fichier introuvable", { status: 404 });
    console.error("[fichiers]", e);
    return new Response("Erreur technique", { status: 500 });
  }
}
