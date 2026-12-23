/**
 * Corps de formulaire d'une route publique (v0.864, chantier sécurité) : un envoi qui n'est pas un formulaire (JSON, vide,
 * type absent) rendait une erreur 500 et remplissait le journal d'erreurs. Renvoie `null` à la place ; la route répond 400
 * ou traite un jeton vide comme un jeton invalide.
 */
export async function readForm(req: Request): Promise<FormData | null> {
  try {
    return await req.formData();
  } catch {
    return null;
  }
}
