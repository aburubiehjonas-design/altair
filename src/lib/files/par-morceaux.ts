/**
 * Long travail sur un fichier reçu, fait par morceaux (C13-174). Le serveur n'a qu'un fil : un classeur de 190 Mo relu d'une
 * traite le figeait une dizaine de secondes pour tout le monde. Le travail est écrit en générateur, qui s'interrompt (`yield`)
 * selon la quantité de texte lue et jamais selon l'heure ; entre deux morceaux, le serveur répond aux autres demandes.
 */
import { setImmediate } from "node:timers/promises";
import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";
import { balises } from "./balises";

/** Un morceau peut aussi attendre un travail fait ailleurs que sur le fil principal (`yield promesse`). */
export type Morceaux<T> = Generator<Promise<void> | void, T, undefined>;

/** Mène le travail à son terme en rendant la main au serveur après chaque morceau. */
export async function parMorceaux<T>(travail: Morceaux<T>): Promise<T> {
  for (;;) {
    const pas = travail.next();
    if (pas.done) return pas.value;
    await (pas.value ?? setImmediate());
  }
}

/** Signes lus entre deux pauses ; une balise compte 40 signes de plus, même vide. */
const PAR_MORCEAU = 1_000_000;

/** `if (fatigue(signes)) yield;` : vrai quand un morceau est fini. */
export function compteur(): (signes: number) => boolean {
  let fait = 0;
  return (signes) => {
    fait += signes + 40;
    if (fait < PAR_MORCEAU) return false;
    fait = 0;
    return true;
  };
}

/** Comme `remplacerBalises`, par morceaux. */
export function* remplacerParMorceaux(
  xml: string,
  nom: string,
  fatigue: (signes: number) => boolean,
  par: (brut: string, ouverture: string, fermeture: string) => Morceaux<string>,
): Morceaux<string> {
  const out: string[] = [];
  let lu = 0;
  for (const b of balises(xml, nom)) {
    if (fatigue(0)) yield;
    if (b.contenu === null) continue;
    out.push(
      xml.slice(lu, b.debut),
      yield* par(xml.slice(b.debut, b.fin), xml.slice(b.debut, b.finOuverture), `</${nom}>`),
    );
    lu = b.fin;
  }
  out.push(xml.slice(lu));
  return out.join("");
}

/**
 * Comme `texte.replace(motif, par)`, par morceaux. `replace` garde en mémoire tous les endroits trouvés avant d'en changer un
 * seul : des millions de balises, dans un petit fichier compressé, épuisaient la mémoire du serveur (C13-175).
 */
export function* remplacerMotif(
  texte: string,
  motif: RegExp,
  fatigue: (signes: number) => boolean,
  par: (trouve: RegExpExecArray) => string,
): Morceaux<string> {
  const lire = new RegExp(motif.source, motif.flags);
  const finis: string[] = [];
  let out: string[] = [];
  let lu = 0;
  for (let m = lire.exec(texte); m; m = lire.exec(texte)) {
    if (!m[0]) lire.lastIndex++;
    if (fatigue(m[0].length)) yield;
    const nouveau = par(m);
    if (nouveau === m[0]) continue;
    out.push(texte.slice(lu, m.index), nouveau);
    lu = m.index + m[0].length;
    if (out.length < 10_000) continue;
    finis.push(out.join(""));
    out = [];
  }
  if (!lu) return texte;
  return finis.join("") + out.join("") + texte.slice(lu);
}

const compresser = promisify(deflateRaw);
/** 1er janvier 1980, première date qu'une archive sache écrire. */
const JOUR = 0x21;

/** Archive des fichiers donnés, dans leur ordre ; `bruts` : noms des fichiers à ne pas compresser. Compression hors du fil principal. */
export function* zipParMorceaux(
  files: Record<string, Uint8Array>,
  bruts: readonly string[] = [],
  niveau = 1,
): Morceaux<Uint8Array> {
  const debut: Uint8Array[] = [];
  const table: Uint8Array[] = [];
  let place = 0;
  let nombre = 0;
  for (const [chemin, data] of Object.entries(files)) {
    const brut = bruts.includes(chemin);
    let contenu = data;
    if (!brut) yield compresser(data, { level: niveau }).then((c) => void (contenu = c));
    const nom = Buffer.from(chemin, "utf8");
    // Partie commune aux deux en-têtes : version, noms en UTF-8, méthode, date, contrôle, tailles, longueur du nom.
    const commun = Buffer.alloc(26);
    commun.writeUInt16LE(20, 0);
    commun.writeUInt16LE(0x800, 2);
    commun.writeUInt16LE(brut ? 0 : 8, 4);
    commun.writeUInt16LE(JOUR, 8);
    commun.writeUInt32LE(crc32(data), 10);
    commun.writeUInt32LE(contenu.length, 14);
    commun.writeUInt32LE(data.length, 18);
    commun.writeUInt16LE(nom.length, 22);
    const fin = Buffer.alloc(14);
    fin.writeUInt32LE(place, 10);
    debut.push(Buffer.from([0x50, 0x4b, 3, 4]), commun, nom, contenu);
    table.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), commun, fin, nom);
    place += 30 + nom.length + contenu.length;
    nombre++;
    yield;
  }
  const taille = table.reduce((n, t) => n + t.length, 0);
  const pied = Buffer.alloc(22);
  pied.writeUInt32LE(0x06054b50, 0);
  pied.writeUInt16LE(nombre, 8);
  pied.writeUInt16LE(nombre, 10);
  pied.writeUInt32LE(taille, 12);
  pied.writeUInt32LE(place, 16);
  return new Uint8Array(Buffer.concat([...debut, ...table, pied]));
}
