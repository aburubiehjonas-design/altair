/**
 * Référencement (v0.112) : règles pures. Une seule fiche (nom, adresse, téléphone, site : « NAP ») reprise à l'identique
 * partout, balisage schema.org pour les moteurs et les assistants IA, contrôle de complétude.
 * Aucune promesse de position : ALTAIR ne lit aucun classement (Search Console et Google Business Profile non reliés).
 */
import { slotLabel, slotLd, specialDaysLd, type ClosedStatus, type PublicSpecialDay } from "./opening-ld";
import { createHash } from "node:crypto";
import { DIRECTORY_CATALOG } from "./directories";
import { textCovers } from "./words";
import { aLieu } from "@/lib/format/lieu";

/** Catalogue complet des sites (v0.153) : voir directories.ts. */
export const DIRECTORIES = DIRECTORY_CATALOG;
export type DirectoryCode = string;
export const isDirectory = (c: string): c is DirectoryCode => DIRECTORIES.some((d) => d.code === c);

export const LINK_KEYS = [
  { code: "google", label: "Lien Google Maps" },
  { code: "instagram", label: "Instagram" },
  { code: "facebook", label: "Facebook" },
  { code: "tiktok", label: "TikTok" },
  { code: "tripadvisor", label: "Tripadvisor" },
  { code: "thefork", label: "TheFork" },
] as const;

export const PRICE_RANGES = ["€", "€€", "€€€", "€€€€"] as const;
export const DESCRIPTION_MIN = 150;
export const DESCRIPTION_MAX = 750;

export interface Nap {
  name: string;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  phone: string | null;
  website: string | null;
}

const norm = (s: string | null | undefined) =>
  (s ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("fr-FR");
/** Empreinte des informations clés : si elle change, chaque annuaire vérifié avant passe « à corriger ». */
export function napHash(n: Nap): string {
  return createHash("sha256")
    .update([n.name, n.addressLine, n.postalCode, n.city, n.phone, n.website].map(norm).join("|"))
    .digest("hex")
    .slice(0, 32);
}

export interface ServiceHours {
  weekdays: number[];
  firstTime: string;
  lastTime: string;
  durationMinutes: number;
}
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const DAYS_FR = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;

const addMinutes = (hhmm: string, minutes: number) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const t = Math.min(h * 60 + m + minutes, 23 * 60 + 59);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

/**
 * Horaires déduits des services de réservation actifs : de la première arrivée à la dernière arrivée + durée d'une table
 * (plafonné à 23 h 59). Un jour sans service actif n'apparaît pas. Les services qui se chevauchent forment une seule plage.
 */
export function openingHours(services: readonly ServiceHours[]) {
  const out: { day: number; opens: string; closes: string }[] = [];
  for (const s of services)
    for (const d of s.weekdays)
      if (d >= 1 && d <= 7) out.push({ day: d, opens: s.firstTime, closes: addMinutes(s.lastTime, s.durationMinutes) });
  out.sort((a, b) => a.day - b.day || a.opens.localeCompare(b.opens));
  // Deux services qui se chevauchent (salle et terrasse) : une seule plage, jamais deux fois « 12 h – 15 h 30 » (C21-231).
  // Une soirée finie après minuit (« 19:00 – 01:30 ») se termine le lendemain.
  const end = (h: { opens: string; closes: string }) => (h.closes <= h.opens ? `+${h.closes}` : h.closes);
  const later = (x: string, y: string) => (x[0] === y[0] || (x[0] !== "+" && y[0] !== "+") ? x > y : x[0] === "+");
  const merged: typeof out = [];
  for (const h of out) {
    const last = merged[merged.length - 1];
    if (last?.day === h.day && !later(h.opens, end(last))) {
      if (later(end(h), end(last))) last.closes = h.closes;
    } else merged.push(h);
  }
  return merged;
}
export const hoursText = (h: ReturnType<typeof openingHours>) =>
  DAYS_FR.map((label, i) => {
    const d = h.filter((x) => x.day === i + 1);
    return `${label} : ${d.length ? d.map((x) => slotLabel({ open: x.opens, close: x.closes })).join(", ") : "fermé"}`;
  });

export interface SeoInput extends Nap {
  description: string | null;
  cuisines: readonly string[];
  priceRange: string | null;
  email: string | null;
  menuUrl: string | null;
  links: Partial<Record<string, string>>;
  keywords: readonly string[];
  hours: ReturnType<typeof openingHours>;
  bookingUrl: string | null;
  /** Jours particuliers et fermeture de la fiche Google reliée (tour 30). */
  specialDays?: readonly PublicSpecialDay[];
  closed?: ClosedStatus;
}

/** Balisage schema.org « Restaurant » (JSON-LD) à placer sur le site ; aucune note d'avis (interdit de s'auto-attribuer des avis). */
export function restaurantJsonLd(i: SeoInput): Record<string, unknown> {
  const sameAs = Object.values(i.links).filter((u): u is string => !!u);
  const ld: Record<string, unknown> = { "@context": "https://schema.org", "@type": "Restaurant", name: i.name };
  if (i.description) ld.description = i.description;
  if (i.addressLine || i.city)
    ld.address = {
      "@type": "PostalAddress",
      ...(i.addressLine ? { streetAddress: i.addressLine } : {}),
      ...(i.postalCode ? { postalCode: i.postalCode } : {}),
      ...(i.city ? { addressLocality: i.city } : {}),
      addressCountry: "FR",
    };
  if (i.phone) ld.telephone = i.phone;
  if (i.email) ld.email = i.email;
  if (i.website) ld.url = i.website;
  if (i.cuisines.length) ld.servesCuisine = [...i.cuisines];
  if (i.priceRange) ld.priceRange = i.priceRange;
  if (i.menuUrl) ld.hasMenu = i.menuUrl;
  // Fermé définitivement sur Google : rien n'invite plus à réserver (C21-261).
  if (i.bookingUrl && i.closed !== "definitif") {
    ld.acceptsReservations = true;
    ld.potentialAction = { "@type": "ReserveAction", target: i.bookingUrl };
  }
  if (i.hours.length && !i.closed)
    ld.openingHoursSpecification = i.hours.map((h) => ({
      ...slotLd({ open: h.opens, close: h.closes }),
      dayOfWeek: `https://schema.org/${DAYS[h.day - 1]}`,
    }));
  if (i.hours.length && !i.closed && i.specialDays?.length)
    ld.specialOpeningHoursSpecification = specialDaysLd(i.specialDays);
  if (sameAs.length) ld.sameAs = sameAs;
  return ld;
}

/** Fiche en texte simple, identique pour chaque annuaire et lisible par un assistant IA (à publier sur le site). */
export function plainProfile(i: SeoInput): string {
  const addr = [i.addressLine, [i.postalCode, i.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [
    `# ${i.name}`,
    i.description ?? "",
    "",
    i.cuisines.length ? `Cuisine : ${i.cuisines.join(", ")}` : "",
    i.priceRange ? `Gamme de prix : ${i.priceRange}` : "",
    addr ? `Adresse : ${addr}` : "",
    i.phone ? `Téléphone : ${i.phone}` : "",
    i.email ? `E-mail : ${i.email}` : "",
    i.website ? `Site : ${i.website}` : "",
    i.menuUrl ? `Carte : ${i.menuUrl}` : "",
    i.bookingUrl && i.closed !== "definitif" ? `Réservation en ligne : ${i.bookingUrl}` : "",
    // Fiche Google fermée : les horaires habituels ne valent plus, comme sur la page publique et dans le balisage.
    i.closed
      ? `Horaires : fermé ${i.closed === "definitif" ? "définitivement" : "temporairement"}`
      : i.hours.length
        ? `Horaires :\n${hoursText(i.hours)
            .map((l) => `- ${l}`)
            .join("\n")}`
        : "",
    !i.closed && i.hours.length && i.specialDays?.length
      ? `Jours particuliers :\n${i.specialDays
          .map((d) => `- ${d.date.split("-").reverse().join("/")} : ${d.slots.map(slotLabel).join(", ") || "fermé"}`)
          .join("\n")}`
      : "",
    ...Object.entries(i.links)
      .filter(([, u]) => !!u)
      .map(([k, u]) => `${LINK_KEYS.find((l) => l.code === k)?.label ?? k} : ${u}`),
  ]
    .filter((l, idx, all) => l !== "" || (idx > 0 && all[idx - 1] !== ""))
    .join("\n")
    .trim();
}

/** Cuisine saisie « Restaurant italien » : « italien », pour ne pas proposer « restaurant restaurant italien ». */
export const cuisineWord = (cuisine: string) =>
  cuisine
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fr-FR")
    .replace(/^restaurant( |$)/, "")
    // « Cuisine italienne » saisie en entier : « restaurant italien », jamais « restaurant cuisine italien » (C21-243).
    .replace(/^cuisine (?!d[eu]s? |d['’]|à |au |aux |sans )/, "");

const MASCULINE: Record<string, string> = {
  espagnole: "espagnol",
  grecque: "grec",
  turque: "turc",
  argentine: "argentin",
  latine: "latin",
  orientale: "oriental",
  provençale: "provençal",
  régionale: "régional",
  familiale: "familial",
  traditionnelle: "traditionnel",
  bretonne: "breton",
  bourguignonne: "bourguignon",
  allemande: "allemand",
  normande: "normand",
  flamande: "flamand",
  savoyarde: "savoyard",
  auvergnate: "auvergnat",
  catalane: "catalan",
  persane: "persan",
  afghane: "afghan",
  toscane: "toscan",
  végétale: "végétal",
  méridionale: "méridional",
  locale: "local",
};
/** « italienne » (la cuisine) → « italien » (le restaurant) : les cuisines se saisissent presque toujours au féminin. */
export const restaurantWord = (cuisine: string) =>
  cuisineWord(cuisine)
    .split(" ")
    .map((w) => MASCULINE[w] ?? (w.length >= 7 ? w.replace(/(en)ne$/, "$1").replace(/([ao]is|ain)e$/, "$1") : w))
    .join(" ");
/** Recherches tirées d'une cuisine : « restaurant italien paris », « cuisine italienne paris » ou « pizza paris ». */
export function cuisineKeywords(cuisine: string): { restaurant: string; dish: string } | null {
  const x = cuisineWord(cuisine);
  if (!x) return null;
  // On cherche « brasserie paris », pas « restaurant brasserie paris ».
  if (placeOf(x)) return { restaurant: x, dish: x };
  const r = restaurantWord(cuisine);
  // « Vietnamien » ou « Gastronomique » se cherchent aussi en « cuisine vietnamienne », « cuisine gastronomique ».
  const f = cuisineStyle(x);
  const style = r !== x || f !== x || /(?:ique|aire|erne)$/.test(x);
  return { restaurant: `restaurant ${r}`, dish: style ? `cuisine ${f.replace(/^cuisine /, "")}` : x };
}

/**
 * Titre et description de la page publique, d'après les deux premières cuisines : « Restaurant italien, français » et « cuisine
 * italienne, française ». Google affichait « Restaurant Italienne, Française » (C21-228).
 */
export function kitchenWords(cuisines: readonly string[]): { restaurant: string; kitchen: string } {
  const [a, b] = cuisines.flatMap((c) => cuisineKeywords(c) ?? []);
  if (!a) return { restaurant: "Restaurant", kitchen: "" };
  const second = (x: string, first: string) => (x && x !== first ? `, ${x}` : "");
  const plain = (x: string) => x.replace(/^(?:restaurant|cuisine) /, "");
  return {
    restaurant: `${a.restaurant.charAt(0).toLocaleUpperCase("fr-FR")}${a.restaurant.slice(1)}${second(plain(b?.restaurant ?? ""), plain(a.restaurant))}`,
    kitchen: `${a.dish}${second(a.dish.startsWith("cuisine ") ? plain(b?.dish ?? "") : (b?.dish ?? ""), plain(a.dish))}`,
  };
}

/**
 * Mots-clés proposés à partir de la ville et des cuisines (recherches locales typiques), sans doublon.
 * `closedSunday` : horaires connus, sans le dimanche ; « ouvert dimanche » n'est alors pas proposé.
 */
export function suggestKeywords(city: string | null, cuisines: readonly string[], closedSunday = false): string[] {
  const c = city?.trim();
  const out = new Set<string>();
  if (c) {
    out.add(`restaurant ${c}`);
    out.add(`où manger ${aLieu(c)}`);
    if (!closedSunday) out.add(`restaurant ouvert dimanche ${c}`);
    out.add(`restaurant groupe ${c}`);
  }
  for (const k of cuisines.slice(0, 5)) {
    const x = cuisineKeywords(k);
    if (!x) continue;
    out.add(c ? `${x.restaurant} ${c}` : x.restaurant);
    out.add(c ? `${x.dish} ${c}` : x.dish);
  }
  return [...out].slice(0, 15);
}

const STYLE_END =
  /(?:ique|aire|erne|fusion|corse|basque|russe|belge|suisse|créole|arabe|tex-mex|thaï|vegan|halal|casher|bio|du monde|de saison|du marché)$/;

/** Un type de lieu saisi comme cuisine : on EST une crêperie, on ne la met pas à la carte (CA04-15). */
const PLACE_F =
  /^(?!charcuterie)(?:\S+erie|pizzeria|trattoria|osteria|auberge|guinguette|taverne|cantine|cave)(?=\s|$)/;
const PLACE_M =
  /^(?:bars?|bistrots?|bistros?|bouchon|café|coffee[ -]shop|estaminet|fast[ -]?food|food[ -]truck|gastropub|glacier|grill|pub|restaurant|salon de thé|snack|steak[ -]?house|traiteur|wine bar|winstub)(?=\s|$)/;
const placeOf = (c: string) => (PLACE_F.test(c) ? `une ${c}` : PLACE_M.test(c) ? `un ${c}` : null);

const FEMININE = Object.fromEntries(Object.entries(MASCULINE).map(([f, m]) => [m, f]));
const feminine = (w: string) =>
  Object.hasOwn(FEMININE, w)
    ? FEMININE[w]!
    : w === "anchois"
      ? w
      : /(?:.{2}ien|éen)$/.test(w)
        ? `${w}ne`
        : (w.length >= 7 && /[ao]is$/.test(w)) || /.cain$/.test(w)
          ? `${w}e`
          : w;
/** « Italien », « Libanais traditionnel » (le restaurant) → « italienne », « libanaise traditionnelle » (la cuisine). */
const cuisineStyle = (c: string) => {
  const words = c.split(" ");
  return feminine(words[0]!) === words[0] ? c : words.map(feminine).join(" ");
};
/** Un régime se propose dans des plats : dire « une cuisine végétarienne » laisserait croire que toute la carte l'est. */
const DIETS: Record<string, string> = {
  végétarien: "végétariens",
  végétariens: "végétariens",
  végétalien: "végétaliens",
  végétaliens: "végétaliens",
  "sans gluten": "sans gluten",
};

/**
 * Description proposée à partir des seules données de la fiche (à relire et personnaliser) : jamais « fait maison »,
 * « produits frais », téléphone ou privatisation si la fiche ne le dit pas.
 */
export function draftDescription(
  i: Pick<SeoInput, "name" | "city" | "cuisines" | "priceRange" | "bookingUrl">,
): string {
  // « Italienne » se dit d'une cuisine, « Pizza » se sert : « une cuisine Italienne, Pizza » ne se dit pas (C04-244).
  const said = i.cuisines.slice(0, 3).map((c) => c.trim().toLocaleLowerCase("fr-FR"));
  const places = said.flatMap((c) => placeOf(c) ?? []);
  const rest = said.filter((c) => !placeOf(c)).map((c) => c.replace(/^cuisine /, ""));
  const diets = rest.flatMap((c) => (Object.hasOwn(DIETS, c) ? DIETS[c]! : []));
  const kinds = rest.filter((c) => !Object.hasOwn(DIETS, c)).map(cuisineStyle);
  const isStyle = (c: string) => restaurantWord(c) !== c || STYLE_END.test(c);
  const styles = kinds.filter(isStyle),
    served = kinds.filter((c) => !isStyle(c));
  const and = (a: string[]) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} et ${a[a.length - 1]}` : a.join(""));
  const where = i.city ? ` ${aLieu(i.city)}` : "";
  const offers = [
    ...(styles.length ? [`une cuisine ${and(styles)}`] : []),
    ...(diets.length ? [`des plats ${and(diets)}`] : []),
  ];
  return (
    `${i.name} est ${and(places) || "un restaurant"}${where}${offers.length ? ` qui propose ${and(offers)}` : ""}. ` +
    (served.length ? `À la carte : ${and(served)}. ` : "") +
    "Une adresse pour déjeuner ou dîner, entre amis, en famille ou entre collègues. " +
    (i.bookingUrl ? "Réservez votre table en ligne en quelques secondes. " : "") +
    "Toute l'équipe sera ravie de vous accueillir."
  );
}

export interface AuditContext {
  input: SeoInput;
  /** Établissement contrôlé : le conseil « adresse » mène à sa fiche (v0.412, audit BUG-001). */
  establishmentId?: string;
  listings: readonly { directory: string; status: string; stale: boolean }[];
  reviewUrl: string | null;
  recentReviews: number;
  repliedRecentReviews: number;
  /** Fiche Google reliée, même pas encore lue : ses horaires s'écrivent depuis la page Référencement. */
  googleLinked?: boolean;
  /**
   * Fiche Google reliée, telle que lue à la dernière synchronisation (v0.635, audit MKX-10) : un téléphone, un site, une
   * description ou des horaires présents sur Google comptent même s'ils ne sont pas recopiés dans la fiche Référencement.
   */
  google?: { phone: string | null; website: string | null; description: string | null; hasHours: boolean } | null;
}
export interface AuditCheck {
  code: string;
  label: string;
  ok: boolean;
  weight: number;
  advice: string;
  href?: string;
}

/** Contrôle de visibilité : critères pondérés (poids entiers), chacun avec un conseil concret. */
export function auditChecks(a: AuditContext): AuditCheck[] {
  const i = a.input;
  const g = a.google ?? null;
  const desc = (i.description?.trim() || g?.description?.trim()) ?? "";
  const online = a.listings.filter((l) => l.status === "en_ligne");
  const lc = desc.toLocaleLowerCase("fr-FR");
  // Cuisine « Italienne », description « restaurant italien » : c'est bien cité.
  // Sans accents ni pluriel, comme la page Mots-clés : « Crêperie » cite bien « creperie ».
  const cites = (w: string) => lc.includes(w.toLocaleLowerCase("fr-FR")) || textCovers(desc, w);
  return [
    {
      code: "nap",
      label: "Nom et adresse complets",
      ok: !!(i.addressLine && i.postalCode && i.city),
      weight: 3,
      advice: "Complétez l'adresse de l'établissement (Réglages › Mes restaurants).",
      href: a.establishmentId ? `/administration/etablissements/${a.establishmentId}` : "/administration",
    },
    {
      code: "phone",
      label: "Téléphone public",
      ok: !!i.phone || !!g?.phone,
      weight: 2,
      advice: "Ajoutez le numéro que les clients appellent.",
    },
    {
      code: "website",
      label: "Site internet",
      ok: !!i.website || !!g?.website,
      weight: 2,
      advice: "Indiquez votre site (ou votre page de réservation).",
    },
    {
      code: "description",
      label: `Description de ${DESCRIPTION_MIN} à ${DESCRIPTION_MAX} caractères`,
      ok: desc.length >= DESCRIPTION_MIN && desc.length <= DESCRIPTION_MAX,
      weight: 2,
      advice: "Utilisez la description proposée puis personnalisez-la.",
    },
    {
      code: "local_words",
      label: "La description cite la ville et la cuisine",
      ok: !!desc && !!i.city && cites(i.city) && i.cuisines.some((c) => cites(c) || cites(restaurantWord(c))),
      weight: 2,
      advice: "Les recherches sont locales (« restaurant italien Lyon ») : citez la ville et le type de cuisine.",
    },
    {
      code: "cuisine",
      label: "Type de cuisine et gamme de prix",
      ok: i.cuisines.length > 0 && !!i.priceRange,
      weight: 1,
      advice: "Choisissez la cuisine et la gamme de prix.",
    },
    {
      code: "hours",
      label: "Horaires connus",
      ok: i.hours.length > 0 || !!g?.hasHours,
      weight: 2,
      // « Ma fiche Google » ne fait qu'afficher : les horaires s'écrivent sur cette page, une fois la fiche reliée (C04-450).
      ...(a.googleLinked
        ? { advice: "Écrivez-les dans « Horaires sur Google », plus bas sur cette page." }
        : {
            advice: "Reliez votre fiche Google dans Réglages › Connexions : ses horaires sont repris ici.",
            href: "/administration/connexions",
          }),
    },
    { code: "menu", label: "Carte en ligne", ok: !!i.menuUrl, weight: 1, advice: "Ajoutez le lien vers votre carte." },
    {
      code: "booking",
      label: "Réservation en ligne active",
      ok: !!i.bookingUrl,
      weight: 2,
      advice: "Activez la réservation en ligne : le lien est ajouté au balisage.",
      href: "/reservations-google",
    },
    {
      code: "social",
      label: "Au moins un réseau social relié",
      // Un lien Google Maps, Tripadvisor ou TheFork n'est pas un réseau social.
      ok: ["instagram", "facebook", "tiktok"].some((k) => i.links[k]),
      weight: 1,
      advice: "Ajoutez vos liens Instagram, Facebook ou TikTok.",
    },
    {
      code: "review_link",
      label: "Lien « laisser un avis »",
      ok: !!a.reviewUrl,
      weight: 1,
      advice: "Renseignez le lien pour laisser un avis dans Google › Lien et QR code.",
      href: "/reputation/lien",
    },
    {
      code: "recent_reviews",
      label: "Avis récents (90 jours)",
      ok: a.recentReviews > 0,
      weight: 2,
      advice:
        "Demandez un avis à tous vos clients (QR code sur l'addition), sans trier les contents, jamais d'avis achetés ni rédigés par vous.",
    },
    {
      code: "replies",
      label: "Réponse à au moins 80 % des avis récents",
      ok: a.recentReviews > 0 && a.repliedRecentReviews * 5 >= a.recentReviews * 4,
      weight: 2,
      advice: "Répondez aux avis : les réponses préparées sont dans Google › Avis.",
      href: "/reputation",
    },
    {
      code: "google_listing",
      label: "Fiche Google vérifiée",
      ok: online.some((l) => l.directory === "google"),
      weight: 3,
      advice: "Créez ou revendiquez votre fiche Google, puis cochez-la ci-dessous.",
    },
    {
      code: "directories",
      label: "Présent sur au moins 4 annuaires",
      ok: online.length >= 4,
      weight: 2,
      advice: "Copiez la même fiche sur Apple Plans, Bing, Tripadvisor, TheFork…",
    },
    {
      code: "consistent",
      label: "Annuaires à jour",
      ok: online.length > 0 && !online.some((l) => l.stale),
      weight: 3,
      advice: online.length
        ? "Une information a changé depuis la vérification : corrigez les annuaires signalés."
        : "Aucun annuaire vérifié pour l'instant : cochez ci-dessous ceux où votre fiche est à jour.",
    },
  ];
}

export const auditScore = (checks: readonly AuditCheck[]) => ({
  earned: checks.filter((c) => c.ok).reduce((s, c) => s + c.weight, 0),
  total: checks.reduce((s, c) => s + c.weight, 0),
});
