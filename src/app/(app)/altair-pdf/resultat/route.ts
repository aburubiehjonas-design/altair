import { NextResponse, type NextRequest } from "next/server";
import { requirePage } from "@/lib/auth/session";
import { readStudioResult } from "@/lib/services/marketing/altair-pdf";

/**
 * Téléchargement d'un fichier produit par ALTAÏR PDF : propriétaire seulement (organisation et utilisateur), 30 minutes
 * au plus, contrôle qualité non en échec. `?voir=1` ouvre un PDF ou une image dans le navigateur au lieu de le télécharger.
 */
export async function GET(req: NextRequest) {
  const s = await requirePage("marketing.view");
  const q = req.nextUrl.searchParams;
  const f = await readStudioResult(s.ctx, q.get("t") ?? "", Number(q.get("i") ?? "-1"));
  if (!f) return new NextResponse("Fichier expiré ou introuvable : relancez le traitement.", { status: 404 });
  const inline = q.get("voir") === "1" && /^(application\/pdf|image\/)/.test(f.mime);
  // Moitié d'émoji laissée par une coupure : elle ne s'écrit pas dans une adresse et le téléchargement échouait.
  const name = f.name.replace(/\p{Cs}/gu, "_");
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%]/g, "_");
  return new NextResponse(new Uint8Array(f.data), {
    headers: {
      "Content-Type": f.mime,
      "Content-Length": String(f.data.length),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    },
  });
}
