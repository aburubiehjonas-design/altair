/**
 * Messages de contrôle des formulaires en français (audit du 23/12, tour 41). Quand un schéma zod ne précise pas son
 * message, zod répond en anglais : « Too big: expected string to have <=120 characters » s'affichait tel quel à l'écran.
 * `installerRefusEnFrancais` règle zod une fois pour toutes au démarrage du serveur ; le message écrit dans un schéma
 * (« Date invalide ») garde la priorité. Aucun import de zod : le réglage est lu sur `globalThis`, commun à tous les fichiers du serveur.
 *
 * Le champ fautif est nommé (C07-102) : « Texte trop long » sous une fiche de sept champs ne disait pas lequel corriger.
 */
import { FIELD } from "@/lib/compliance/journal-fields";

export type Refus = {
  code?: string;
  origin?: string;
  format?: string;
  input?: unknown;
  maximum?: number | bigint;
  minimum?: number | bigint;
  exact?: boolean;
  /** Type attendu (« number », « int »). */
  expected?: string;
  /** Champ facultatif : un refus par forme possible (vide, absent, nombre). */
  errors?: readonly (readonly { code?: string; expected?: string }[])[];
  /** Champ refusé : ["lignes", 2, "quantity"]. */
  path?: readonly PropertyKey[];
};

const n = (v: number | bigint) => v.toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, "\u00a0");
const compte = (v: number | bigint, mot: string) => `${n(v)} ${mot}${v > 1 ? "s" : ""}`;
/** « 9 007 199 254 740 991 » (limite technique des entiers) n'aide personne. */
const lisible = (v: number | bigint) => v < 1e12 && v > -1e12;

const FORMATS: Record<string, string> = {
  email: "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
  url: "Adresse Internet mal écrite (ex. https://www.exemple.fr).",
  date: "Date incomplète : choisissez le jour, le mois et l'année.",
  datetime: "Date ou heure incomplète : choisissez le jour et l'heure.",
  time: "Heure incomplète : écrivez-la comme 14:30.",
};

const VIDE = "Un champ obligatoire est vide.";
const PERIME = "Un choix n'est plus possible : rechargez la page, puis recommencez.";

const vide = (v: unknown) => v === undefined || v === null || v === "";

/** « abc » ou « 12,5 » dans une case de nombre : recharger la page n'y changeait rien (C07-252). */
function nombreAttendu(r: Refus): string | null {
  const refus = r.code === "invalid_union" ? (r.errors ?? []).flat() : [r];
  const attendu = refus.find((x) => x.code === "invalid_type" && (x.expected === "number" || x.expected === "int"));
  if (!attendu || (typeof r.input !== "string" && typeof r.input !== "number")) return null;
  return attendu.expected === "int"
    ? "Nombre entier attendu, sans virgule."
    : "Nombre attendu, en chiffres et sans virgule.";
}

function motif(r: Refus): string {
  const texte = r.origin === "string";
  const liste = r.origin === "array" || r.origin === "set";
  if (r.code === "too_big" && r.maximum !== undefined) {
    const max = r.maximum;
    if (texte) {
      const tape = typeof r.input === "string" ? ` (${n(r.input.length)} tapés)` : "";
      return `Texte trop long : ${compte(max, "caractère")} au plus${tape}.`;
    }
    if (liste) return `Trop d'éléments : ${n(max)} au plus.`;
    if (r.origin === "date") return "Date trop lointaine.";
    return lisible(max) ? `Nombre trop grand : ${n(max)} au plus.` : "Nombre trop grand.";
  }
  if (r.code === "too_small" && r.minimum !== undefined) {
    const min = r.minimum;
    if (texte) return vide(r.input) ? VIDE : `Texte trop court : ${compte(min, "caractère")} au moins.`;
    if (liste) return min > 1 ? `Choisissez au moins ${n(min)} éléments.` : "Choisissez au moins un élément.";
    if (r.origin === "date") return "Date trop ancienne.";
    return lisible(min) ? `Nombre trop petit : ${n(min)} au moins.` : "Nombre trop petit.";
  }
  if (vide(r.input) && r.code !== "custom") return VIDE;
  if (r.code === "invalid_format")
    return FORMATS[r.format ?? ""] ?? "Un champ n'est pas rempli comme attendu : vérifiez votre saisie.";
  if (r.code === "not_multiple_of") return "Nombre trop précis : enlevez des décimales.";
  return nombreAttendu(r) ?? PERIME;
}

/** Champs saisis à l'écran qui ne sont pas au journal sous ce nom. Un champ absent des deux listes garde le message général. */
const CHAMPS: Record<string, string> = {
  nom: "nom",
  prenom: "prénom",
  password: "mot de passe",
  orgName: "nom du compte",
  senderName: "nom affiché de l'expéditeur",
  appPassword: "mot de passe d'application",
  representativeName: "nom du représentant",
  representativeTitle: "fonction du représentant",
  registeredAddress: "adresse du siège",
  rcsCity: "ville du RCS",
  urssaf: "URSSAF de rattachement",
  urssafNumber: "numéro de cotisant URSSAF",
  urssafCode: "code URSSAF",
  pensionFund: "caisse de retraite",
  healthInsurer: "mutuelle",
  welfareFund: "prévoyance",
  occupationalHealth: "service de santé au travail",
  occupationalHealthCode: "code du service de santé au travail",
  mobilityArea: "secteur géographique",
  socialSecurity: "numéro de sécurité sociale",
  iban: "IBAN",
  caption: "texte de la publication",
  message: "message",
  smsText: "texte du SMS",
  keyword: "mot-clé",
  groupName: "nom du groupe",
  rewardLabel: "récompense",
  menuUrl: "lien du menu",
  priceRange: "gamme de prix",
  dishes: "plats",
  symptoms: "symptômes",
  sickCount: "nombre de personnes malades",
  measured: "température mesurée",
  maxMinutes: "durée maximale",
  maxQuantityKg: "quantité maximale",
  renewYears: "validité en années",
  slotMinutes: "durée d'un créneau",
  slotCapacity: "couverts par créneau",
  serviceCapacity: "couverts par service",
  maxCovers: "nombre de couverts au plus",
  invoiceRef: "numéro de facture",
  quoteRef: "numéro de devis",
  orderedQuantity: "quantité commandée",
  offerPriceHt: "prix HT",
  packCount: "nombre par colis",
  riseWindowDays: "nombre de jours comparés",
  visitsPerReward: "nombre de passages",
  visitsPerYear: "nombre de passages par an",
  radiusM: "distance autorisée",
  growthPct: "évolution en %",
  impactPct: "effet en %",
  typedName: "nom retapé",
};

/** « Raison sociale », « Quantité (ligne 3) » ; null quand le champ n'a pas de nom français. */
function champ(path: Refus["path"]): string | null {
  const cle = path?.findLast((x) => typeof x === "string");
  if (typeof cle !== "string") return null;
  const liste = [CHAMPS, FIELD].find((l) => Object.hasOwn(l, cle));
  if (!liste) return null;
  const nom = liste[cle]!;
  const ligne = path!.findLast((x) => typeof x === "number");
  return nom.charAt(0).toUpperCase() + nom.slice(1) + (ligne === undefined ? "" : ` (ligne ${ligne + 1})`);
}

export function refusEnFrancais(r: Refus): string {
  const m = motif(r);
  const nom = champ(r.path);
  if (!nom || m === PERIME) return m;
  if (m === VIDE) return `${nom} : à remplir.`;
  // Un seul « : » par phrase : « Nom : texte trop long, 120 caractères au plus ».
  return `${nom} : ${m.charAt(0).toLowerCase()}${m.slice(1).replace(" : ", ", ")}`;
}

type Reglage = { customError?: (r: Refus) => string };

export function installerRefusEnFrancais(): void {
  const g = globalThis as { __zod_globalConfig?: Reglage };
  (g.__zod_globalConfig ??= {}).customError = refusEnFrancais;
}
