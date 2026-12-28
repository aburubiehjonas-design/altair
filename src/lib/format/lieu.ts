const OWN_PLACE = /^(?:chez|aux?|à)\s+(?=\S)/i;

/**
 * « à » devant le nom d'un restaurant : « au Bistrot du Port » (Le Bistrot du Port), « aux Halles » (Les Halles), « à La Table »,
 * « à Brasserie Martin ». Les alertes et les e-mails écrivaient « à Le Bistrot » ou « au Le Bistrot ».
 */
export function aLieu(nom: string): string {
  const n = nom.trim();
  // « Chez Paul », « Au Pied de Cochon » portent déjà leur préposition : jamais « à Chez Paul ».
  const own = OWN_PLACE.exec(n);
  if (own) return `${own[0].toLocaleLowerCase("fr-FR")}${n.slice(own[0].length)}`;
  const m = /^(le|les)\s+(?=\S)/i.exec(n);
  if (!m) return `à ${n}`;
  return `${m[1]!.toLowerCase() === "le" ? "au" : "aux"} ${n.slice(m[0].length)}`;
}

/** « de » devant le nom d'un restaurant : « du Bistrot du Port », « des Halles », « de La Table », « d'Allard » (jamais « de Le Bistrot »). */
export function deLieu(nom: string): string {
  const n = nom.trim();
  const m = /^(le|les)\s+(?=\S)/i.exec(n);
  if (m) return `${m[1]!.toLowerCase() === "le" ? "du" : "des"} ${n.slice(m[0].length)}`;
  return deNom(n);
}

/**
 * « de » devant un nom de personne, de fournisseur, de produit ou de rubrique : « d'Alex », « d'Épicerie », « d'Yves », mais
 * « de Yanis » (y devant une voyelle ne s'élide pas). Le nom n'est jamais modifié ; un h garde « de » (muet ou aspiré, on ne sait pas).
 */
export function deNom(nom: string): string {
  const n = nom.trim();
  return /^(?:[aeiouàâäéèêëîïôöùûüœæ]|y(?![aeiouéèêy]))/i.test(n) ? `d'${n}` : `de ${n}`;
}

/** « que » devant un nom : « ce qu'Alice accepte », « ce que Hugo accepte ». */
export const queNom = (nom: string) => deNom(nom).replace(/^d/, "qu");

/** « chez » devant le nom d'un restaurant : « chez Allard », « au Patio » (Le Patio), « chez Paul » (Chez Paul). */
export function chezLieu(nom: string): string {
  const n = nom.trim();
  return OWN_PLACE.test(n) || /^les?\s+\S/i.test(n) ? aLieu(n) : `chez ${n}`;
}

/**
 * Nom qui finit par un point (« Café & Co. », « Maison M. ») ou par « ! » : la phrase qui se termine sur lui n'en reçoit pas un
 * second (« Merci pour votre visite à Café & Co.. »). Les points de suspension restent.
 */
export function unSeulPoint(texte: string, nom: string): string {
  const fin = /[^\s'’]*[.!?…]$/u.exec(nom.trim())?.[0];
  if (!fin) return texte;
  const mot = fin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return texte.replace(new RegExp(`(^|[\\s'’])(${mot})\\.(?!\\.)`, "giu"), "$1$2");
}

/**
 * Remplace un marqueur ({restaurant}, {etablissement}, {ville}) par un nom, accordé au petit mot qui le précède :
 * « Ce soir chez {restaurant} » → « Ce soir au Bistrot du Port », « à {ville} » → « au Mans ». La majuscule de début de phrase est
 * gardée ; « au {restaurant} » reste écrit ainsi quand le nom n'a pas d'article (« au Bistrot du Port »).
 */
export function placerNom(texte: string, marqueur: string, nom: string): string {
  const n = nom.trim();
  // « Chez Paul » porte sa préposition : « au {restaurant} » donne « chez Paul », jamais « au Chez Paul » (ni « au La Table »).
  const article = /^(?:(?:les?|la)\s+|l['’]\s*)\S/i.test(n) || OWN_PLACE.test(n);
  const m = marqueur.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const place = texte
    .replace(
      new RegExp(`(^|[\\s("«'’])(à|aux?|de|du|des|chez)([ \\t\\u00a0]+)${m}`, "giu"),
      (_, avant: string, mot: string, espace: string) => {
        const bas = mot.toLocaleLowerCase("fr-FR");
        const mis =
          bas === "chez"
            ? chezLieu(n)
            : bas === "à" || (bas.startsWith("au") && article)
              ? aLieu(n)
              : bas === "de" || (bas.startsWith("d") && article)
                ? deLieu(n)
                : `${bas}${espace}${n}`;
        const majuscule = mot.charAt(0) !== bas.charAt(0);
        return avant + (majuscule ? mis.charAt(0).toLocaleUpperCase("fr-FR") + mis.slice(1) : mis);
      },
    )
    .replace(new RegExp(m, "giu"), () => n);
  return unSeulPoint(place, n);
}

const LOWER_WORDS = new Set([
  "le",
  "la",
  "les",
  "de",
  "du",
  "des",
  "et",
  "à",
  "au",
  "aux",
  "en",
  "sur",
  "sous",
  "chez",
  "par",
  "pour",
  "un",
  "une",
]);
/**
 * Nom affiché : une raison sociale en capitales (« LE LION D'ARGENT ») devient « Le Lion d'Argent » ; un nom déjà écrit avec des
 * minuscules est gardé tel quel.
 */
export function displayName(name: string): string {
  const n = name.replace(/\s+/g, " ").trim();
  // Un sigle (« KFC », « B12 ») reste tel quel.
  if (/^\S{1,4}$/u.test(n)) return n;
  if (!n || /\p{Ll}/u.test(n) || !/\p{Lu}.*\p{Lu}/u.test(n)) return n;
  let first = true;
  return n.toLowerCase().replace(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)?/gu, (w) => {
    const isFirst = first;
    first = false;
    const ap = w.match(/^([dlj])(['’])(.+)$/u);
    if (ap) return `${isFirst ? ap[1]!.toUpperCase() : ap[1]}${ap[2]}${ap[3]!.replace(/^./u, (c) => c.toUpperCase())}`;
    if (!isFirst && LOWER_WORDS.has(w)) return w;
    return w.replace(/^./u, (c) => c.toUpperCase());
  });
}
