import { nomSur } from "@/lib/files/nom-fichier";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readMarketingFile, readMarketingThumb } from "@/lib/services/marketing/marketing-files";
import { imageRelue } from "@/lib/http/relue";
import { fileFailure } from "@/lib/http/file-failure";

/** Ouvrir (pour imprimer) ou télécharger (`?dl=1`) un fichier de Mes fichiers : personnes qui voient le marketing de l'établissement. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const q = new URL(req.url).searchParams;
    // Miniature de la liste (audit Marketing MK-12) : WebP léger, revérifiée à chaque affichage.
    if (q.get("vignette") === "1") {
      const t = await readMarketingThumb(s.ctx, (await params).id);
      if (t) return imageRelue(req, t.data, t.mime);
    }
    const dl = q.get("dl") === "1";
    const f = await readMarketingFile(s.ctx, (await params).id);
    const name = encodeURIComponent(nomSur(f.fileName, f.mime)).replace(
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
  } catch (e) {
    return fileFailure(e, "mes-fichiers", "Fichier introuvable");
  }
}
