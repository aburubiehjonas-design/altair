/**
 * Fiche Google modifiable depuis ALTAIR (v0.304, demande du porteur : « mettre la fiche Google avec les infos mises sur Google,
 * à moi de modifier, et si j'enregistre ça change sur la fiche Google directement »).
 *
 * - lecture : GET {GBP_INFO}/locations/{id}?readMask=title,phoneNumbers,categories,storefrontAddress,websiteUri,regularHours,profile
 * - écriture : PATCH {GBP_INFO}/locations/{id}?updateMask=… (masque obligatoire, seulement les champs modifiés) ;
 *   champs modifiables ici : description (profile.description), téléphone principal (phoneNumbers.primaryPhone),
 *   site (websiteUri), horaires (regularHours). Nom, adresse et catégories restent en lecture (changement = nouvelle
 *   vérification possible chez Google, K-391).
 * Google peut garder une modification « en attente » de son contrôle avant de l'afficher.
 */
import { GBP_INFO, GoogleError, classifyError, defaultFetcher, isLocationName, type GoogleFetcher } from "./business";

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
}
export type FicheChanges = Partial<Pick<FicheEdit, "description" | "phone" | "website" | "hours">>;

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
    w[d].push({ open: toHm(p.openTime), close: toHm(p.closeTime) });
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
      if (open === close) throw new GoogleError(`${DAY_LABELS[d]} : ouverture et fermeture identiques.`);
      w[d].push({ open, close });
    }
  for (const d of DAYS) w[d].sort((a, b) => a.open.localeCompare(b.open));
  return w;
}

export const sameHours = (a: WeekHours, b: WeekHours) =>
  DAYS.every((d) => JSON.stringify(a[d]) === JSON.stringify(b[d]));

/** Fiche Google → valeurs modifiables. */
export function mapFicheEdit(o: Record<string, unknown>): FicheEdit {
  const addr = obj(o.storefrontAddress),
    cats = obj(o.categories);
  const lines = Array.isArray(addr.addressLines) ? (addr.addressLines as unknown[]).map(String) : [];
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
  };
}

/** Corps et masque du PATCH : seulement les champs réellement modifiés (rien à envoyer → null). */
export function buildFichePatch(
  current: FicheEdit,
  next: FicheChanges,
): { body: Record<string, unknown>; updateMask: string[] } | null {
  const body: Record<string, unknown> = {},
    updateMask: string[] = [];
  if (next.description !== undefined && next.description.trim() !== current.description) {
    if (next.description.trim().length > GOOGLE_DESCRIPTION_MAX)
      throw new GoogleError(`Description Google : ${GOOGLE_DESCRIPTION_MAX} caractères au plus.`);
    body.profile = { description: next.description.trim() };
    updateMask.push("profile.description");
  }
  if (next.phone !== undefined && next.phone.trim() !== current.phone) {
    body.phoneNumbers = { primaryPhone: next.phone.trim() };
    updateMask.push("phoneNumbers.primaryPhone");
  }
  if (next.website !== undefined && next.website.trim() !== current.website) {
    if (next.website.trim() && !/^https?:\/\/\S+$/.test(next.website.trim()))
      throw new GoogleError("Site internet : adresse commençant par https://.");
    body.websiteUri = next.website.trim();
    updateMask.push("websiteUri");
  }
  if (next.hours !== undefined && !sameHours(next.hours, current.hours)) {
    body.regularHours = toGoogleHours(next.hours);
    updateMask.push("regularHours");
  }
  return updateMask.length ? { body, updateMask } : null;
}

const READ_MASK = "title,phoneNumbers,categories,storefrontAddress,websiteUri,regularHours,profile";
const locId = (locationName: string) => {
  if (!isLocationName(locationName)) throw new GoogleError("Établissement Google invalide.");
  return locationName.split("/").slice(2).join("/");
};

async function send(token: string, method: "GET" | "PATCH", url: string, f: GoogleFetcher, body?: unknown) {
  let res;
  try {
    res = await f(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new GoogleError("Google injoignable depuis le serveur ALTAIR (réseau).", null, true);
  }
  const text = await res.text();
  if (res.status < 200 || res.status >= 300) throw classifyError(res.status, text);
  try {
    return (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  } catch {
    throw new GoogleError("Réponse illisible de Google.");
  }
}

export async function readFiche(
  token: string,
  locationName: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<FicheEdit> {
  return mapFicheEdit(await send(token, "GET", `${GBP_INFO}/${locId(locationName)}?readMask=${READ_MASK}`, f));
}

export async function patchFiche(
  token: string,
  locationName: string,
  patch: { body: Record<string, unknown>; updateMask: string[] },
  f: GoogleFetcher = defaultFetcher(),
): Promise<FicheEdit> {
  const q = new URLSearchParams({ updateMask: patch.updateMask.join(",") });
  return mapFicheEdit(await send(token, "PATCH", `${GBP_INFO}/${locId(locationName)}?${q}`, f, patch.body));
}
