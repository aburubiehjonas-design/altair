/**
 * Fiche complète d'une société et d'un établissement à partir d'un SIRET (ou d'un SIREN), lue dans l'annuaire public des
 * entreprises (recherche-entreprises.api.gouv.fr, gratuit, sans clé). Sert au remplissage automatique de « Structure et
 * administration » (société, établissement) et des « Mentions employeur ».
 *
 * Ce que l'annuaire ne publie pas n'est jamais inventé : capital social et greffe du RCS restent à saisir. L'URSSAF de
 * rattachement est seulement DÉDUITE du département de l'établissement (réseau des URSSAF régionales) et signalée comme telle.
 * Seul le numéro tapé est envoyé à l'annuaire.
 */
import { codePostalSerre } from "@/lib/contact";
import { appelExterne } from "@/lib/http/appel-externe";
import { DIRECTORY_URL, DirectoryError, type DirectoryFetcher } from "./company-directory";
import { compactDigits, isValidSiren, isValidSiret } from "./identifiers";
import { apeInForce, parisDay } from "./naf";
import { valeurDe } from "@/lib/format/dictionnaire";

export interface CompanyFacts {
  /** SIRET de l'établissement trouvé (celui tapé, ou le siège si un SIREN a été tapé). */
  siret: string;
  siren: string;
  legalName: string;
  /** Libellé de la forme juridique (ex. « SAS », « SARL ») ; null si le code INSEE est inconnu d'ALTAIR. */
  legalForm: string | null;
  legalFormCode: string | null;
  /** Numéro de TVA intracommunautaire publié par l'annuaire, sinon calculé depuis le SIREN (clé officielle). */
  vatNumber: string;
  vatComputed: boolean;
  /** Date de création de la société (AAAA-MM-JJ). */
  createdOn: string | null;
  /** Tranche d'effectif salarié INSEE en clair (ex. « 10 à 19 salariés »). */
  headcount: string | null;
  /** Adresse du siège social, sur une ligne. */
  registeredAddress: string | null;
  /** Enseigne ou nom commercial de l'établissement. */
  tradeName: string | null;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  department: string | null;
  apeCode: string | null;
  idcc: string | null;
  /** Établissement fermé (état administratif « F »). */
  closed: boolean;
  /** Société cessée (date de fermeture renseignée ou état « C »). */
  companyClosed: boolean;
  /** Représentant légal : personne physique (prénom NOM) ou société (dénomination), avec sa qualité. */
  representative: { name: string; title: string | null; isCompany: boolean } | null;
  /** URSSAF régionale déduite du département de l'établissement (à vérifier sur un bordereau). */
  urssaf: string | null;
}

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const title = (s: string) =>
  s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase());

/** Formes juridiques les plus courantes (nomenclature INSEE des catégories juridiques, niveau III). */
const LEGAL_FORMS: Record<string, string> = {
  "1000": "Entrepreneur individuel",
  "5202": "SNC",
  "5306": "SCS",
  "5308": "SCA",
  "5485": "SELARL",
  "5498": "EURL",
  "5499": "SARL",
  "5599": "SA",
  "5699": "SA à directoire",
  "5710": "SAS",
  "5720": "SASU",
  "5785": "SELAS",
  "6540": "SCI",
  "6599": "Société civile",
  "9220": "Association",
};
const LEGAL_FORM_FAMILY: Record<string, string> = {
  "10": "Entrepreneur individuel",
  "54": "SARL",
  "55": "SA",
  "56": "SA",
  "57": "SAS",
  "65": "Société civile",
  "92": "Association",
};

export function legalFormLabel(code: string | null): string | null {
  if (!code) return null;
  return valeurDe(LEGAL_FORMS, code) ?? valeurDe(LEGAL_FORM_FAMILY, code.slice(0, 2)) ?? null;
}

/** Tranches d'effectif salarié INSEE. « NN » = non employeuse ou non renseignée. */
const HEADCOUNT: Record<string, string> = {
  "00": "0 salarié",
  "01": "1 ou 2 salariés",
  "02": "3 à 5 salariés",
  "03": "6 à 9 salariés",
  "11": "10 à 19 salariés",
  "12": "20 à 49 salariés",
  "21": "50 à 99 salariés",
  "22": "100 à 199 salariés",
  "31": "200 à 249 salariés",
  "32": "250 à 499 salariés",
  "41": "500 à 999 salariés",
  "42": "1 000 à 1 999 salariés",
  "51": "2 000 à 4 999 salariés",
  "52": "5 000 à 9 999 salariés",
  "53": "10 000 salariés et plus",
};

/** TVA intracommunautaire française : FR + clé (12 + 3 × (SIREN mod 97)) mod 97 + SIREN. */
export function vatFromSiren(siren: string): string {
  const key = (12 + 3 * (Number(siren) % 97)) % 97;
  return `FR${String(key).padStart(2, "0")}${siren}`;
}

/**
 * URSSAF régionales (22 en métropole, sur les anciennes régions) et caisses d'outre-mer, par département.
 * Liste relevée le 08/12/2026 (annuaire des organismes, fiche-paie.net, et réseau Urssaf). La Lozère relève de la CCSS de la Lozère.
 */
const URSSAF_BY_DEPT: [string, string[]][] = [
  ["URSSAF Alsace", ["67", "68"]],
  ["URSSAF Aquitaine", ["24", "33", "40", "47", "64"]],
  ["URSSAF Auvergne", ["03", "15", "43", "63"]],
  ["URSSAF Bourgogne", ["21", "58", "71", "89"]],
  ["URSSAF Bretagne", ["22", "29", "35", "56"]],
  ["URSSAF Centre-Val de Loire", ["18", "28", "36", "37", "41", "45"]],
  ["URSSAF Champagne-Ardenne", ["08", "10", "51", "52"]],
  ["URSSAF Corse", ["2A", "2B", "20"]],
  ["URSSAF Franche-Comté", ["25", "39", "70", "90"]],
  ["URSSAF Île-de-France", ["75", "77", "78", "91", "92", "93", "94", "95"]],
  ["URSSAF Languedoc-Roussillon", ["11", "30", "34", "66"]],
  ["CCSS de la Lozère", ["48"]],
  ["URSSAF Limousin", ["19", "23", "87"]],
  ["URSSAF Lorraine", ["54", "55", "57", "88"]],
  ["URSSAF Midi-Pyrénées", ["09", "12", "31", "32", "46", "65", "81", "82"]],
  ["URSSAF Nord - Pas-de-Calais", ["59", "62"]],
  ["URSSAF Normandie", ["14", "27", "50", "61", "76"]],
  ["URSSAF Pays de la Loire", ["44", "49", "53", "72", "85"]],
  ["URSSAF Picardie", ["02", "60", "80"]],
  ["URSSAF Poitou-Charentes", ["16", "17", "79", "86"]],
  ["URSSAF Provence-Alpes-Côte d'Azur", ["04", "05", "06", "13", "83", "84"]],
  ["URSSAF Rhône-Alpes", ["01", "07", "26", "38", "42", "69", "73", "74"]],
  ["CGSS de la Guadeloupe", ["971"]],
  ["CGSS de la Martinique", ["972"]],
  ["CGSS de la Guyane", ["973"]],
  ["CGSS de La Réunion", ["974"]],
  ["CSS de Mayotte", ["976"]],
];
const URSSAF_INDEX = new Map(URSSAF_BY_DEPT.flatMap(([name, depts]) => depts.map((d) => [d, name] as const)));

/** Département d'un code postal (Corse 20 → 2A/2B, outre-mer sur 3 chiffres). */
export function departmentOf(brut: string | null): string | null {
  const postalCode = codePostalSerre(brut);
  if (!postalCode || !/^\d{5}$/.test(postalCode)) return null;
  if (postalCode.startsWith("97")) return postalCode.slice(0, 3);
  if (postalCode.startsWith("20")) return Number(postalCode) < 20200 ? "2A" : "2B";
  return postalCode.slice(0, 2);
}
/** Restaurant d'outre-mer (97x, 98x sauf Monaco) : ALTAIR compte pourtant à l'heure de Paris, sa fiche le dit (C07-230). */
export function horsHeureDeParis(brut: string | null): boolean {
  const cp = codePostalSerre(brut) ?? "";
  return /^(97|98)\d{3}$/.test(cp) && !cp.startsWith("980");
}
/** Noms d'URSSAF régionales qu'ALTAIR déduit d'une adresse. */
export const URSSAF_REGIONALES: ReadonlySet<string> = new Set(URSSAF_INDEX.values());
export const urssafForDepartment = (dept: string | null) => (dept ? (URSSAF_INDEX.get(dept) ?? null) : null);

function street(e: Obj): string | null {
  const parts = [str(e.numero_voie), str(e.indice_repetition), str(e.type_voie), str(e.libelle_voie)].filter(Boolean);
  if (parts.length && str(e.libelle_voie))
    return title([parts.join(" "), str(e.complement_adresse)].filter(Boolean).join(", "));
  const a = str(e.adresse);
  if (!a) return null;
  const cp = str(e.code_postal),
    city = str(e.libelle_commune);
  const cut =
    cp && city ? a.replace(new RegExp(`\\s*${cp}\\s+${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i"), "") : a;
  return cut.trim() ? title(cut.trim()) : null;
}

function representativeOf(res: Obj): CompanyFacts["representative"] {
  // Les commissaires aux comptes figurent parmi les « dirigeants » de l'annuaire : jamais repris comme représentant légal.
  const list = arr(res.dirigeants)
    .map(obj)
    .filter((d): d is Obj => !!d && !/commissaire/i.test(str(d.qualite) ?? ""));
  const d = list[0];
  if (!d) return null;
  if (str(d.type_dirigeant) === "personne morale") {
    const name = str(d.denomination);
    return name ? { name: title(name), title: str(d.qualite), isCompany: true } : null;
  }
  const nom = str(d.nom);
  if (!nom) return null;
  const prenom = str(d.prenoms)?.split(/\s+/)[0];
  return {
    name: [prenom ? title(prenom) : null, nom.toUpperCase()].filter(Boolean).join(" "),
    title: str(d.qualite),
    isCompany: false,
  };
}

/** Lit la réponse de l'annuaire : l'établissement au SIRET demandé, ou le siège pour un SIREN. null si rien ne correspond. */
export function parseCompanyFacts(json: unknown, number: string, today = parisDay()): CompanyFacts | null {
  const wantSiren = number.length === 9;
  for (const r of arr(obj(json)?.results)) {
    const res = obj(r);
    if (!res) continue;
    const siren = str(res.siren) ?? (wantSiren ? number : number.slice(0, 9));
    const siege = obj(res.siege);
    const e = wantSiren
      ? siren === number
        ? siege
        : null
      : ([...arr(res.matching_etablissements), res.siege].map(obj).find((c) => c && str(c.siret) === number) ?? null);
    if (!e) continue;
    const siret = str(e.siret);
    if (!siret) continue;
    const postalCode = str(e.code_postal);
    const city = str(e.libelle_commune);
    const department = str(e.departement) ?? departmentOf(postalCode);
    const ape = str(e.activite_principale);
    const idcc =
      arr(e.liste_idcc)
        .map(str)
        .find((x): x is string => !!x && /^\d{4}$/.test(x) && x !== "9999") ?? null;
    const code = str(res.nature_juridique);
    const tva = arr(res.tva)
      .map(str)
      .find((x): x is string => !!x && /^FR[0-9A-Z]{2}\d{9}$/.test(x));
    const siegeLine = siege
      ? [
          street(siege),
          [str(siege.code_postal), str(siege.libelle_commune) ? title(str(siege.libelle_commune)!) : null]
            .filter(Boolean)
            .join(" "),
        ]
          .filter(Boolean)
          .join(", ")
      : "";
    const tranche = str(res.tranche_effectif_salarie);
    const trade = arr(e.liste_enseignes).map(str).find(Boolean) ?? str(e.nom_commercial) ?? str(res.sigle);
    return {
      siret,
      siren,
      legalName: str(res.nom_raison_sociale) ?? str(res.nom_complet) ?? "",
      legalForm: legalFormLabel(code),
      legalFormCode: code,
      vatNumber: tva ?? vatFromSiren(siren),
      vatComputed: !tva,
      createdOn: str(res.date_creation),
      headcount: tranche ? (HEADCOUNT[tranche] ?? null) : null,
      registeredAddress: siegeLine || null,
      tradeName: trade ? title(trade) : null,
      addressLine: street(e),
      postalCode,
      city: city ? title(city) : null,
      department,
      apeCode: apeInForce(ape, str(e.activite_principale_naf25), today),
      idcc,
      closed: str(e.etat_administratif) === "F",
      companyClosed: !!str(res.date_fermeture) || str(res.etat_administratif) === "C",
      representative: representativeOf(res),
      urssaf: urssafForDepartment(department),
    };
  }
  return null;
}

const defaultFetcher: DirectoryFetcher = async (url) => {
  const r = await appelExterne(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  return { ok: r.ok, status: r.status, json: () => r.json() };
};

/** Cherche un SIRET (14 chiffres) ou un SIREN (9 chiffres) dans l'annuaire. Lève DirectoryError (numéro invalide, service indisponible). */
export async function lookupCompanyFacts(
  raw: string,
  fetcher: DirectoryFetcher = defaultFetcher,
): Promise<CompanyFacts | null> {
  const n = compactDigits(raw) ?? "";
  if (!(n.length === 14 ? isValidSiret(n) : n.length === 9 ? isValidSiren(n) : false))
    throw new DirectoryError(
      "Numéro invalide : un SIRET (14 chiffres) ou un SIREN (9 chiffres) avec une clé de contrôle valide.",
    );
  let res: Awaited<ReturnType<DirectoryFetcher>>;
  try {
    res = await fetcher(`${DIRECTORY_URL}?q=${n}&page=1&per_page=5`);
  } catch {
    throw new DirectoryError(
      "Annuaire des entreprises injoignable pour le moment : réessayez plus tard ou remplissez la fiche à la main.",
    );
  }
  if (res.status === 429)
    throw new DirectoryError("Annuaire des entreprises très sollicité : réessayez dans une minute.");
  if (!res.ok)
    throw new DirectoryError(`Annuaire des entreprises indisponible (code ${res.status}) : réessayez plus tard.`);
  return parseCompanyFacts(await res.json(), n);
}
