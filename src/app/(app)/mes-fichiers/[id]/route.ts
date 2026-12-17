import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readMarketingFile } from "@/lib/services/marketing/marketing-files";

/** Ouvrir (pour imprimer) ou télécharger (`?dl=1`) un fichier de Mes fichiers : personnes qui voient le marketing de l'établissement. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    const f = await readMarketingFile(s.ctx, (await params).id);
    const name = encodeURIComponent(f.fileName).replace(
      /['()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    return new Response(new Uint8Array(f.data), {
      headers: {
        "Content-Type": f.mime,
        "Content-Disposition": `${dl ? "attachment" : "inline"}; filename*=UTF-8''${name}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Fichier introuvable", { status: 404 });
  }
}
