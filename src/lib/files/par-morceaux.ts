/**
 * Long travail sur un fichier reçu, fait par morceaux (C13-174). Le serveur n'a qu'un fil : un classeur de 190 Mo relu d'une
 * traite le figeait une dizaine de secondes pour tout le monde. Le travail est écrit en générateur, qui s'interrompt (`yield`)
 * selon la quantité de texte lue et jamais selon l'heure ; entre deux morceaux, le serveur répond aux autres demandes.
 */
import { setImmediate } from "node:timers/promises";
import { Zip, ZipDeflate } from "fflate";
import { balises } from "./balises";

export type Morceaux<T> = Generator<void, T, undefined>;

/** Mène le travail à son terme en rendant la main au serveur après chaque morceau. */
export async function parMorceaux<T>(travail: Morceaux<T>): Promise<T> {
  for (;;) {
    const pas = travail.next();
    if (pas.done) return pas.value;
    await setImmediate();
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

/** Archive des fichiers donnés, compressée par morceaux. */
export function* zipParMorceaux(files: Record<string, Uint8Array>): Morceaux<Uint8Array> {
  const morceaux: Uint8Array[] = [];
  let erreur: Error | null = null;
  const zip = new Zip((e, data) => {
    erreur ??= e;
    if (data) morceaux.push(data);
  });
  const fatigue = compteur();
  for (const [nom, data] of Object.entries(files)) {
    const entree = new ZipDeflate(nom, { level: 1 });
    zip.add(entree);
    let fait = 0;
    do {
      const suite = data.subarray(fait, fait + PAR_MORCEAU);
      fait += PAR_MORCEAU;
      entree.push(suite, fait >= data.length);
      if (fatigue(suite.length)) yield;
    } while (fait < data.length);
  }
  zip.end();
  if (erreur) throw erreur as Error;
  return new Uint8Array(Buffer.concat(morceaux));
}
