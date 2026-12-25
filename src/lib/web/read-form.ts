import { readLimitedBytes } from "@/lib/http/limited-body";

/** Ces routes reçoivent un jeton et un identifiant : 64 Ko suffisent. */
const MAX_FORM = 64 * 1024;

/**
 * Corps de formulaire d'une route publique (v0.864, chantier sécurité) : un envoi qui n'est pas un formulaire (JSON, vide,
 * type absent) rendait une erreur 500 et remplissait le journal d'erreurs. Renvoie `null` à la place ; la route répond 400
 * ou traite un jeton vide comme un jeton invalide. Taille réellement lue bornée, sans croire Content-Length (C13-019).
 */
export async function readForm(req: Request): Promise<FormData | null> {
  try {
    const bytes = await readLimitedBytes(req, MAX_FORM);
    if (bytes === null) return null;
    return await new Response(bytes, {
      headers: { "content-type": req.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return null;
  }
}
