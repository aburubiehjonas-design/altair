/**
 * « camille@gmial.com » : adresse bien formée, mais dont le domaine est à une faute de frappe d'une messagerie courante.
 * Sert à proposer la bonne adresse, jamais à refuser celle qui est tapée (audit 360°, C18-050).
 */
const MESSAGERIES = [
  "gmail.com",
  "hotmail.com",
  "hotmail.fr",
  "outlook.com",
  "outlook.fr",
  "yahoo.com",
  "yahoo.fr",
  "icloud.com",
  "orange.fr",
  "wanadoo.fr",
  "free.fr",
  "laposte.net",
  "live.com",
  "live.fr",
  "sfr.fr",
];
/** Vraies messageries qui ressemblent à une autre : jamais corrigées. */
const VRAIES = new Set([...MESSAGERIES, "ymail.com", "gmx.fr", "gmx.com", "me.com", "mail.com", "email.com"]);

/** Une seule lettre oubliée, ajoutée, changée ou inversée avec sa voisine. */
function uneFaute(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return (
    a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}

/** L'adresse sans doute voulue, ou null s'il n'y a rien à proposer. */
export function adresseProche(saisie: string): string | null {
  const [nom, domaine, reste] = saisie.trim().toLowerCase().split("@");
  if (!nom || !domaine || reste !== undefined || VRAIES.has(domaine)) return null;
  const voulu = MESSAGERIES.find((m) => uneFaute(domaine, m));
  return voulu ? `${nom}@${voulu}` : null;
}
