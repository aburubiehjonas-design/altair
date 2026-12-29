/**
 * Déménagement ou simple correction de l'adresse ? (audit 360°, chantier 06, C06-392). Le document unique et les contrôles
 * décrivent des locaux : changer de rue demande de les revoir, corriger « rue de Rivolli » ou « 12 bis » non.
 */
import { distance } from "@/lib/purchasing/families";

export interface Lieu {
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
}

/** Mots qui ne nomment pas la rue : types de voie, articles, compléments. */
const SANS_NOM = new Set(
  "rue avenue ave boulevard bld bvd blvd place square allee allees quai cours chemin impasse route passage galerie faubourg esplanade promenade voie sentier rond point des les aux sur sous bis ter quater batiment bat residence immeuble etage local lot centre commercial zone cedex arrondissement".split(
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

/** Un mot commun, à une ou deux fautes de frappe près. Null si l'un des deux ne nomme rien. */
function commun(a: string | null, b: string | null): boolean | null {
  const x = mots(a),
    y = mots(b);
  if (!x.length || !y.length) return null;
  return x.some((m) =>
    y.some((n) => {
      const court = Math.min(m.length, n.length);
      return m === n || (court >= 5 && distance(m, n) <= (court >= 8 ? 2 : 1));
    }),
  );
}

/** « 5 rue des Lilas, 75011 Paris » écrit sur une seule ligne : la ville commune ne fait pas la même rue. */
const sansVille = (l: Lieu) => {
  const ville = mots(l.city);
  return mots(l.addressLine)
    .filter((m) => !ville.includes(m))
    .join(" ");
};

/** Autre rue, ou même nom de rue dans une autre ville. Un doute (adresse vide ou sans nom) n'est jamais un déménagement. */
export function aDemenage(avant: Lieu, maintenant: Lieu): boolean {
  const rue = commun(sansVille(avant), sansVille(maintenant));
  if (rue === false) return true;
  return (
    rue === true &&
    !!avant.postalCode &&
    !!maintenant.postalCode &&
    avant.postalCode !== maintenant.postalCode &&
    commun(avant.city, maintenant.city) === false
  );
}
