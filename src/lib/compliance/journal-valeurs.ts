import { permissionLabel } from "@/lib/auth/permission-catalog";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { normalizePhoneLikeDb } from "@/lib/contact";
import { FIELD, fieldLabel } from "@/lib/compliance/journal-fields";

/**
 * Détail d'une ligne du journal en mots (audit 360° C07-276) : pour chaque information changée, l'ancienne valeur et la
 * nouvelle. L'écran ne montrait que les données brutes, en anglais technique. Module pur (aucune base).
 */
export type Changement = { cle: string; label: string; avant: string; apres: string };

const SANS_INTERET = new Set(["updatedAt", "updatedBy", "createdAt", "createdBy", "id", "organizationId"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIDE = "vide";
export const estMasque = (v: unknown): boolean => typeof v === "string" && v.startsWith("[masqué");
export const estObjet = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Codes enregistrés pour un choix de l'écran, tels que l'écran les nomme. */
const CHOIX: Record<string, Record<string, string>> = {
  role: ROLE_LABEL as Record<Role, string>,
  previousOwnerRole: ROLE_LABEL as Record<Role, string>,
  levelBasis: { compte: "stock compté", theorique: "stock théorique" },
  vatRegime: { monthly: "chaque mois", quarterly: "chaque trimestre" },
  cpUnit: { ouvres: "jours ouvrés", ouvrables: "jours ouvrables" },
  method: { dernier_prix: "dernier prix d'achat", cump: "prix moyen pondéré" },
};
const JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const DROITS = new Set(["added", "removed", "permissionsAdded", "permissionsRemoved"]);
const MAX = 200;

/** Une valeur enregistrée, telle qu'une personne la dirait. `noms` : identifiant vers nom (restaurants du compte). */
export function valeurLisible(cle: string, v: unknown, noms: ReadonlyMap<string, string> = new Map()): string {
  if (v === null || v === undefined || v === "") return VIDE;
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (estMasque(v)) return "masqué";
  if (Array.isArray(v)) {
    if (!v.length) return "aucun";
    const dit = v.map((x) =>
      cle === "weekdays" && typeof x === "number" && JOURS[x - 1]
        ? JOURS[x - 1]!
        : DROITS.has(cle) && typeof x === "string"
          ? permissionLabel(x)
          : valeurLisible(cle, x, noms),
    );
    return court(dit.join(", "));
  }
  if (estObjet(v)) {
    const periode = fermeture(v);
    if (periode) return court(periode);
    const dit = Object.entries(v)
      .filter(([k, x]) => !SANS_INTERET.has(k) && x !== null && x !== "")
      .map(([k, x]) =>
        Object.hasOwn(FIELD, k) ? `${fieldLabel(k)} ${valeurLisible(k, x, noms)}` : valeurLisible(k, x, noms),
      );
    return dit.length ? court(dit.join(", ")) : VIDE;
  }
  const s = String(sansZeros(v));
  const choix = Object.hasOwn(CHOIX, cle) ? CHOIX[cle]! : {};
  if (Object.hasOwn(choix, s)) return choix[s]!;
  if (UUID.test(s)) return noms.get(s) ?? "autre fiche";
  const jour = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s);
  if (jour) return `${jour[3]}/${jour[2]}/${jour[1]}`;
  if (typeof v === "number" || /^-?\d+\.\d+$/.test(s)) return s.replace(".", ",");
  return court(s);
}
/** Fermeture exceptionnelle : « du 02/08/2027 au 15/08/2027 (Congés) » au lieu de deux dates à la suite. */
function fermeture(v: Record<string, unknown>): string | null {
  const { from, to, label } = v;
  if (typeof from !== "string" || typeof to !== "string" || !DATE.test(from) || !DATE.test(to)) return null;
  if (Object.keys(v).some((k) => !["from", "to", "label"].includes(k))) return null;
  const jours =
    from === to
      ? `le ${valeurLisible("from", from)}`
      : `du ${valeurLisible("from", from)} au ${valeurLisible("to", to)}`;
  return label ? `${jours} (${String(label)})` : jours;
}
const DATE = /^\d{4}-\d\d-\d\d$/;
const court = (s: string) => (s.length > MAX ? `${s.slice(0, MAX - 1).trimEnd()}…` : s);

/** La base rend « 500.0000 » pour « 500 » saisi : même nombre, comparé et remis sans ses zéros. */
export const sansZeros = (v: unknown): unknown =>
  typeof v === "string" && /^-?\d+\.\d+$/.test(v) ? v.replace(/\.?0+$/, "") : v;

/** Même valeur ? Un téléphone écrit avec des espaces est celui que la base garde sans (`cle` : nom de l'information). */
export const memeValeur = (a: unknown, b: unknown, cle = ""): boolean => {
  const net = (v: unknown) =>
    v === undefined || v === ""
      ? null
      : typeof v === "string" && /phone$/i.test(cle) && !estMasque(v)
        ? normalizePhoneLikeDb(v)
        : sansZeros(v);
  return JSON.stringify(net(a)) === JSON.stringify(net(b));
};

/** Informations changées, une par une. Un groupe d'informations est ouvert : seules celles qui bougent sont citées. */
export function changements(
  before: unknown,
  after: unknown,
  noms: ReadonlyMap<string, string> = new Map(),
  niveau = 0,
): Changement[] {
  if (!estObjet(before) || !estObjet(after)) return [];
  const out: Changement[] = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [a, b] = [before[k], after[k]];
    if (SANS_INTERET.has(k) || memeValeur(a, b, k)) continue;
    // Une information que l'une des deux versions ne dit pas n'est pas un changement connu : la donnée brute reste au détail.
    if (niveau === 0 && !(k in before && k in after)) continue;
    if (niveau < 3 && (estObjet(a) || estObjet(b)) && (estObjet(a) || a == null) && (estObjet(b) || b == null)) {
      const dedans = changements(a ?? {}, b ?? {}, noms, niveau + 1);
      const lieu = noms.get(k);
      out.push(...dedans.map((c) => ({ ...c, cle: `${k}.${c.cle}`, label: lieu ? `${c.label} (${lieu})` : c.label })));
      continue;
    }
    out.push({ cle: k, label: fieldLabel(k), avant: valeurLisible(k, a, noms), apres: valeurLisible(k, b, noms) });
  }
  return out;
}
