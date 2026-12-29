/**
 * Déménagement ou simple correction de l'adresse ? (audit 360°, chantier 06, C06-392). Le document unique et les contrôles
 * décrivent des locaux : changer de rue demande de les revoir, corriger « rue de Rivolli » ou « 12 bis » non. « Saint-Denis » et
 * « Saint-Martin » n'ont en commun qu'un mot qui ne nomme pas la rue (C06-420).
 */
import { sansAccent } from "@/lib/format/sans-accent";
import { distance } from "@/lib/purchasing/families";

export interface Lieu {
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
}

/** Mots qui ne nomment pas la rue : types de voie, articles, compléments. */
const SANS_NOM = new Set(
  "rue avenue ave boulevard bld bvd blvd place square allee allees quai cours chemin impasse route passage galerie faubourg esplanade promenade voie sentier rond point des les aux sur sous bis ter quater batiment bat residence immeuble etage local lot centre commercial zone cedex arrondissement saint sainte ste general gal marechal mal president pdt docteur professeur".split(
    " ",
  ),
);

const mots = (v: string | null) =>
  (v ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z]+/)
    .filter((m) => m.length > 2 && !SANS_NOM.has(m));

const proche = (m: string, n: string) => {
  const court = Math.min(m.length, n.length);
  return m === n || (court >= 5 && distance(m, n) <= (court >= 8 ? 2 : 1));
};

/**
 * Le même nom, à une ou deux fautes de frappe près : le plus court est tout entier dans l'autre (« Zola », « Émile Zola »). Un seul
 * mot commun ne suffit pas (« Jean Jaurès », « Jean Moulin »). Null si l'un des deux ne nomme rien.
 */
function memeNom(x: string[], y: string[]): boolean | null {
  if (!x.length || !y.length) return null;
  const [peu, plus] = x.length <= y.length ? [x, y] : [y, x];
  return peu.every((m) => plus.some((n) => proche(m, n)));
}

const VOIE =
  "(?:rue|avenue|ave|av|boulevard|boul|bld|blvd|bvd|bd|place|pl|square|sq|allees?|quai|cours|chemin|impasse|route|rte|passage|galerie|faubourg|fg|esplanade|promenade|voie|sentier|rond)";
const NUMERO = new RegExp(`(\\d{1,4})\\s*(?:bis|ter|quater|[a-d])?[\\s,.]*\\b${VOIE}\\b`);

/** Numéro et nom de la voie. Les compléments (« Résidence Les Tilleuls ») restent à part quand le type de voie est écrit. */
function voie(l: Lieu): { numero: string | null; type: boolean; nom: string[]; tout: string[] } {
  const texte = sansAccent(l.addressLine ?? "");
  const numero = NUMERO.exec(texte);
  const debut = numero ? numero.index : texte.search(new RegExp(`\\b${VOIE}\\b`));
  const suite = debut < 0 ? "" : texte.slice(debut + (numero ? numero[0].length : 0));
  const ville = mots(l.city);
  const nomme = (v: string) => mots(v).filter((m) => !ville.includes(m));
  return {
    numero: numero?.[1] ?? null,
    type: debut >= 0,
    nom: nomme(suite.split(/,|\b\d{5}\b/)[0]!),
    tout: nomme(texte),
  };
}

/** « 12 » et « 14 », « 12 » et « 21 » : sans doute une correction. « 12 » et « 45 » : d'autres locaux. */
const autreNumero = (a: string | null, b: string | null) =>
  !!a && !!b && distance(a, b) > 1 && [...a].sort().join("") !== [...b].sort().join("");

/** Autre rue, autre numéro de la même rue, ou même nom de rue dans une autre ville. Un doute (adresse vide ou sans nom) n'est jamais un déménagement. */
export function aDemenage(avant: Lieu, maintenant: Lieu): boolean {
  const a = voie(avant),
    b = voie(maintenant);
  const rue = a.type && b.type ? memeNom(a.nom, b.nom) : memeNom(a.tout, b.tout);
  if (rue === false) return true;
  if (rue && autreNumero(a.numero, b.numero)) return true;
  return (
    rue === true &&
    !!avant.postalCode &&
    !!maintenant.postalCode &&
    avant.postalCode !== maintenant.postalCode &&
    memeNom(mots(avant.city), mots(maintenant.city)) === false
  );
}
