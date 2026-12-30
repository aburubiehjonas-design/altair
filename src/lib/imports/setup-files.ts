/**
 * Import en masse de la configuration guidée (§20, étapes 12 et 14) : salariés et fournisseurs exportés d'un autre logiciel
 * (paie, ancienne caisse, tableur), en CSV ou Excel (.xlsx). Aucun format imposé : l'en-tête est reconnu par ses libellés
 * usuels (« Prénom », « Nom », « E-mail »…), dans les 10 premières lignes.
 */
import { sansAccent } from "@/lib/format/sans-accent";
import { euroCents } from "@/lib/format/nombre-saisi";
import { normalizeLabelKey } from "@/lib/finance/sales-metrics-commun";
import { readTable } from "./price-list";
import { jourEnChiffres } from "@/lib/format/jour-en-lettres";
import { valeurDe } from "@/lib/format/dictionnaire";

export const MAX_SETUP_ROWS = 1000;
export class SetupFileError extends Error {}

type FieldDef = { key: string; label: string; aliases: string[]; required?: boolean };

export const EMPLOYEE_FIELDS: FieldDef[] = [
  {
    key: "firstName",
    label: "Prénom",
    aliases: ["prenom", "prenoms", "first name", "firstname", "prenom usuel"],
    required: true,
  },
  {
    key: "birthName",
    label: "Nom",
    aliases: ["nom", "nom de naissance", "nom de famille", "last name", "lastname", "patronyme", "nom salarie"],
    required: true,
  },
  { key: "lastName", label: "Nom d'usage", aliases: ["nom d usage", "nom usuel", "nom marital"] },
  { key: "team", label: "Équipe", aliases: ["equipe", "service", "departement", "secteur", "team"] },
  {
    key: "email",
    label: "E-mail",
    aliases: ["email", "e mail", "mail", "adresse email", "adresse e mail", "courriel"],
  },
  { key: "phone", label: "Téléphone", aliases: ["telephone", "tel", "portable", "mobile", "phone"] },
  {
    key: "birthDate",
    label: "Date de naissance",
    aliases: ["date de naissance", "naissance", "ne le", "ne e le", "birth date", "date naissance"],
  },
  { key: "addressLine", label: "Adresse", aliases: ["adresse", "rue", "address"] },
  { key: "postalCode", label: "Code postal", aliases: ["code postal", "cp", "postal code"] },
  { key: "city", label: "Ville", aliases: ["ville", "commune", "city"] },
  { key: "gender", label: "Sexe", aliases: ["sexe", "genre", "civilite"] },
  // Audit RH R-22 (v0.438) : le contrat vient avec le salarié quand le fichier le donne (poste, type, entrée, heures, taux).
  {
    key: "position",
    label: "Poste",
    aliases: ["poste", "emploi", "fonction", "intitule du poste", "poste occupe", "job"],
  },
  {
    key: "contractKind",
    label: "Type de contrat",
    aliases: ["type de contrat", "contrat", "nature du contrat", "type contrat"],
  },
  {
    key: "startDate",
    label: "Date d'entrée",
    aliases: ["date d entree", "entree", "date d embauche", "embauche", "debut du contrat", "date de debut", "debut"],
  },
  {
    key: "endDate",
    label: "Date de fin",
    aliases: ["date de fin", "fin du contrat", "fin de contrat", "date de sortie", "sortie", "fin"],
  },
  {
    key: "weeklyHours",
    label: "Heures par semaine",
    aliases: [
      "heures",
      "heures hebdo",
      "heures par semaine",
      "duree hebdomadaire",
      "horaire hebdomadaire",
      "heures semaine",
    ],
  },
  {
    key: "hourlyRateGross",
    label: "Taux horaire brut",
    aliases: ["taux horaire", "taux horaire brut", "taux", "salaire horaire", "taux brut"],
  },
  { key: "cddReason", label: "Motif du CDD", aliases: ["motif", "motif du cdd", "motif cdd", "motif du contrat"] },
];

export const SUPPLIER_FIELDS: FieldDef[] = [
  {
    key: "name",
    label: "Nom",
    aliases: ["nom", "fournisseur", "raison sociale", "societe", "nom du fournisseur", "denomination", "tiers", "name"],
    required: true,
  },
  { key: "siret", label: "SIRET", aliases: ["siret", "n siret", "numero siret"] },
  {
    key: "vatNumber",
    label: "N° de TVA",
    aliases: ["tva", "n tva", "numero de tva", "tva intracommunautaire", "tva intra", "vat"],
  },
  { key: "contactName", label: "Contact", aliases: ["contact", "interlocuteur", "commercial", "representant"] },
  { key: "email", label: "E-mail", aliases: ["email", "e mail", "mail", "adresse email", "courriel"] },
  { key: "phone", label: "Téléphone", aliases: ["telephone", "tel", "portable", "mobile", "phone"] },
  { key: "addressLine", label: "Adresse", aliases: ["adresse", "rue", "address"] },
  { key: "postalCode", label: "Code postal", aliases: ["code postal", "cp", "postal code"] },
  { key: "city", label: "Ville", aliases: ["ville", "commune", "city"] },
  {
    key: "paymentTermsDays",
    label: "Délai de paiement (jours)",
    aliases: ["delai de paiement", "delai paiement", "conditions de paiement", "echeance jours", "jours"],
  },
];

const norm = (s: string) =>
  normalizeLabelKey(s)
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export type ParsedRow = { line: number; values: Record<string, string> };
export type ParsedFile = { rows: ParsedRow[]; columns: Record<string, string>; headerLine: number };

/** Lit le fichier et associe chaque colonne reconnue à un champ. Les colonnes inconnues sont ignorées. */
export function parseSetupFile(fileName: string, bytes: Uint8Array, fields: FieldDef[]): ParsedFile {
  let table: string[][];
  try {
    table = readTable(fileName, bytes);
  } catch (e) {
    throw new SetupFileError(e instanceof Error ? e.message : "Fichier illisible.");
  }
  const required = fields.filter((f) => f.required);
  for (let h = 0; h < Math.min(10, table.length); h++) {
    const head = (table[h] ?? []).map((c) => norm(String(c ?? "")));
    const columns: Record<string, number> = {};
    for (const f of fields) {
      const idx = head.findIndex(
        (c, i) => c && !Object.values(columns).includes(i) && (f.aliases.includes(c) || norm(f.label) === c),
      );
      if (idx >= 0) columns[f.key] = idx;
    }
    if (!required.every((f) => f.key in columns)) continue;
    const rows: ParsedRow[] = [];
    for (let i = h + 1; i < table.length; i++) {
      const cells = table[i] ?? [];
      if (cells.every((c) => !String(c ?? "").trim())) continue;
      const values: Record<string, string> = {};
      for (const [k, idx] of Object.entries(columns)) values[k] = String(cells[idx] ?? "").trim();
      rows.push({ line: i + 1, values });
    }
    if (rows.length > MAX_SETUP_ROWS) throw new SetupFileError(`Fichier trop long : ${MAX_SETUP_ROWS} lignes au plus.`);
    const labels = Object.fromEntries(
      Object.entries(columns).map(([k, idx]) => [k, String(table[h]![idx] ?? "").trim()]),
    );
    return { rows, columns: labels, headerLine: h + 1 };
  }
  throw new SetupFileError(
    `En-tête introuvable : le fichier doit contenir au moins les colonnes ${required.map((f) => `« ${f.label} »`).join(" et ")}.`,
  );
}

/** Date JJ/MM/AAAA (suivie d'une heure ou non), « 1er février 2026 », JJ-MM-AAAA, AAAA-MM-JJ ou numéro de série Excel → AAAA-MM-JJ ; vide → null ; illisible → undefined. */
export function parseFrDate(raw: string): string | null | undefined {
  const v = jourEnChiffres(raw.trim());
  if (!v) return null;
  let y: number, m: number, d: number;
  let r: RegExpMatchArray | null;
  if ((r = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?: \d{1,2}:\d{2}(?::\d{2})?)?$/)))
    [y, m, d] = [Number(r[3]), Number(r[2]), Number(r[1])];
  else if (/^\d{4,5}$/.test(v)) {
    // Numéro de série Excel (jours depuis le 30/12/1899), calcul en entiers.
    const dt = new Date(Date.UTC(1899, 11, 30) + Number(v) * 86_400_000);
    [y, m, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
  } else return undefined;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return undefined;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Zéros de tête perdus par un tableur (C02-030) : Excel garde « 06 12 34 56 78 » sous la forme 612345678 et « 01000 » sous la
 * forme 1000. Seuls ces deux cas sans ambiguïté sont complétés ; toute autre écriture reste telle quelle.
 */
export const restorePhoneZero = (raw: string) => (/^[1-9]\d{8}$/.test(raw.trim()) ? `0${raw.trim()}` : raw);
export const restorePostalZero = (raw: string) => (/^[1-9]\d{3}$/.test(raw.trim()) ? `0${raw.trim()}` : raw);

/** Sexe ou civilité → F, M ou null. */
export function parseGender(raw: string): "F" | "M" | null {
  const v = norm(raw);
  if (/^(f|femme|feminin|mme|madame|mlle|mademoiselle|mrs|ms|miss)$/.test(v)) return "F";
  if (/^(m|h|homme|masculin|mr|m r|monsieur)$/.test(v)) return "M";
  return null;
}

/** Type de contrat écrit librement (« CDI », « C.D.D. », « Extra »…) → code ALTAIR ; vide → null ; inconnu → undefined. */
export function parseContractKind(raw: string): string | null | undefined {
  // « CDI temps plein » est un CDI ; « CDI temps partiel » reste à préciser : sans ses heures, il passerait pour un plein temps.
  const v = norm(raw)
    .replace(/(?!^)\b(a )?temps (plein|complet)$/, "")
    .replace(/ /g, "");
  if (!v) return null;
  const map: Record<string, string> = {
    cdi: "cdi",
    cdd: "cdd",
    contratadureeindeterminee: "cdi",
    dureeindeterminee: "cdi",
    contratadureedeterminee: "cdd",
    dureedeterminee: "cdd",
    cddu: "extra",
    cddusage: "extra",
    cddextra: "extra",
    cddsaisonnier: "saisonnier",
    contratsaisonnier: "saisonnier",
    contratdapprentissage: "apprentissage",
    contratapprentissage: "apprentissage",
    contratdeprofessionnalisation: "professionnalisation",
    extra: "extra",
    extras: "extra",
    cdddusage: "extra",
    usage: "extra",
    saisonnier: "saisonnier",
    saison: "saisonnier",
    apprentissage: "apprentissage",
    apprenti: "apprentissage",
    professionnalisation: "professionnalisation",
    contratpro: "professionnalisation",
    pro: "professionnalisation",
    stage: "stage",
    stagiaire: "stage",
    dirigeant: "dirigeant",
    gerant: "dirigeant",
  };
  return valeurDe(map, v);
}

/** Motif de CDD écrit librement → code ; vide → null ; inconnu → undefined. */
export function parseCddReason(raw: string): string | null | undefined {
  const v = norm(raw);
  if (!v) return null;
  if (v.includes("remplac")) return "remplacement";
  if (v.includes("accroissement") || v.includes("surcroit")) return "accroissement";
  if (v.includes("saison")) return "saisonnier";
  if (v.includes("usage") || v.includes("extra")) return "usage";
  return undefined;
}

/** Nombre écrit à la française (« 35 », « 11,88 € », « 39 h ») → chaîne décimale « 11.88 » ; vide → null ; illisible → undefined. */
export function parseFrDecimal(raw: string): string | null | undefined {
  const v = euroCents(raw.replace(/(\/|\bpar)\s*(h|heures?|sem|semaines?)\.?\s*$/i, ""))
    .replace(/\s|€|eur|h$|heures?$/gi, "")
    .replace(",", ".")
    .trim();
  if (!v) return null;
  return /^\d+(\.\d+)?$/.test(v) ? v : undefined;
}

/** Comme `norm`, mais garde les autres alphabets : « 李伟 » et « 王芳 » devenaient tous deux vides, donc pris pour la même personne. */
const persNorm = (s: string) =>
  sansAccent(s)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Clé de dédoublonnage d'une personne : prénom + nom, sans accents ni casse. */
export const personKey = (first: string, last: string) => `${persNorm(first)}|${persNorm(last)}`;
export const nameKey = (s: string) => persNorm(s);
