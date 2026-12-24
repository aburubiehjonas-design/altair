/** Balise trouvée dans un texte XML : ses attributs, et son contenu (null pour une balise vide « <c r="A1"/> »). */
export interface Balise {
  attributs: string;
  contenu: string | null;
  /** Place de la balise entière dans le texte, et fin de sa partie ouvrante. */
  debut: number;
  finOuverture: number;
  fin: number;
}

/**
 * Balises `nom` d'un texte XML, dans l'ordre, en une seule lecture (C13-031, audit cyber du 24/12/2026, tour 7). Les
 * expressions « <row>…</row> » utilisées avant relisaient tout le reste du fichier à chaque balise jamais fermée : un petit
 * fichier Excel fabriqué, même reçu par e-mail, bloquait le serveur plusieurs minutes. Ici, une balise sans « > » ou sans
 * fermeture arrête la lecture : aucune suivante ne peut se fermer non plus.
 *
 * `prefixe` : accepte un espace de noms quelconque (« <ram:Name> »), comme dans une facture électronique.
 */
export function* balises(xml: string, nom: string, prefixe = false): Generator<Balise, void, undefined> {
  const avant = prefixe ? "(?:\\w+:)?" : "";
  const debut = new RegExp(`<${avant}${nom}\\b`, "gu");
  const fermeture = new RegExp(`</${avant}${nom}>`, "gu");
  for (let m = debut.exec(xml); m; m = debut.exec(xml)) {
    const fin = xml.indexOf(">", debut.lastIndex);
    if (fin < 0) return;
    const attributs = xml.slice(debut.lastIndex, fin);
    debut.lastIndex = fin + 1;
    if (attributs.endsWith("/")) {
      yield {
        attributs: attributs.slice(0, -1),
        contenu: null,
        debut: m.index,
        finOuverture: fin + 1,
        fin: fin + 1,
      };
      continue;
    }
    fermeture.lastIndex = fin + 1;
    const f = fermeture.exec(xml);
    if (!f) return;
    yield {
      attributs,
      contenu: xml.slice(fin + 1, f.index),
      debut: m.index,
      finOuverture: fin + 1,
      fin: fermeture.lastIndex,
    };
    debut.lastIndex = fermeture.lastIndex;
  }
}

/** Attributs des balises `nom` qui n'ont pas de contenu utile (« <sheet name="…"/> »), fermées ou non. */
export function* balisesSeules(xml: string, nom: string): Generator<string, void, undefined> {
  const debut = new RegExp(`<${nom}\\b`, "gu");
  for (let m = debut.exec(xml); m; m = debut.exec(xml)) {
    const fin = xml.indexOf(">", debut.lastIndex);
    if (fin < 0) return;
    yield xml.slice(debut.lastIndex, fin);
    debut.lastIndex = fin + 1;
  }
}

/** Contenu de la première balise `nom`, ou null si elle est absente, vide ou jamais fermée. */
export function contenuDe(xml: string, nom: string, prefixe = false): string | null {
  for (const b of balises(xml, nom, prefixe)) if (b.contenu !== null) return b.contenu;
  return null;
}

/** Remplace chaque balise `nom` qui a un contenu (les balises vides et le reste du texte ne changent pas). */
export function remplacerBalises(
  xml: string,
  nom: string,
  par: (brut: string, ouverture: string, fermeture: string) => string,
): string {
  let out = "";
  let lu = 0;
  for (const b of balises(xml, nom)) {
    if (b.contenu === null) continue;
    const ouverture = xml.slice(b.debut, b.finOuverture);
    out += xml.slice(lu, b.debut);
    out += par(xml.slice(b.debut, b.fin), ouverture, `</${nom}>`);
    lu = b.fin;
  }
  return out + xml.slice(lu);
}

/** Balises `nom` entières (ouverture, contenu, fermeture), sans les balises vides. */
export function balisesEntieres(xml: string, nom: string): string[] {
  return [...balises(xml, nom)].filter((b) => b.contenu !== null).map((b) => xml.slice(b.debut, b.fin));
}
