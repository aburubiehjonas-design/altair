/**
 * Annuaire de l'établissement (Administratif, v0.801) : métiers proposés, numéros nationaux, mise en forme du téléphone et
 * métier déduit du code APE. Données pures : aucune société n'est proposée ni inventée par ALTAIR.
 */
export const TRADE_GROUPS = [
  { code: "depannage", label: "Dépannage" },
  { code: "entretien", label: "Entretien" },
  { code: "conseil", label: "Conseil" },
] as const;
export type TradeGroup = (typeof TRADE_GROUPS)[number]["code"];

export const CONTACT_TRADES = [
  { code: "froid", label: "Froid et climatisation", short: "Froid", group: "depannage", urgent: true },
  { code: "plomberie", label: "Plomberie", short: "Plombier", group: "depannage", urgent: true },
  { code: "electricite", label: "Électricité", short: "Électricien", group: "depannage", urgent: true },
  { code: "gaz", label: "Gaz et cuisson", short: "Gaz", group: "depannage", urgent: true },
  { code: "caisse", label: "Caisse", short: "Caisse", group: "depannage", urgent: true },
  { code: "serrurerie", label: "Serrurerie et vitrerie", short: "Serrurier", group: "depannage", urgent: true },
  { code: "informatique", label: "Informatique et internet", short: "Internet", group: "depannage", urgent: false },
  { code: "alarme", label: "Alarme et caméras", short: "Alarme", group: "depannage", urgent: true },
  { code: "hotte", label: "Hotte et ramonage", short: "Hotte", group: "entretien", urgent: false },
  { code: "nuisibles", label: "Nuisibles", short: "Nuisibles", group: "entretien", urgent: false },
  {
    code: "incendie",
    label: "Extincteurs et sécurité incendie",
    short: "Extincteurs",
    group: "entretien",
    urgent: false,
  },
  { code: "materiel", label: "Matériel de cuisine", short: "Matériel", group: "entretien", urgent: false },
  { code: "menage", label: "Nettoyage des locaux", short: "Nettoyage", group: "entretien", urgent: false },
  { code: "linge", label: "Linge", short: "Linge", group: "entretien", urgent: false },
  { code: "dechets", label: "Déchets et huiles usagées", short: "Déchets", group: "entretien", urgent: false },
  { code: "laboratoire", label: "Laboratoire d'analyses", short: "Laboratoire", group: "entretien", urgent: false },
  { code: "comptable", label: "Expert-comptable", short: "Comptable", group: "conseil", urgent: false },
  { code: "assurance", label: "Assurance", short: "Assurance", group: "conseil", urgent: true },
  { code: "banque", label: "Banque", short: "Banque", group: "conseil", urgent: false },
  { code: "avocat", label: "Avocat", short: "Avocat", group: "conseil", urgent: false },
  { code: "bailleur", label: "Bailleur et syndic", short: "Bailleur", group: "conseil", urgent: false },
  { code: "sante_travail", label: "Santé au travail", short: "Santé travail", group: "conseil", urgent: false },
  { code: "administration", label: "Administration", short: "Administration", group: "conseil", urgent: false },
  { code: "autre", label: "Autre", short: "Autre", group: "entretien", urgent: false },
] as const satisfies readonly { code: string; label: string; short: string; group: TradeGroup; urgent: boolean }[];
export type TradeCode = (typeof CONTACT_TRADES)[number]["code"];
export const TRADE_CODES = CONTACT_TRADES.map((t) => t.code) as [TradeCode, ...TradeCode[]];
const OTHER = CONTACT_TRADES[CONTACT_TRADES.length - 1]!;
export const tradeOf = (code: string) => CONTACT_TRADES.find((t) => t.code === code) ?? OTHER;

/** Numéros nationaux d'urgence (service-public.gouv.fr, fiche F33954, déjà cités par l'affichage obligatoire). */
export const NATIONAL_EMERGENCY = [
  { label: "Urgences (Europe)", phone: "112" },
  { label: "Pompiers", phone: "18" },
  { label: "SAMU", phone: "15" },
  { label: "Police secours", phone: "17" },
] as const;

/** « 0199004510 » et « +33 1 99 00 45 10 » s'écrivent « 01 99 00 45 10 » ; un numéro étranger ou court reste tel que saisi. Null si illisible ou incomplet. */
export function formatPhone(raw: string | null | undefined): string | null {
  const text = (raw ?? "")
    // Collé depuis un site ou un carnet d'adresses : caractères invisibles, tirets d'imprimerie, « Tél : » (C05-173).
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .trim()
    .replace(/^(?:t[ée]l(?:[ée]phone)?|portable|mobile|port)\b\.? ?:? ?/i, "")
    .replace(/^33(?=[\s.-]*[1-9](?:[\s.-]*\d{2}){4}$)/, "+33");
  if (!text) return null;
  if (/[^\d+().\s/-]/.test(text)) return null;
  const digits = text.replace(/\(0\)/, "").replace(/[^\d+]/g, "");
  const national = digits.replace(/^(?:\+33|0033)0?/, "0");
  if (/^0[1-9]\d{8}$/.test(national)) return national.replace(/(\d{2})(?=\d)/g, "$1 ");
  // Un « +33 » incomplet n'est pas un numéro étranger : il ne répondrait pas le jour de la panne (C05-096).
  if (/^(?:\+33|0033)/.test(digits)) return null;
  // Numéros courts (2 à 6 chiffres, jamais en 0) et numéros étrangers (indicatif obligatoire, jamais en 0).
  if (/^[1-9]\d{1,5}$/.test(digits)) return digits;
  return /^(?:\+|00)[1-9]\d{6,14}$/.test(digits) ? text.replace(/\s+/g, " ") : null;
}
/** Ce qui manque à l'adresse donnée aux secours : elle s'imprimait sans la rue, sans le dire (C05-097). */
export function addressGaps(a: { addressLine: string | null; postalCode: string | null; city: string | null }) {
  return (
    [
      ["Rue", a.addressLine],
      ["Code postal", a.postalCode],
      ["Ville", a.city],
    ] as const
  )
    .filter(([, value]) => !value?.trim())
    .map(([label]) => label);
}

/**
 * Le SIRET repris de l'annuaire public vaut-il encore pour le nom affiché ? Un nom raccourci ou complété le garde ; un autre
 * nom le fait tomber : il n'est écrit nulle part sur la fiche et partirait avec la mauvaise société.
 */
export function siretStillFits(name: string, foundName: string): boolean {
  const a = companyKey(name),
    b = companyKey(foundName);
  return a === b || (a.length > 1 && b.length > 1 && (a.includes(b) || b.includes(a)));
}

/**
 * Métier et « En urgence » quand on choisit une société trouvée. Un métier rempli par la société d'avant suit la nouvelle ;
 * celui choisi à la main reste, comme la case cochée à la main (C05-169).
 */
export function tradeOnChoice(
  now: { trade: string; urgent: boolean },
  found: string | null,
  byHand: { filledTrade: string; urgent: boolean },
): { trade: string; urgent: boolean } {
  if (now.trade && now.trade !== byHand.filledTrade) return { trade: now.trade, urgent: now.urgent };
  const trade = found ?? "";
  return { trade, urgent: byHand.urgent ? now.urgent : !!trade && tradeOf(trade).urgent };
}

/** Clé de rapprochement d'un nom de société (accents, casse, forme juridique et ponctuation ignorés). */
export const companyKey = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    // « S.A.R.L. » se lit comme « SARL ».
    .replace(/\b(?:[a-z]\.){2,}/g, (x) => x.replaceAll(".", "") + " ")
    .replace(/\b(?:sarl|sas|sasu|eurl|sa|sci|ets|etablissements|societe|et)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Codes APE → métier. Un code inconnu ne propose rien.
 * Les deux listes cohabitent : NAF rév. 2 (dernière lettre A à F ou Z) jusqu'au 31/12/2026, puis NAF 2025 (G, H, J, K, L
 * ou Y), que Sirene donne aux entreprises actives à partir du 5-6 janvier 2027 ; les entreprises en sommeil et les périodes
 * passées gardent l'ancien code. Correspondance relue le 23/12/2026 dans la table officielle de l'Insee
 * (Correspondances_NAFrev2-NAF2025.xlsx, édition janvier 2026), reprise par data.gouv (apistration, NAF2025_vers_NAFRev2.csv).
 * Pour un ancien code qui se divise, seul le nouveau code du même métier est repris.
 */
const APE: readonly [prefix: string, trade: TradeCode][] = [
  ["43.22B", "froid"],
  ["33.12Z", "materiel"],
  ["43.22A", "plomberie"],
  ["43.21A", "electricite"],
  ["43.32B", "serrurerie"],
  ["80.20Z", "alarme"],
  ["81.29A", "nuisibles"],
  ["81.21Z", "menage"],
  ["81.22Z", "menage"],
  ["96.01A", "linge"],
  ["38.11Z", "dechets"],
  ["71.20B", "laboratoire"],
  ["69.20Z", "comptable"],
  ["69.10Z", "avocat"],
  ["65.12Z", "assurance"],
  ["66.22Z", "assurance"],
  ["64.19Z", "banque"],
  ["68.32A", "bailleur"],
  ["62.0", "informatique"],
  ["95.11Z", "informatique"],
  // NAF 2025
  ["43.22H", "froid"],
  ["33.12Y", "materiel"],
  ["43.22G", "plomberie"],
  ["43.21G", "electricite"],
  ["43.32H", "serrurerie"],
  ["80.09Y", "alarme"],
  ["81.23G", "nuisibles"],
  ["81.21Y", "menage"],
  ["81.22Y", "menage"],
  ["96.10G", "linge"],
  ["38.11Y", "dechets"],
  ["71.20H", "laboratoire"],
  ["69.20Y", "comptable"],
  ["69.10Y", "avocat"],
  ["65.12Y", "assurance"],
  ["66.22Y", "assurance"],
  ["64.19Y", "banque"],
  ["68.32H", "bailleur"],
  ["62.10Y", "informatique"],
  ["62.20G", "informatique"],
  ["62.20H", "informatique"],
  ["62.90Y", "informatique"],
  ["95.10Y", "informatique"],
];
export const tradeFromApe = (ape: string | null | undefined): TradeCode | null =>
  (ape && APE.find(([p]) => ape.startsWith(p))?.[1]) || null;

/** Catégorie d'un document déposé → métier du prestataire. */
export const tradeFromDocument = (category: string): TradeCode =>
  category === "assurance"
    ? "assurance"
    : category === "bail"
      ? "bailleur"
      : category === "banque"
        ? "banque"
        : "autre";

/** Métiers qui dépannent un équipement (type HACCP), le plus probable d'abord. */
const KIND_TRADES: Readonly<Record<string, readonly TradeCode[]>> = {
  refrigerateur: ["froid"],
  chambre_positive: ["froid"],
  congelateur: ["froid"],
  chambre_negative: ["froid"],
  vitrine: ["froid"],
  saladette: ["froid"],
  cellule: ["froid"],
  machine_glacons: ["froid"],
  climatisation: ["froid"],
  maintien_chaud: ["materiel", "electricite"],
  friteuse: ["materiel", "gaz"],
  four: ["materiel", "gaz"],
  cuisson: ["gaz", "materiel"],
  lave_vaisselle: ["materiel", "plomberie"],
  hotte: ["hotte"],
  securite: ["incendie", "alarme"],
};
export const tradesForEquipment = (kind: string): readonly TradeCode[] => KIND_TRADES[kind] ?? ["materiel"];

/** Contrôle du registre de sécurité → métier de l'organisme. */
const TOPIC_TRADES: Readonly<Record<string, TradeCode>> = {
  extincteurs: "incendie",
  alarme: "incendie",
  eclairage_securite: "incendie",
  electricite: "electricite",
  gaz: "gaz",
  hotte: "hotte",
};
export const tradeFromTopic = (topic: string): TradeCode => TOPIC_TRADES[topic] ?? "autre";
