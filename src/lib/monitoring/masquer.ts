/**
 * Nettoyage d'un message d'erreur avant son envoi à Sentry (v0.840.1). Règle : ALTAIR envoie de quoi corriger, jamais de quoi
 * reconnaître une personne. Tout ce qui ressemble à une donnée est masqué : valeurs d'une requête SQL, adresses, e-mails,
 * numéros, identifiants, jetons et textes cités. Fonctions pures, sans dépendance (testées dans tests/unit/monitoring.test.ts).
 */
const MAX = 500;

/** Erreurs du moteur JavaScript : le mot cité est un nom de code (« reading 'total' »), pas une donnée. */
const MOTEUR = new Set(["TypeError", "ReferenceError"]);
/** Nom technique gardé même cité : contrainte ou colonne de la base (`users_email_key`). */
const TECHNIQUE = /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/;
const NOM_DE_CODE = /^[A-Za-z_$][\w$.]{0,60}$/;

export function masquerTexte(texte: string, type = "Error"): string {
  // Texte d'une requête Drizzle : les guillemets y entourent des noms de tables et de colonnes, les valeurs sont dans « params ».
  const sql = texte.startsWith("Failed query:");
  const cite = (tout: string, contenu: string) =>
    TECHNIQUE.test(contenu) || (MOTEUR.has(type) && NOM_DE_CODE.test(contenu)) ? tout : "<texte>";
  return (
    texte
      .slice(0, 5_000)
      // Drizzle : « Failed query: … params: Jean,Dupont,… » : les valeurs partent toutes, même sur plusieurs lignes.
      .replace(/\bparams:[\s\S]*$/i, "params: <masqués>")
      .replace(/\b(https?|wss?|postgres(?:ql)?|imaps?|smtps?):\/\/[^\s"'«»`<>)]+/gi, "<adresse>")
      .replace(/[^\s@"'<>(]+@[^\s@"'<>)]+\.[^\s@"'<>),]+/g, "<e-mail>")
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
      .replace(/"([^"]*)"/g, (tout, c: string) => (sql && /^[a-z][a-z0-9_]*$/.test(c) ? tout : cite(tout, c)))
      .replace(/`([^`]*)`/g, cite)
      .replace(/«([^»]*)»/g, (tout, c: string) => cite(tout, c.trim()))
      .replace(/“([^”]*)”/g, cite)
      // Apostrophe : seulement une vraie citation ('…' entre deux espaces ou signes), pas « l'envoi d'un e-mail ».
      .replace(/(?<![\p{L}\p{N}])'([^']*)'(?![\p{L}\p{N}])/gu, cite)
      .replace(/\b(?=[\w-]*\d)[A-Za-z0-9_-]{20,}\b/g, "<jeton>")
      .replace(/\+?\d(?:[\d .:/-]{3,}\d)/g, "<nombre>")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX)
  );
}

/** Premières parties d'adresse publiques dont la suite désigne un restaurant, un client ou un document. */
export const PREFIXES_A_JETON = [
  "allergenes",
  "avis",
  "carte",
  "fidelite",
  "ma-reservation",
  "nuisibles",
  "ouvrir",
  "reserver",
  "restaurant",
  "verifier",
] as const;

/** Écran sans rien qui désigne un restaurant ou une personne : `/restaurant/chez-lea` → `/restaurant/:jeton`. */
export function masquerEcran(route: string): string {
  const [vide, premier, second, ...reste] = (route.split(/[?#]/)[0] || "/").split("/");
  if (second && (PREFIXES_A_JETON as readonly string[]).includes(premier ?? ""))
    return [vide, premier, ":jeton", ...reste].join("/");
  return route.split(/[?#]/)[0] || "/";
}
