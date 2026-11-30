import { currentSession } from "@/lib/auth/session";
import { SpaceError, readEmployeeFile } from "@/lib/services/employee-space";

/**
 * Téléchargement d'un fichier de salarié : la direction (team.sensitive en plus pour la santé), ou le salarié lui-même si le
 * fichier lui est visible. Les fichiers confidentiels et restreints sont inscrits au journal des téléchargements.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const { id } = await params;
  try {
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    const f = await readEmployeeFile(s.ctx, id, { disposition: dl ? "attachment" : "inline", ip });
    const name = encodeURIComponent(f.fileName);
    return new Response(new Uint8Array(f.data), { headers: { "Content-Type": f.mime, "Content-Disposition": `${dl ? "attachment" : "inline"}; filename*=UTF-8''${name}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof SpaceError) return new Response("Fichier introuvable", { status: 404 });
    console.error("[fichiers]", e);
    return new Response("Erreur technique", { status: 500 });
  }
}
