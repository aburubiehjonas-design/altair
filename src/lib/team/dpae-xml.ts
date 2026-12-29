/**
 * Fichier DPAE officiel au format XML « 120 » de l'URSSAF (v0.338), fabriqué depuis la fiche salarié et le contrat.
 * Fonctions pures et testées. Sources lues le 10/12/2026 :
 *  - schéma DUE_Upload.xsd et exemples du paquet https://www.due.urssaf.fr/static_declarant/upload/DPAE_par_telechargement_xml.zip
 *    (ordre des balises, longueurs : nom 32, prénom 16, commune de l'employeur 24, code URSSAF 3, service de santé 3 chiffres,
 *    période d'essai 3 chiffres, NIR 13 + clé 2) ;
 *  - « API DPAE RG, principes de fonctionnement » (https://www.dpae-edi.urssaf.fr/5491-API-DPAE-Fonctionnement.pdf) :
 *    contrôles de norme et leurs codes (31 nom, 32 prénom, 33 naissance, 34 lieu, 35 embauche, 38 NIR, 44 contrat, 46 fin de CDD,
 *    47 département, 50 santé au travail, 02 code URSSAF, 03 NAF, 05 raison sociale, 06 adresse, 07 code postal, 08 commune) ;
 *  - FAQ API DPAE (https://www.dpae-edi.urssaf.fr/5493-API-DPAE-FAQ.pdf) : indicateur de test 1, dépôt réel 120.
 * Un fichier de test (indicateur 1) est contrôlé par l'URSSAF mais n'enregistre aucune embauche.
 */
import { codePostalSerre } from "@/lib/contact";
import { sansAccent } from "@/lib/format/sans-accent";

/** Données d'une DPAE, déjà structurées (aucune valeur inventée : un champ absent reste null et bloque). */
export interface DpaeXmlInput {
  employer: {
    siret: string | null;
    legalName: string;
    apeCode: string | null;
    urssafCode: string | null;
    street: string | null;
    postalCode: string | null;
    city: string | null;
    phone?: string | null;
  };
  employee: {
    birthName: string;
    usualName: string | null;
    firstName: string;
    gender: string | null;
    nir: string | null;
    birthDate: string | null;
    birthPlace: string | null;
    birthDepartment: string | null;
  };
  contract: {
    nature: "CDI" | "CDD";
    startDate: string;
    hireTime: string | null;
    endDate: string | null;
    healthServiceCode: string | null;
    trialDays: number | null;
  };
}

export interface DpaeAnomaly {
  code: string;
  field: string;
  message: string;
}

/** Majuscules sans accents, caractères hors liste remplacés par une espace, espaces réduites. */
export function urssafText(v: string | null | undefined, allowed: RegExp): string {
  const s = sansAccent(v ?? "").toUpperCase();
  return s
    .split("")
    .map((ch) => (allowed.test(ch) ? ch : " "))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}
const NAME_CHARS = /[A-Z' .&-]/; // nom et prénom du salarié (codes 31, 32)
const PLACE_CHARS = /[A-Z0-9 .'-]/; // lieu de naissance (code 34)
const ORG_CHARS = /[A-Z0-9 !#$%&'()*+,\-./:;<=>?@]/; // raison sociale, adresse, commune (codes 05, 06, 08)

/** NIR saisi avec ou sans espaces : 13 caractères + clé facultative (2A/2B acceptés pour la Corse). */
export function splitNir(nir: string | null): { id: string; key: string | null } | null {
  const s = (nir ?? "").replace(/\s+/g, "").toUpperCase();
  if (!/^[12][0-9]{4}(?:[0-9]{2}|2A|2B)[0-9]{6}(?:[0-9]{2})?$/.test(s)) return null;
  return { id: s.slice(0, 13), key: s.length === 15 ? s.slice(13) : null };
}

/** Clé du NIR (97 − n mod 97, Corse : 2A → 19, 2B → 18). */
export function nirKeyValid(id: string, key: string): boolean {
  const n = BigInt(id.replace("2A", "19").replace("2B", "18"));
  return Number(97n - (n % 97n)) === Number(key);
}

const isDate = (d: string | null) =>
  !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`));
const addYears = (d: string, y: number) => `${Number(d.slice(0, 4)) + y}${d.slice(4)}`;

/** Un nom écrit seulement en chinois, arabe ou cyrillique n'a aucune lettre acceptée par l'URSSAF : on dit quoi faire. */
const manque = (champ: string, v: string | null | undefined) =>
  v?.trim()
    ? `${champ} du salarié à écrire en lettres latines, comme sur la pièce d'identité ou le titre de séjour.`
    : `${champ} du salarié absent.`;

type Noter = (code: string, field: string, message: string) => void;

/** L'établissement : SIRET, codes de l'URSSAF, raison sociale et adresse. */
function employeurCheck(em: DpaeXmlInput["employer"], add: Noter): void {
  const postal = codePostalSerre(em.postalCode);
  if (!em.siret || !/^\d{14}$/.test(em.siret))
    add("01", "siret", "SIRET de l'établissement absent ou invalide (14 chiffres).");
  if (!em.urssafCode || !/^[0-9A-Z]{3}$/.test(em.urssafCode))
    add(
      "02",
      "urssafCode",
      "Code URSSAF de l'établissement absent (3 caractères, sur un accusé de DPAE ou la liste de l'URSSAF).",
    );
  const ape = (em.apeCode ?? "").replace(/[.\s]/g, "").toUpperCase();
  if (!/^\d{4}[A-Z]?$/.test(ape)) add("03", "apeCode", "Code APE (NAF) absent ou invalide.");
  if (!urssafText(em.legalName, ORG_CHARS)) add("05", "legalName", "Raison sociale absente.");
  if (!urssafText(em.street, ORG_CHARS)) add("06", "street", "Adresse de l'établissement absente.");
  if (!postal || !/^\d{5}$/.test(postal) || postal === "00000")
    add("07", "postalCode", "Code postal de l'établissement invalide (5 chiffres).");
  if (!urssafText(em.city, ORG_CHARS)) add("08", "city", "Commune de l'établissement absente.");
}

/** Le numéro de sécurité sociale : sa clé, le sexe et la date de naissance qu'il porte. */
function nirCheck(p: DpaeXmlInput["employee"], nir: string, add: Noter): void {
  const n = splitNir(nir);
  if (!n) add("38", "nir", "Numéro de sécurité sociale invalide (13 ou 15 caractères).");
  else {
    if (n.key && !nirKeyValid(n.id, n.key)) add("38", "nir", "Clé du numéro de sécurité sociale invalide.");
    if ((p.gender === "M" && n.id[0] !== "1") || (p.gender === "F" && n.id[0] !== "2"))
      add("38", "nir", "Le numéro de sécurité sociale ne correspond pas au sexe.");
    if (
      isDate(p.birthDate) &&
      n.id.slice(1, 5) !== `${p.birthDate!.slice(2, 4)}${p.birthDate!.slice(5, 7)}` &&
      !/^\d\d(2\d|3\d|4[0-2]|99)$/.test(n.id.slice(1, 5))
    )
      add("38", "nir", "Le numéro de sécurité sociale ne correspond pas à la date de naissance.");
  }
}

/** L'embauche : dates, heure, service de santé au travail et période d'essai. */
function contratCheck(c: DpaeXmlInput["contract"], today: string, add: Noter): void {
  if (!isDate(c.startDate) || c.startDate < addYears(today, -1) || c.startDate > addYears(today, 1))
    add("35", "startDate", "Date d'embauche invalide (ni plus d'un an dans le passé, ni plus d'un an dans le futur).");
  if (!c.hireTime || !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.hireTime))
    add("35", "hireTime", "Heure d'embauche absente (HH:MM).");
  if (c.nature === "CDD" && (!isDate(c.endDate) || c.endDate! < c.startDate))
    add("46", "endDate", "Date de fin du CDD absente ou antérieure à l'embauche.");
  if (!c.healthServiceCode || !/^\d{3}$/.test(c.healthServiceCode))
    add(
      "50",
      "healthServiceCode",
      "Code du service de santé au travail absent (3 chiffres, liste de l'URSSAF ou ancien accusé de DPAE).",
    );
  if (c.trialDays !== null && (c.trialDays < 0 || c.trialDays > 999))
    add("99", "trialDays", "Période d'essai hors limites (999 jours au plus).");
}

/** Contrôles de norme de l'URSSAF appliqués avant l'envoi, avec le code d'erreur que renverrait l'URSSAF. */
export function dpaeXmlCheck(x: DpaeXmlInput, today: string): DpaeAnomaly[] {
  const a: DpaeAnomaly[] = [];
  const add: Noter = (code, field, message) => a.push({ code, field, message });
  const { employer: em, employee: p, contract: c } = x;
  employeurCheck(em, add);
  if (!urssafText(p.birthName, NAME_CHARS)) add("31", "birthName", manque("Nom de naissance", p.birthName));
  if (!urssafText(p.firstName, NAME_CHARS)) add("32", "firstName", manque("Prénom", p.firstName));
  if (!isDate(p.birthDate) || p.birthDate! >= today)
    add(
      "33",
      "birthDate",
      "Date de naissance du salarié absente ou incomplète : choisissez le jour, le mois et l'année.",
    );
  if (!urssafText(p.birthPlace, PLACE_CHARS)) add("34", "birthPlace", "Commune de naissance du salarié absente.");
  if (p.gender !== "F" && p.gender !== "M") add("43", "gender", "Sexe du salarié absent (femme ou homme).");
  if (p.nir) nirCheck(p, p.nir, add);
  if (!p.birthDepartment || !/^(0[1-9]|[1-8]\d|9[0-5]|2[AB]|97\d?|98\d?|99)$/.test(p.birthDepartment))
    add("47", "birthDepartment", "Département de naissance absent (99 si né à l'étranger).");
  contratCheck(c, today, add);
  return a;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const tag = (name: string, v: string) => `<${name}>${esc(v)}</${name}>`;

/**
 * Fichier XML d'une DPAE. `test: true` pose l'indicateur 1 (contrôlé, jamais enregistré) ; `false` pose 120 (déclaration réelle).
 * Lève une erreur si un contrôle de norme échoue : on n'envoie jamais un fichier que l'URSSAF rejetterait.
 */
export function buildDpaeXml(x: DpaeXmlInput, opts: { test: boolean; today: string }): string {
  const anomalies = dpaeXmlCheck(x, opts.today);
  if (anomalies.length) throw new Error(`DPAE incomplète : ${anomalies.map((a) => a.message).join(" ")}`);
  const { employer: em, employee: p, contract: c } = x;
  const org = (v: string | null, max: number) => urssafText(v, ORG_CHARS).slice(0, max).trim();
  const birthName = urssafText(p.birthName, NAME_CHARS).slice(0, 32).trim();
  const usual = urssafText(p.usualName, NAME_CHARS).slice(0, 32).trim();
  const firstNames = urssafText(p.firstName, NAME_CHARS).split(" ").filter(Boolean);
  // Deux prénoms au plus, 16 caractères chacun (schéma) ; un prénom composé avec trait d'union reste entier.
  const christian = [firstNames[0], firstNames.slice(1).join(" ")]
    .filter((s): s is string => !!s)
    .map((s) => s.slice(0, 16).trim());
  const nir = splitNir(p.nir);
  // Le téléphone est stocké au format international (+33…, v0.461) : la DPAE attend 10 chiffres nationaux.
  const phone = (em.phone ?? "").replace(/^\s*\+33/, "0").replace(/\D/g, "");
  const lines = [
    `<?xml version="1.0" encoding="ISO-8859-1"?>`,
    `<FR_DUE_Upload xmlns:cct="urn:oasis:names:tc:ubl:CoreComponentTypes:1.0:0.70" xmlns:rxdt="http://www.repxml.org/DataTypes" xmlns:rxorg="http://www.repxml.org/Organization" xmlns:rxpadr="http://www.repxml.org/PostalAddress" xmlns:rxpers="http://www.repxml.org/Person_Identity" xmlns:rxphadr="http://www.repxml.org/PhoneAddress" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`,
    tag("FR_DUE_Upload.Test.Indicator", opts.test ? "1" : "120"),
    `<FR_DuesGroup>`,
    `<FR_Employer>`,
    `<FR_EmployerIdentity>`,
    tag("rxorg:FR_Organization.SIRET.Identifier", em.siret!),
    tag("rxorg:FR_Organization.Designation.Text", org(em.legalName, 32)),
    tag("rxorg:FR_Organization.APE.Code", em.apeCode!.replace(/[.\s]/g, "").toUpperCase()),
    `</FR_EmployerIdentity>`,
    tag("FR_Employer.URSSAF.Code", em.urssafCode!),
    `<FR_EmployerAddress>`,
    tag("rxpadr:FR_PostalAddress.StreetDesignation.Text", org(em.street, 32)),
    tag("rxpadr:FR_PostalAddress.Town.Text", org(em.city, 24)),
    tag("rxpadr:FR_PostalAddress.Postal.Code", codePostalSerre(em.postalCode)!),
    `</FR_EmployerAddress>`,
    ...(phone.length === 10
      ? [
          `<FR_EmployerContact>`,
          `<FR_PhoneNumber>`,
          tag("rxphadr:FR_PhoneAddress.PhoneNumber.Text", phone),
          `</FR_PhoneNumber>`,
          `</FR_EmployerContact>`,
        ]
      : []),
    `</FR_Employer>`,
    `<FR_EmployeeGroup>`,
    `<FR_Employee>`,
    `<FR_EmployeeIdentity>`,
    tag("rxpers:FR_PersonIdentity.Surname.Text", birthName),
    ...(usual && usual !== birthName ? [tag("rxpers:FR_PersonIdentity.UsualName.Text", usual)] : []),
    ...christian.map((n) => tag("rxpers:FR_PersonIdentity.ChristianName.Text", n)),
    tag("rxpers:FR_PersonIdentity.Sex.Code", p.gender === "M" ? "1" : "2"),
    ...(nir
      ? [
          `<rxpers:FR_NNI>`,
          tag("rxpers:FR_NNI.NIR.Identifier", nir.id),
          ...(nir.key ? [tag("rxpers:FR_NNI.NIRKey.Text", nir.key)] : []),
          `</rxpers:FR_NNI>`,
        ]
      : []),
    `<rxpers:FR_Birth>`,
    tag("rxpers:FR_Birth.Date", p.birthDate!),
    tag("rxpers:FR_Birth.Town.Text", urssafText(p.birthPlace, PLACE_CHARS).slice(0, 32).trim()),
    `</rxpers:FR_Birth>`,
    `</FR_EmployeeIdentity>`,
    `<FR_EmployeeComplement>`,
    tag("FR_EmployeeComplement.Birth_Department.Code", p.birthDepartment!),
    `</FR_EmployeeComplement>`,
    `</FR_Employee>`,
    `<FR_Contract>`,
    tag("FR_Contract.StartContract.Date", c.startDate),
    tag("FR_Contract.StartContract.Time", `${c.hireTime}:00`),
    ...(c.nature === "CDD" && c.endDate ? [tag("FR_Contract.EndContract.Date", c.endDate)] : []),
    tag("FR_Contract.Nature.Code", c.nature),
    tag("FR_Contract.HealthService.Text", c.healthServiceCode!),
    ...(c.trialDays ? [tag("FR_Contract.TrialTime.Text", String(c.trialDays))] : []),
    `</FR_Contract>`,
    `</FR_EmployeeGroup>`,
    `</FR_DuesGroup>`,
    `</FR_DUE_Upload>`,
  ];
  return lines.join("\n") + "\n";
}

/** Octets ISO-8859-1 (le texte produit ici est en ASCII après normalisation : un caractère hors Latin-1 est une erreur). */
export function latin1Bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code > 0xff) throw new Error("Caractère hors ISO-8859-1 dans la DPAE.");
    out[i] = code;
  }
  return out;
}
