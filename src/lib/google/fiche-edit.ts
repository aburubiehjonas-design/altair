/**
 * Fiche Google modifiable depuis ALTAIR (v0.304, demande du porteur : « mettre la fiche Google avec les infos mises sur Google,
 * à moi de modifier, et si j'enregistre ça change sur la fiche Google directement »).
 *
 * - lecture : GET {GBP_INFO}/locations/{id}?readMask=title,phoneNumbers,categories,storefrontAddress,websiteUri,regularHours,profile
 * - écriture : PATCH {GBP_INFO}/locations/{id}?updateMask=… (masque obligatoire, seulement les champs modifiés) ;
 *   champs modifiables (v0.633.1, demande de Jonas : « tout ce qu'il y a sur une fiche Google ») : nom (title), adresse
 *   (storefrontAddress), catégories (categories : principale + secondaires, envoyées ensemble comme l'exige Google),
 *   téléphones (phoneNumbers : principal + 2 secondaires, ensemble), site (websiteUri), horaires (regularHours), horaires
 *   exceptionnels (specialHours), statut et date d'ouverture (openInfo), description (profile.description), libellés
 *   internes (labels). Attributs (Wi-Fi, terrasse, réservation…) : endpoint séparé, voir plus bas. Nom, adresse, catégories
 *   et statut fermé peuvent déclencher une nouvelle vérification chez Google (l'écran prévient).
 *   Non modifiables ici : zone desservie (identifiants de lieux), latlng (clients approuvés seulement), autres horaires
 *   (moreHours), services (serviceItems), extensions Ads (K-667).
 * Documentation vérifiée le 19/12/2026 : developers.google.com/my-business/reference/businessinformation/rest/v1
 * (accounts.locations, locations.patch, locations.getAttributes/updateAttributes, attributes.list, categories.list).
 * Google peut garder une modification « en attente » de son contrôle avant de l'afficher.
 */
import { isPhoneComplete } from "@/lib/contact";
import { contientUnLien } from "@/lib/format/saisie-publique";
import { GBP_INFO, GoogleError, call, defaultFetcher, isLocationName, type GoogleFetcher } from "./business";

export const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
export type Day = (typeof DAYS)[number];
export const DAY_LABELS: Record<Day, string> = {
  MONDAY: "Lundi",
  TUESDAY: "Mardi",
  WEDNESDAY: "Mercredi",
  THURSDAY: "Jeudi",
  FRIDAY: "Vendredi",
  SATURDAY: "Samedi",
  SUNDAY: "Dimanche",
};
/** Deux plages affichées par jour (midi et soir) ; jusqu'à 4 lues si Google en a déjà plus. */
export const SLOTS_PER_DAY = 2;
export const MAX_SLOTS_PER_DAY = 4;
export const GOOGLE_DESCRIPTION_MAX = 750;

/** Plage « HH:MM » → « HH:MM » ; une fermeture plus tôt que l'ouverture (ou égale) finit le lendemain. */
export interface Slot {
  open: string;
  close: string;
}
export type WeekHours = Record<Day, Slot[]>;
export interface FicheEdit {
  title: string | null;
  address: string | null;
  categories: string[];
  description: string;
  phone: string;
  website: string;
  hours: WeekHours;
  /** Google a donné des horaires (sinon aucun horaire publié). */
  hasHours: boolean;
  addressParts: AddressParts;
  categoryRefs: { primary: CategoryRef | null; additional: CategoryRef[] };
  additionalPhones: string[];
  openStatus: OpenStatus;
  /** « AAAA-MM-JJ » ou « AAAA-MM » ; vide = non renseignée. */
  openingDate: string;
  specialHours: SpecialDay[];
  labels: string[];
  /** Google contrôle encore une modification (metadata.hasPendingEdits). */
  pendingEdits: boolean;
}
export interface AddressParts {
  lines: string[];
  postalCode: string;
  locality: string;
  regionCode: string;
}
export interface CategoryRef {
  /** Identifiant stable Google, « categories/gcid:… ». */
  name: string;
  displayName: string;
}
export const OPEN_STATUSES = ["OPEN", "CLOSED_TEMPORARILY", "CLOSED_PERMANENTLY"] as const;
export type OpenStatus = (typeof OPEN_STATUSES)[number];
export const OPEN_STATUS_LABELS: Record<OpenStatus, string> = {
  OPEN: "Ouvert",
  CLOSED_TEMPORARILY: "Fermé temporairement",
  CLOSED_PERMANENTLY: "Fermé définitivement",
};
/** Jour exceptionnel : fermé toute la journée, ou ouvert sur une plage (fermeture après minuit = lendemain). */
export interface SpecialDay {
  date: string;
  closed: boolean;
  open: string;
  close: string;
}
export const MAX_ADDITIONAL_PHONES = 2;
export const MAX_ADDITIONAL_CATEGORIES = 9;
/**
 * Une catégorie devient la principale : l'ancienne passe en secondaire. Liste pleine : l'ancienne sort, et on le dit
 * (`dropped`) ; si la nouvelle vient des secondaires, sa place libérée suffit (C04-113, l'ancienne disparaissait en silence).
 */
export function promoteCategory(primary: CategoryRef | null, additional: CategoryRef[], next: CategoryRef) {
  const rest = additional.filter((x) => x.name !== next.name);
  if (!primary || primary.name === next.name) return { primary: next, additional: rest, dropped: null };
  if (rest.length >= MAX_ADDITIONAL_CATEGORIES) return { primary: next, additional: rest, dropped: primary };
  return { primary: next, additional: [...rest, primary], dropped: null };
}
export const MAX_ADDRESS_LINES = 5;
export const MAX_LABELS = 10;
export const TITLE_MAX = 100;
/** Parties dont le changement peut déclencher une nouvelle vérification de la fiche par Google. */
export const SENSITIVE_PARTS = ["title", "address", "categories", "openInfo"] as const;
export type FicheChanges = Partial<
  Pick<
    FicheEdit,
    "description" | "phone" | "website" | "hours" | "title" | "additionalPhones" | "specialHours" | "labels"
  >
> & {
  address?: AddressParts;
  categories?: { primary: string; additional: string[] };
  openInfo?: { status: OpenStatus; openingDate: string };
};

const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" ? v : 0);
const pad = (n: number) => String(n).padStart(2, "0");
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const emptyWeek = (): WeekHours => Object.fromEntries(DAYS.map((d) => [d, []])) as unknown as WeekHours;
const toHm = (t: unknown) => {
  const o = obj(t);
  return `${pad(num(o.hours) === 24 ? 0 : num(o.hours))}:${pad(num(o.minutes))}`;
};
const toTime = (hm: string, closing: boolean) => {
  const [h, m] = hm.split(":").map(Number) as [number, number];
  // Fermeture à minuit : Google l'écrit 24:00 le même jour.
  return closing && h === 0 && m === 0 ? { hours: 24 } : { hours: h, ...(m ? { minutes: m } : {}) };
};
const nextDay = (d: Day): Day => DAYS[(DAYS.indexOf(d) + 1) % 7]!;

/** Horaires Google (regularHours.periods) → semaine en plages HH:MM, triées. */
export function fromGoogleHours(regularHours: unknown): WeekHours {
  const w = emptyWeek();
  for (const p of arr(obj(regularHours).periods)) {
    const d = str(p.openDay) as Day;
    if (!DAYS.includes(d)) continue;
    const open = toHm(p.openTime),
      close = toHm(p.closeTime);
    const last = DAYS.indexOf(str(p.closeDay) as Day);
    const span = last < 0 ? 0 : (last - DAYS.indexOf(d) + 7) % 7;
    if (span < 1 || (span === 1 && close <= open)) {
      w[d].push({ open, close });
      continue;
    }
    // Plus de 24 h d'affilée (ex. lundi 8 h à mercredi 20 h) : une plage par jour, sinon les jours suivants seraient effacés.
    w[d].push({ open, close: "00:00" });
    for (let i = 1; i <= span; i++) {
      const end = i === span ? close : "00:00";
      const nothing = i === span && num(obj(p.closeTime).hours) !== 24 && close === "00:00";
      if (!nothing) w[DAYS[(DAYS.indexOf(d) + i) % 7]!].push({ open: "00:00", close: end });
    }
  }
  for (const d of DAYS) w[d].sort((a, b) => a.open.localeCompare(b.open));
  return w;
}

/** Semaine → regularHours Google (fermeture après minuit : jour suivant). */
export function toGoogleHours(w: WeekHours) {
  const periods: Record<string, unknown>[] = [];
  for (const d of DAYS)
    for (const s of w[d]) {
      const overnight = s.close !== "00:00" && s.close <= s.open;
      periods.push({
        openDay: d,
        openTime: toTime(s.open, false),
        closeDay: overnight ? nextDay(d) : d,
        closeTime: toTime(s.close, true),
      });
    }
  return { periods };
}

/** Lit les champs « h_<JOUR>_<n>_o » / « h_<JOUR>_<n>_c » d'un formulaire ; plage vide = ignorée ; erreur si à moitié remplie. */
export function readHoursForm(get: (k: string) => string): WeekHours {
  const w = emptyWeek();
  for (const d of DAYS)
    for (let i = 0; i < MAX_SLOTS_PER_DAY; i++) {
      const open = get(`h_${d}_${i}_o`).trim(),
        close = get(`h_${d}_${i}_c`).trim();
      if (!open && !close) continue;
      if (!TIME_RE.test(open) || !TIME_RE.test(close))
        throw new GoogleError(`${DAY_LABELS[d]} : indiquez l'heure d'ouverture et de fermeture (HH:MM).`);
      // 00:00 – 00:00 = ouvert 24 h sur 24 (Google : 0 h → 24 h le même jour).
      if (open === close && open !== "00:00")
        throw new GoogleError(`${DAY_LABELS[d]} : ouverture et fermeture identiques.`);
      w[d].push({ open, close });
    }
  for (const d of DAYS) w[d].sort((a, b) => a.open.localeCompare(b.open));
  return w;
}

const minutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const DAY_MIN = 1440;
/** Plage en minutes depuis le début du jour ; une fermeture plus tôt que l'ouverture finit le lendemain. */
const spanOf = (s: Slot) => {
  const from = minutes(s.open),
    to = minutes(s.close);
  return { from, to: to <= from ? to + DAY_MIN : to };
};
/** Plages qui se chevauchent (même jour, ou nuit qui déborde sur le lendemain) : Google refuse tout sans dire quel jour. */
export function overlappingDay(w: WeekHours): Day | null {
  for (const [i, d] of DAYS.entries()) {
    const today = w[d].map(spanOf).sort((a, b) => a.from - b.from);
    if (today.some((s, n) => n > 0 && s.from < today[n - 1]!.to)) return d;
    const after = w[DAYS[(i + 1) % 7]!].map(spanOf);
    if (today.some((s) => after.some((x) => x.from + DAY_MIN < s.to))) return d;
  }
  return null;
}

/** Partie de la fiche telle qu'affichée : comparée à l'enregistrement pour ne pas écraser un changement fait sur Google. */
export function fichePart(f: FicheEdit, section: string): string | null {
  switch (section) {
    case "title":
      return JSON.stringify(f.title);
    case "address":
      return JSON.stringify(f.addressParts);
    case "categories":
      return JSON.stringify([f.categoryRefs.primary?.name ?? null, ...f.categoryRefs.additional.map((c) => c.name)]);
    case "description":
      return JSON.stringify(f.description);
    case "phone":
      return JSON.stringify([f.phone, ...f.additionalPhones]);
    case "website":
      return JSON.stringify(f.website);
    case "hours":
      return JSON.stringify(DAYS.map((d) => f.hours[d]));
    case "specialHours":
      return JSON.stringify(f.specialHours);
    case "openInfo":
      return JSON.stringify([f.openStatus, f.openingDate]);
    case "labels":
      return JSON.stringify(f.labels);
    default:
      return null;
  }
}

export const sameHours = (a: WeekHours, b: WeekHours) =>
  DAYS.every((d) => JSON.stringify(a[d]) === JSON.stringify(b[d]));

/** Horaires exceptionnels Google (specialHours) → une ligne par jour et par plage. */
export function fromGoogleSpecialHours(specialHours: unknown): SpecialDay[] {
  return arr(obj(specialHours).specialHourPeriods)
    .flatMap((p) => {
      const date = fromDate(p.startDate),
        end = fromDate(p.endDate);
      if (p.closed !== true) return [{ date, closed: false, open: toHm(p.openTime), close: toHm(p.closeTime) }];
      const day = { closed: true, open: "", close: "" };
      // Fermeture qui finit le lendemain : deux jours, sinon le second serait rouvert à l'enregistrement.
      return date.length === 10 && end === addDay(date)
        ? [
            { date, ...day },
            { date: end, ...day },
          ]
        : [{ date, ...day }];
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Fiche Google → valeurs modifiables. */
export function mapFicheEdit(o: Record<string, unknown>): FicheEdit {
  const addr = obj(o.storefrontAddress),
    cats = obj(o.categories);
  const lines = Array.isArray(addr.addressLines)
    ? (addr.addressLines as unknown[]).filter((l): l is string => typeof l === "string")
    : [];
  return {
    title: str(o.title) || null,
    address:
      [lines.join(" "), [str(addr.postalCode), str(addr.locality)].filter(Boolean).join(" ")]
        .filter(Boolean)
        .join(", ") || null,
    categories: [
      str(obj(cats.primaryCategory).displayName),
      ...arr(cats.additionalCategories).map((c) => str(c.displayName)),
    ].filter(Boolean),
    description: str(obj(o.profile).description),
    phone: str(obj(o.phoneNumbers).primaryPhone),
    website: str(o.websiteUri),
    hours: fromGoogleHours(o.regularHours),
    hasHours: arr(obj(o.regularHours).periods).length > 0,
    addressParts: {
      lines,
      postalCode: str(addr.postalCode),
      locality: str(addr.locality),
      regionCode: str(addr.regionCode) || "FR",
    },
    categoryRefs: {
      primary: catRef(cats.primaryCategory),
      additional: arr(cats.additionalCategories)
        .map(catRef)
        .filter((c): c is CategoryRef => !!c),
    },
    additionalPhones: (Array.isArray(obj(o.phoneNumbers).additionalPhones)
      ? (obj(o.phoneNumbers).additionalPhones as unknown[])
      : []
    )
      .map(str)
      .filter(Boolean),
    openStatus: (OPEN_STATUSES as readonly string[]).includes(str(obj(o.openInfo).status))
      ? (str(obj(o.openInfo).status) as OpenStatus)
      : "OPEN",
    openingDate: fromDate(obj(o.openInfo).openingDate),
    specialHours: fromGoogleSpecialHours(o.specialHours),
    labels: (Array.isArray(o.labels) ? (o.labels as unknown[]) : []).map(str).filter(Boolean),
    pendingEdits: obj(o.metadata).hasPendingEdits === true,
  };
}

function catRef(v: unknown): CategoryRef | null {
  const c = obj(v);
  return str(c.name) ? { name: str(c.name), displayName: str(c.displayName) || str(c.name) } : null;
}
/** Date Google {year, month, day?} → « AAAA-MM-JJ » / « AAAA-MM ». */
function fromDate(v: unknown): string {
  const d = obj(v);
  const [y, m, day] = [num(d.year), num(d.month), num(d.day)];
  // Une date que le calendrier ne connaît pas est ignorée : elle empêchait d'ouvrir toute la fiche.
  const last = new Date(Date.UTC(y, m, 0, 12)).getUTCDate();
  if (!(y >= 1000 && y <= 9999 && m >= 1 && m <= 12 && day >= 0 && day <= last)) return "";
  return `${y}-${pad(m)}${day ? `-${pad(day)}` : ""}`;
}
const DATE_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;
function toDate(s: string, needDay: boolean) {
  const m = DATE_RE.exec(s.trim());
  if (!m || (needDay && !m[3])) throw new GoogleError(`Date invalide : ${s || "(vide)"} (AAAA-MM-JJ).`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : 0];
  // Nombre de jours réel du mois : « 31 avril » serait refusé par Google sans explication.
  const last = new Date(Date.UTC(y, mo, 0, 12)).getUTCDate();
  if (y < 1000 || mo < 1 || mo > 12 || (m[3] && (d < 1 || d > last))) throw new GoogleError(`Date invalide : ${s}.`);
  return { year: y, month: mo, ...(d ? { day: d } : {}) };
}
const addDay = (iso: string) => {
  const t = new Date(`${iso}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
};
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clean = (xs: readonly string[]) => xs.map((x) => x.trim()).filter(Boolean);

/** Ce que le PATCH enverra à Google : une fonction par champ y ajoute sa valeur, seulement si elle a changé. */
type Patch = { body: Record<string, unknown>; updateMask: string[] };

/** La description, sans lien (règle de Google). */
function poserDescription(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  // Le navigateur envoie les retours à la ligne en \r\n : ce n'est pas une modification.
  const description = next.description?.replace(/\r\n?/g, "\n").trim();
  if (description !== undefined && description !== current.description) {
    if (description.length > GOOGLE_DESCRIPTION_MAX)
      throw new GoogleError(`Description Google : ${GOOGLE_DESCRIPTION_MAX} caractères au plus.`);
    // Règle de Google (support.google.com/business/answer/3038177, relue le 26/12/2026) : aucun lien dans la description.
    if (contientUnLien(description))
      throw new GoogleError("Google n'accepte aucun lien dans la description : retirez l'adresse de site.");
    body.profile = { description };
    updateMask.push("profile.description");
  }
}

/** Le nom de l'établissement. */
function poserNom(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  if (next.title !== undefined && next.title !== null && next.title.trim() !== (current.title ?? "")) {
    const t = next.title.trim();
    if (!t) throw new GoogleError("Nom de l'établissement : obligatoire sur Google.");
    if (t.length > TITLE_MAX) throw new GoogleError(`Nom : ${TITLE_MAX} caractères au plus.`);
    body.title = t;
    updateMask.push("title");
  }
}

/** Téléphones principal et secondaires. */
function poserTelephones(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  // Google exige principal + secondaires ensemble (ils ne se modifient pas séparément).
  const phone = next.phone !== undefined ? next.phone.trim() : current.phone;
  const extra = next.additionalPhones !== undefined ? clean(next.additionalPhones) : current.additionalPhones;
  if (phone !== current.phone || !sameJson(extra, current.additionalPhones)) {
    if (extra.length > MAX_ADDITIONAL_PHONES)
      throw new GoogleError(`Téléphones secondaires : ${MAX_ADDITIONAL_PHONES} au plus.`);
    if (!phone && extra.length) throw new GoogleError("Indiquez d'abord le téléphone principal.");
    // Seulement les numéros changés : Google garde parfois un numéro court qu'il a accepté lui-même.
    const known = [current.phone, ...current.additionalPhones];
    const wrong = [phone, ...extra].find((p) => p && !known.includes(p) && !isPhoneComplete(p));
    if (wrong)
      throw new GoogleError(
        `Téléphone incomplet : « ${wrong} ». Écrivez 10 chiffres, ou le numéro étranger avec son indicatif (ex. +32…).`,
      );
    body.phoneNumbers = { primaryPhone: phone, ...(extra.length ? { additionalPhones: extra } : {}) };
    updateMask.push("phoneNumbers");
  }
}

/** L'adresse postale. */
function poserAdresse(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  if (next.address !== undefined) {
    const a = {
      lines: clean(next.address.lines),
      postalCode: next.address.postalCode.trim(),
      locality: next.address.locality.trim(),
      regionCode: next.address.regionCode.trim().toUpperCase() || current.addressParts.regionCode,
    };
    if (!sameJson(a, current.addressParts)) {
      if (!a.lines.length || !a.postalCode || !a.locality)
        throw new GoogleError("Adresse : rue, code postal et ville sont obligatoires.");
      if (a.lines.length > MAX_ADDRESS_LINES) throw new GoogleError(`Adresse : ${MAX_ADDRESS_LINES} lignes au plus.`);
      if (!/^[A-Z]{2}$/.test(a.regionCode)) throw new GoogleError("Adresse : code pays à 2 lettres (FR).");
      body.storefrontAddress = {
        regionCode: a.regionCode,
        addressLines: a.lines,
        postalCode: a.postalCode,
        locality: a.locality,
      };
      updateMask.push("storefrontAddress");
    }
  }
}

/** Catégories principale et secondaires. */
function poserCategories(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  if (next.categories !== undefined) {
    const primary = next.categories.primary.trim();
    const additional = [...new Set(clean(next.categories.additional))].filter((c) => c !== primary);
    const cur = current.categoryRefs;
    if (
      primary !== (cur.primary?.name ?? "") ||
      !sameJson(
        additional,
        cur.additional.map((c) => c.name),
      )
    ) {
      if (!/^categories\/gcid:[\w.-]+$/.test(primary))
        throw new GoogleError("Catégorie principale : choisissez-la dans la liste de Google.");
      if (additional.some((c) => !/^categories\/gcid:[\w.-]+$/.test(c)))
        throw new GoogleError("Catégorie secondaire inconnue : choisissez-la dans la liste de Google.");
      if (additional.length > MAX_ADDITIONAL_CATEGORIES)
        throw new GoogleError(`Catégories secondaires : ${MAX_ADDITIONAL_CATEGORIES} au plus.`);
      // Google exige principale + secondaires ensemble, identifiées par leur nom stable.
      body.categories = {
        primaryCategory: { name: primary },
        additionalCategories: additional.map((name) => ({ name })),
      };
      updateMask.push("categories");
    }
  }
}

/** Ouvert, fermé pour un temps, et date d'ouverture. */
function poserOuverture(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  if (next.openInfo !== undefined) {
    const st = next.openInfo.status,
      od = next.openInfo.openingDate.trim();
    if (!OPEN_STATUSES.includes(st)) throw new GoogleError("Statut d'ouverture inconnu.");
    if (st !== current.openStatus || od !== current.openingDate) {
      body.openInfo = { status: st, ...(od ? { openingDate: toDate(od, false) } : {}) };
      updateMask.push("openInfo");
    }
  }
}

/** Horaires exceptionnels : jours fériés, fermetures, nuits qui débordent sur le lendemain. */
function poserExceptionnels(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  if (next.specialHours !== undefined) {
    const days = next.specialHours
      .filter((d) => d.date.trim())
      .map((d) => ({
        date: d.date.trim(),
        closed: d.closed,
        open: d.closed ? "" : d.open,
        close: d.closed ? "" : d.close,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (!sameJson(days, current.specialHours)) {
      if (days.length && !current.hasHours && next.hours === undefined)
        throw new GoogleError("Horaires exceptionnels : Google demande d'abord des horaires habituels.");
      for (const [i, d] of days.entries()) {
        const same = days.slice(i + 1).filter((x) => x.date === d.date);
        const twice = { ...emptyWeek(), MONDAY: d.closed ? [] : [d, ...same.filter((x) => !x.closed)] };
        if (same.length && (d.closed || same.some((x) => x.closed) || overlappingDay(twice)))
          throw new GoogleError(`${d.date} : ce jour est indiqué deux fois, gardez une seule ligne.`);
      }
      body.specialHours = {
        specialHourPeriods: days.map((d) => {
          const startDate = toDate(d.date, true);
          if (d.closed) return { startDate, closed: true };
          if (!TIME_RE.test(d.open) || !TIME_RE.test(d.close) || (d.open === d.close && d.open !== "00:00"))
            throw new GoogleError(`${d.date} : indiquez l'ouverture et la fermeture (HH:MM), ou cochez « Fermé ».`);
          const overnight = d.close !== "00:00" && d.close <= d.open;
          return {
            startDate,
            openTime: toTime(d.open, false),
            endDate: overnight ? toDate(addDay(d.date), true) : startDate,
            closeTime: toTime(d.close, true),
          };
        }),
      };
      // Une nuit qui déborde sur l'ouverture du lendemain : Google refuse tout sans dire quel jour.
      for (const d of days) {
        if (d.closed || d.close === "00:00" || d.close > d.open) continue;
        const next = days.find((x) => !x.closed && x.date === addDay(d.date) && x.open < d.close);
        if (next)
          throw new GoogleError(
            `${d.date} : la fermeture à ${d.close} déborde sur l'ouverture du lendemain (${next.open}), corrigez les heures.`,
          );
      }
      updateMask.push("specialHours");
    }
  }
}

/** Libellés internes. */
function poserLibelles(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  if (next.labels !== undefined) {
    const labels = [...new Set(clean(next.labels))];
    if (!sameJson(labels, current.labels)) {
      if (labels.length > MAX_LABELS) throw new GoogleError(`Libellés : ${MAX_LABELS} au plus.`);
      if (labels.some((l) => l.length > 255)) throw new GoogleError("Libellé : 255 caractères au plus.");
      body.labels = labels;
      updateMask.push("labels");
    }
  }
}

/** Le site internet. */
function poserSite(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  if (next.website !== undefined && next.website.trim() !== current.website) {
    if (next.website.trim() && !/^https?:\/\/\S+$/.test(next.website.trim()))
      throw new GoogleError("Site internet : adresse commençant par https://.");
    body.websiteUri = next.website.trim();
    updateMask.push("websiteUri");
  }
}

/** Les horaires habituels. */
function poserHoraires(current: FicheEdit, next: FicheChanges, { body, updateMask }: Patch) {
  if (next.hours !== undefined && !sameHours(next.hours, current.hours)) {
    const bad = overlappingDay(next.hours);
    if (bad) throw new GoogleError(`${DAY_LABELS[bad]} : deux plages se chevauchent, corrigez les heures.`);
    body.regularHours = toGoogleHours(next.hours);
    updateMask.push("regularHours");
  }
}

/** Corps et masque du PATCH : seulement les champs réellement modifiés (rien à envoyer → null). */
export function buildFichePatch(current: FicheEdit, next: FicheChanges): Patch | null {
  const patch: Patch = { body: {}, updateMask: [] };
  // L'ordre compte : la première erreur trouvée est celle qui est dite.
  for (const poser of [
    poserDescription,
    poserNom,
    poserTelephones,
    poserAdresse,
    poserCategories,
    poserOuverture,
    poserExceptionnels,
    poserLibelles,
    poserSite,
    poserHoraires,
  ])
    poser(current, next, patch);
  return patch.updateMask.length ? patch : null;
}

const READ_MASK =
  "title,phoneNumbers,categories,storefrontAddress,websiteUri,regularHours,specialHours,openInfo,labels,metadata,profile";
const locId = (locationName: string) => {
  if (!isLocationName(locationName)) throw new GoogleError("Établissement Google invalide.");
  return locationName.split("/").slice(2).join("/");
};

export async function readFiche(
  token: string,
  locationName: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<FicheEdit> {
  return mapFicheEdit(await call(token, "GET", `${GBP_INFO}/${locId(locationName)}?readMask=${READ_MASK}`, f));
}

export async function patchFiche(
  token: string,
  locationName: string,
  patch: { body: Record<string, unknown>; updateMask: string[] },
  f: GoogleFetcher = defaultFetcher(),
): Promise<FicheEdit> {
  const q = new URLSearchParams({ updateMask: patch.updateMask.join(",") });
  return mapFicheEdit(await call(token, "PATCH", `${GBP_INFO}/${locId(locationName)}?${q}`, f, patch.body));
}

/* ---------------------------------------------------------------------------------------------------------------------
 * Catégories : recherche dans la liste officielle de Google (categories.list, filtre displayName, vue BASIC).
 * ------------------------------------------------------------------------------------------------------------------- */
export async function searchCategories(
  token: string,
  query: string,
  f: GoogleFetcher = defaultFetcher(),
  regionCode = "FR",
): Promise<CategoryRef[]> {
  const q = query.trim().replace(/"/g, "");
  if (q.length < 2) return [];
  const p = new URLSearchParams({
    regionCode,
    languageCode: "fr",
    filter: `displayName=${q}`,
    view: "BASIC",
    pageSize: "20",
  });
  const o = await call(token, "GET", `${GBP_INFO}/categories?${p}`, f);
  return arr(o.categories)
    .map(catRef)
    .filter((c): c is CategoryRef => !!c);
}

/* ---------------------------------------------------------------------------------------------------------------------
 * Attributs (Wi-Fi, terrasse, paiements, liens de réservation…) : GET/PATCH locations/{id}/attributes (attributeMask),
 * liste des attributs possibles pour la fiche : GET attributes?parent=locations/{id}&languageCode=fr.
 * ------------------------------------------------------------------------------------------------------------------- */
export type AttributeType = "BOOL" | "ENUM" | "URL" | "REPEATED_ENUM";
export interface AttributeDef {
  name: string;
  label: string;
  group: string;
  type: AttributeType;
  options: { value: string; label: string }[];
}
/** Valeur d'un attribut : booléen, valeur de liste, liste de valeurs, ou adresses web ; null = non renseigné. */
export type AttributeValue = boolean | string | string[] | null;
export type AttributeValues = Record<string, AttributeValue>;
const ATTR_TYPES: readonly string[] = ["BOOL", "ENUM", "URL", "REPEATED_ENUM"];

export function mapAttributeDefs(o: Record<string, unknown>): AttributeDef[] {
  return arr(o.attributeMetadata)
    .filter((m) => m.deprecated !== true && ATTR_TYPES.includes(str(m.valueType)) && str(m.parent))
    .map((m) => ({
      name: str(m.parent),
      label: str(m.displayName) || str(m.parent),
      group: str(m.groupDisplayName) || "Autres",
      type: str(m.valueType) as AttributeType,
      options: arr(m.valueMetadata).map((v) => ({
        value: String(v.value ?? ""),
        label: str(v.displayName) || String(v.value ?? ""),
      })),
    }));
}

export function mapAttributeValues(o: Record<string, unknown>): AttributeValues {
  const out: AttributeValues = {};
  for (const a of arr(o.attributes)) {
    const name = str(a.name);
    if (!name) continue;
    const t = str(a.valueType);
    const vals = Array.isArray(a.values) ? (a.values as unknown[]) : [];
    if (t === "REPEATED_ENUM")
      out[name] = [...((obj(a.repeatedEnumValue).setValues as string[] | undefined) ?? [])].sort();
    else if (t === "URL")
      out[name] = arr(a.uriValues)
        .map((u) => str(u.uri))
        .filter(Boolean);
    else if (t === "BOOL") out[name] = typeof vals[0] === "boolean" ? vals[0] : null;
    else out[name] = vals[0] === undefined || vals[0] === null ? null : String(vals[0]);
  }
  return out;
}

/** Valeur vide (« », liste sans choix) = non renseigné ; l'ordre d'une liste ne compte pas. */
const attrKey = (v: AttributeValue) =>
  JSON.stringify(Array.isArray(v) ? (v.length ? [...v].sort() : null) : v === "" ? null : (v ?? null));
export const sameAttribute = (a: AttributeValue, b: AttributeValue) => attrKey(a) === attrKey(b);

/** Corps et masque : seulement les attributs modifiés ; un attribut vidé est dans le masque sans valeur (= retiré). */
export function buildAttributesPatch(
  defs: AttributeDef[],
  current: AttributeValues,
  next: AttributeValues,
): { attributes: Record<string, unknown>[]; mask: string[] } | null {
  const byName = new Map(defs.map((d) => [d.name, d]));
  const attributes: Record<string, unknown>[] = [],
    mask: string[] = [];
  for (const [name, raw] of Object.entries(next)) {
    const d = byName.get(name);
    if (!d) throw new GoogleError("Attribut inconnu pour cette fiche.");
    // Inchangé : jamais contrôlé ni renvoyé, même si Google garde une valeur qu'ALTAIR n'accepterait pas (http://, choix retiré).
    if (sameAttribute(raw, current[name] ?? null)) continue;
    let v: AttributeValue = raw;
    if (d.type === "URL" && Array.isArray(v)) {
      v = clean(v);
      if (v.some((u) => !/^https:\/\/\S+$/.test(u)))
        throw new GoogleError(`${d.label} : adresse commençant par https://.`);
      if (!v.length) v = null;
    }
    if (d.type === "ENUM" && typeof v === "string" && v && !d.options.some((o) => o.value === v))
      throw new GoogleError(`${d.label} : valeur inconnue.`);
    if (d.type === "REPEATED_ENUM" && Array.isArray(v)) {
      const known = Array.isArray(current[name]) ? (current[name] as string[]) : [];
      if (v.some((x) => !d.options.some((o) => o.value === x) && !known.includes(x)))
        throw new GoogleError(`${d.label} : valeur inconnue.`);
      v = [...new Set(v)].sort();
    }
    if (v === "") v = null;
    if (sameAttribute(v, current[name] ?? null)) continue;
    mask.push(name);
    if (v === null) continue;
    if (d.type === "BOOL") attributes.push({ name, values: [v === true] });
    else if (d.type === "ENUM") attributes.push({ name, values: [v] });
    else if (d.type === "URL") attributes.push({ name, uriValues: (v as string[]).map((uri) => ({ uri })) });
    else {
      const set = v as string[];
      const unset = (Array.isArray(current[name]) ? (current[name] as string[]) : []).filter((x) => !set.includes(x));
      attributes.push({ name, repeatedEnumValue: { setValues: set, ...(unset.length ? { unsetValues: unset } : {}) } });
    }
  }
  return mask.length ? { attributes, mask } : null;
}

export async function readAttributes(
  token: string,
  locationName: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<{ defs: AttributeDef[]; values: AttributeValues }> {
  const id = locId(locationName);
  const defs: AttributeDef[] = [];
  let pageToken = "";
  for (let i = 0; i < 5; i++) {
    const p = new URLSearchParams({
      parent: id,
      languageCode: "fr",
      pageSize: "200",
      ...(pageToken ? { pageToken } : {}),
    });
    const o = await call(token, "GET", `${GBP_INFO}/attributes?${p}`, f);
    defs.push(...mapAttributeDefs(o));
    pageToken = str(o.nextPageToken);
    if (!pageToken) break;
  }
  const values = mapAttributeValues(await call(token, "GET", `${GBP_INFO}/${id}/attributes`, f));
  return { defs, values };
}

export async function patchAttributes(
  token: string,
  locationName: string,
  patch: { attributes: Record<string, unknown>[]; mask: string[] },
  f: GoogleFetcher = defaultFetcher(),
): Promise<void> {
  const id = locId(locationName);
  const q = new URLSearchParams({ attributeMask: patch.mask.join(",") });
  await call(token, "PATCH", `${GBP_INFO}/${id}/attributes?${q}`, f, {
    name: `${id}/attributes`,
    attributes: patch.attributes,
  });
}
