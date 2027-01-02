/** Règles des campagnes e-mail : segments, personnalisation, limites d'envoi (Gmail). */
import { LIEN_DANS_TEXTE, finDeLien } from "@/lib/format/liens";
import { segmentTag } from "@/lib/customers/tags";
import { placerNom } from "@/lib/format/lieu";

export const SEGMENTS = [
  { code: "accord", label: "Tous les clients d'accord", hint: "Toutes les fiches avec un accord e-mail." },
  { code: "vip", label: "Clients VIP", hint: "Fiches marquées VIP." },
  { code: "habitues", label: "Habitués", hint: "Venus 3 fois ou plus." },
  {
    code: "inactifs",
    label: "Clients à faire revenir",
    hint: "Pas venus depuis plus de 90 jours, sans réservation ni groupe à venir, ni relance depuis.",
  },
  {
    code: "nouveaux",
    label: "Nouveaux clients",
    hint: "Première visite il y a moins de 60 jours, pas encore remerciés.",
  },
  {
    code: "anniversaire",
    label: "Anniversaires à venir",
    hint: "Anniversaire dans les 30 prochains jours, pas encore invités.",
  },
  {
    code: "recompense",
    label: "Récompense de fidélité à offrir",
    hint: "Au moins une récompense disponible (programme de fidélité actif), pas prévenus depuis 30 jours.",
  },
  {
    code: "presque",
    label: "À une visite d'une récompense",
    hint: "Plus qu'une visite avant la prochaine récompense (programme actif), pas prévenus depuis 30 jours.",
  },
] as const;
/**
 * Suite d'une newsletter (C04-435) : `suite:<première newsletter>:<ses destinataires>`, soit les mêmes clients moins ceux qui
 * l'ont déjà reçue. Au-delà de 400 clients, ou arrêtée en route, elle ne pouvait plus être finie sans récrire à tout le monde.
 */
const SUITE = /^suite:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):(.+)$/u;
export const suiteSegment = (racine: string, base: string) => `suite:${racine}:${base}`;
export function suiteDe(segment: string): { racine: string; base: string } | null {
  const m = SUITE.exec(segment);
  return m ? { racine: m[1]!, base: m[2]! } : null;
}
export const segmentLabel = (c: string): string => {
  const suite = suiteDe(c);
  if (suite) return `${segmentLabel(suite.base)}, sauf ceux qui l'ont déjà reçue`;
  const tag = segmentTag(c);
  return tag !== null ? `Clients avec l'étiquette « ${tag} »` : (SEGMENTS.find((s) => s.code === c)?.label ?? c);
};
/** Segment connu : un des segments fixes, ou une étiquette de fiche (`tag:…`). */
const isBase = (c: string) => SEGMENTS.some((s) => s.code === c) || /^tag:\S.{0,29}$/u.test(c);
export const isSegment = (c: string) => isBase(suiteDe(c)?.base ?? c);

/**
 * Gmail limite un compte ordinaire à environ 500 destinataires par jour. Une campagne ne part que si tous les e-mails de la
 * boîte sur 24 h plus ses destinataires restent sous 450 : 50 gardés pour les e-mails de service (MK-13, v0.583).
 */
export const MAX_PER_CAMPAIGN = 400;
export const MAX_MARKETING_PER_DAY = 450;
export const INACTIVE_DAYS = 90;
export const NEW_DAYS = 60;
export const BIRTHDAY_DAYS = 30;
/**
 * Un même motif n'est pas écrit deux fois au même client : invité pour son anniversaire le 1er, il l'était de nouveau par la
 * campagne du 20 (C04-238). Les segments sans motif (tous, VIP, habitués, étiquettes) ne sont pas limités.
 */
export const REPEAT_DAYS: Readonly<Record<string, number>> = {
  inactifs: 90,
  anniversaire: 60,
  nouveaux: 90,
  recompense: 30,
  presque: 30,
};
/** Fenêtre d'observation des résultats après l'envoi. */
export const RESULT_DAYS = 30;

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).getTime();
export const daysBetween = (from: string, to: string) => Math.round((day(to) - day(from)) / 86_400_000);

/** Nombre de jours avant le prochain anniversaire (date de naissance AAAA-MM-JJ, année ignorée ; 29/02 fêté le 28/02 les autres années). */
export function daysToBirthday(birthday: string, today: string): number {
  const y = Number(today.slice(0, 4));
  const md = birthday.slice(5);
  const at = (year: number) => {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return `${year}-${md === "02-29" && !leap ? "02-28" : md}`;
  };
  const d = daysBetween(today, at(y));
  return d >= 0 ? d : daysBetween(today, at(y + 1));
}

/** Jours autour de la réservation où l'anniversaire du client est rappelé à l'équipe. */
const BIRTHDAY_NEAR = 3;
/** Date où l'anniversaire est fêté, si elle tombe à trois jours au plus de `day` ; sinon null (C04-311). */
export function birthdayNear(birthday: string | null, day: string): string | null {
  if (!birthday) return null;
  const from = new Date(`${day}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - BIRTHDAY_NEAR);
  const start = from.toISOString().slice(0, 10);
  const n = daysToBirthday(birthday, start);
  if (n > 2 * BIRTHDAY_NEAR) return null;
  from.setUTCDate(from.getUTCDate() + n);
  return from.toISOString().slice(0, 10);
}

export interface AudienceStats {
  tags?: readonly string[];
  vip: boolean;
  birthday: string | null;
  visits: number;
  firstVisit: string | null;
  lastVisit: string | null;
  /** Programme de fidélité actif de l'établissement : récompenses disponibles et visites manquantes (absent = pas de programme). */
  loyalty?: { available: number; toNext: number } | null;
  /** Réservation à venir, ou confirmée il y a moins de 90 jours et jamais pointée « arrivée » : le client est sans doute venu. */
  upcoming?: boolean;
  /** Segments pour lesquels ce client a déjà reçu un e-mail dans la fenêtre de `REPEAT_DAYS`. */
  solicited?: readonly string[];
}

export function inSegment(segment: string, c: AudienceStats, today: string): boolean {
  const tag = segmentTag(segment);
  if (tag !== null) return !!c.tags?.includes(tag);
  if (c.solicited?.includes(segment)) return false;
  switch (segment) {
    case "accord":
      return true;
    case "vip":
      return c.vip;
    case "habitues":
      return c.visits >= 3;
    case "inactifs":
      // Table déjà réservée : « vous nous manquez » tombait à côté (C04-237).
      return !c.upcoming && !!c.lastVisit && daysBetween(c.lastVisit, today) > INACTIVE_DAYS;
    case "nouveaux":
      return !!c.firstVisit && daysBetween(c.firstVisit, today) < NEW_DAYS;
    case "anniversaire":
      return !!c.birthday && daysToBirthday(c.birthday, today) <= BIRTHDAY_DAYS;
    case "recompense":
      return (c.loyalty?.available ?? 0) >= 1;
    case "presque":
      return !!c.loyalty && c.loyalty.available === 0 && c.loyalty.toNext === 1;
    default:
      return false;
  }
}

/**
 * Fiches à la même adresse réunies avant de choisir un segment : un client venu hier sous une deuxième fiche recevait « vous
 * nous manquez » à cause de l'ancienne (C04-157). La première fiche de chaque adresse sert au message.
 */
export function mergeContacts<T extends AudienceStats & { tags: readonly string[]; tracking: boolean }>(
  rows: readonly T[],
  key: (row: T) => string,
): T[] {
  const out = new Map<string, T>();
  const pick = (a: string | null, b: string | null, later: boolean) => (a && b ? (a > b === later ? a : b) : (a ?? b));
  for (const x of rows) {
    const a = out.get(key(x));
    if (!a) {
      out.set(key(x), x);
      continue;
    }
    out.set(key(x), {
      ...a,
      vip: a.vip || x.vip,
      tags: [...new Set([...a.tags, ...x.tags])],
      birthday: a.birthday ?? x.birthday,
      visits: a.visits + x.visits,
      firstVisit: pick(a.firstVisit, x.firstVisit, false),
      lastVisit: pick(a.lastVisit, x.lastVisit, true),
      upcoming: !!a.upcoming || !!x.upcoming,
      solicited: [...new Set([...(a.solicited ?? []), ...(x.solicited ?? [])])],
      // La mesure des ouvertures demande un accord : un refus sur une des fiches l'emporte.
      tracking: a.tracking && x.tracking,
      loyalty:
        a.loyalty && x.loyalty
          ? {
              available: Math.max(a.loyalty.available, x.loyalty.available),
              toNext: Math.min(a.loyalty.toNext, x.loyalty.toNext),
            }
          : (a.loyalty ?? x.loyalty),
    });
  }
  return [...out.values()];
}

const CIVILITY = /^(?:m|mr|mme|mlle|monsieur|madame|mademoiselle)(?:\.\s*|\s+|$)/i;
const NOT_A_NAME =
  /^(?:client|cliente|clients|inconnue?|anonyme|test|x+|n\/?a|sans nom|null|undefined|pr[ée]nom|nom|vip|walk[ -]?in|passage|r[ée]sa|r[ée]servations?|direct|comptoir|terrasse|google|the ?fork|opentable|zenchef|web|site|t[ée]l(?:[ée]phone)?|(?:soci[ée]t[ée]|groupe|entreprise) .*|(?:et|&) .*)$/iu;
/**
 * Ce que l'équipe note à côté du prénom ne s'écrit jamais au client : « Marie (VIP) », « marie - allergie noix » donnaient
 * « Bonjour Marie - Allergie Noix, » dans la newsletter (C04-489).
 */
const sansNote = (v: string) =>
  v
    .replace(/\s*[([{,;:*#|].*$/su, "")
    .replace(/\s+[-–—]\s+.*$/su, "")
    .replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{M}\p{N}@]+$/gu, "");
const LINK_WORD = /^(?:et|ou|de|du|des|d|la|le)$/;

/**
 * Prénom à écrire dans un message, à partir de ce qui a été tapé au comptoir : « MARIE » et « marie » deviennent « Marie »,
 * « Mme Claire » devient « Claire ». Une initiale, un numéro ou « Client » n'est pas un prénom : null (C04-239).
 */
export function greetingName(raw: string | null | undefined): string | null {
  const name = sansNote((raw ?? "").trim().replace(/\s+/g, " ").replace(CIVILITY, "").trim());
  if (!/\p{L}{2}|\p{Script=Han}/u.test(name) || /[\d@]/.test(name) || NOT_A_NAME.test(name)) return null;
  const lower = name.toLocaleLowerCase("fr-FR"),
    upper = name.toLocaleUpperCase("fr-FR");
  // Déjà écrit avec soin (« Jean-Paul », « McKenzie ») ou initiales d'usage (« JB ») : gardé tel quel.
  if ((name !== lower && name !== upper) || (name === upper && /^[^AEIOUYÀ-Ý]{2,3}$/.test(name))) return name;
  let first = true;
  return lower.replace(/\p{L}+/gu, (w) => {
    const keep = !first && LINK_WORD.test(w);
    first = false;
    return keep ? w : w.charAt(0).toLocaleUpperCase("fr-FR") + w.slice(1);
  });
}

/**
 * Autres façons d'écrire les deux marqueurs (« [prénom] », « { Prenom } », « {{prenom}} », « {firstname} », « {etablissement} »).
 * Elles partaient telles quelles à tous les clients (C04-490).
 */
const lireMarqueurs = (text: string, restaurantConnu: boolean) => {
  const t = text.replace(
    /\{\{?\s*(?:pr[ée]noms?|first ?_?name)\s*\}?\}|\[\s*pr[ée]noms?\s*\]|%\s*pr[ée]nom\s*%/giu,
    "{prénom}",
  );
  // Les réponses aux avis remplissent elles-mêmes {etablissement} : on n'y touche que si le nom est donné.
  if (!restaurantConnu) return t;
  return t.replace(
    /\{\{?\s*(?:restaurant|(?:nom du )restaurant|[ée]tablissement)\s*\}?\}|\[\s*(?:nom du )?(?:restaurant|[ée]tablissement)\s*\]/giu,
    "{restaurant}",
  );
};
/** Premier marqueur qu'ALTAIR ne sait pas remplir (« {nom} », « [date] »), ou null. « [Nouveau] » est un texte, pas un marqueur. */
export function marqueurInconnu(text: string | null | undefined): string | null {
  const t = lireMarqueurs(text ?? "", true).replace(/\{(?:prénom|restaurant)\}/g, "");
  return (
    /\{[^{}\n]{1,40}\}|\[\s*(?:votre |ton |le |la )?(?:nom|date|heure|jour|lien|ville|adresse|t[ée]l[ée]phone|num[ée]ro|client|table)\s*\]/iu.exec(
      t,
    )?.[0] ?? null
  );
}

/** Remplace {restaurant} par le nom de l'établissement : un SMS ne dit pas de lui-même qui écrit (C04-240). */
const nameRestaurant = (text: string, establishment: string | null | undefined) =>
  establishment ? placerNom(text, "{restaurant}", establishment) : text;

/**
 * Remplace {prénom} ; sans prénom connu, le mot disparaît proprement : « Bonjour {prénom}, » → « Bonjour, » et, en tête de
 * phrase, « {prénom}, vous nous manquez » → « Vous nous manquez » (l'objet commençait par une virgule, C04-124).
 */
export function personalize(raw: string, firstName: string | null, establishment?: string | null): string {
  const text = nameRestaurant(lireMarqueurs(raw, !!establishment), establishment);
  const f = greetingName(firstName);
  if (f) return text.replace(/\{pr[ée]nom\}/gi, () => f);
  // Un objet fait du seul prénom (« {prénom} ! ») arrivait vide.
  if (/^[^\p{L}\p{N}]*\{pr[ée]nom\}[^\p{L}\p{N}]*$/iu.test(text)) return text.replace(/\{pr[ée]nom\}/giu, "Bonjour");
  return (
    text
      // « Cher {prénom}, » sans prénom : « Bonjour, », jamais « Cher, ».
      .replace(/(^|[^\p{L}])Ch(?:er|ère)(?:\(e\)|[·.]e|\/chère)?[ \t]+\{pr[ée]nom\}/giu, "$1Bonjour")
      .replace(/(^|[^\p{L}])Dear[ \t]+\{pr[ée]nom\}/giu, "$1Hello")
      .replace(
        /((?:^|[.!?…][ \t])[^\p{L}\p{N}{}\n]*)\{pr[ée]nom\}[ \t]*[,:!]*[ \t]*(\p{L}?)/gimu,
        (_m, before: string, next: string) => before + next.toLocaleUpperCase("fr-FR"),
      )
      // « Soirée jazz : {prénom}, venez » : ni « : , venez », ni majuscule après les deux-points.
      .replace(/([:;–—][ \t]+)\{pr[ée]nom\}[ \t]*[,:!]+[ \t]*/giu, "$1")
      .replace(/,[ \t]*\{pr[ée]nom\}(?=[ \t]*(?:[,.!?;:]|$))/gimu, "")
      // « Merci à {prénom} », « avec {prénom} et l'équipe », « Pour {prénom} : … » : le petit mot part avec le prénom.
      .replace(
        /(^|[^\p{L}])(?:à|de|pour|avec|chez)[ \t]+\{pr[ée]nom\}[ \t]+et[ \t]+(?=(?:à|aux?|de|du|des|pour|avec|chez)[ \t]|d['’])/giu,
        "$1",
      )
      .replace(/((?:^|[^\p{L}])(?:à|de|pour|avec|chez)[ \t]+)\{pr[ée]nom\}[ \t]+et[ \t]+/giu, "$1")
      .replace(
        /(^|\n)(?:à|pour|avec|chez)[ \t]+\{pr[ée]nom\}[ \t]*[:,]?[ \t]*(\p{L}?)/giu,
        (_m, a: string, l: string) => a + l.toLocaleUpperCase("fr-FR"),
      )
      .replace(/(merci(?: beaucoup| encore| infiniment)?)[ \t]+à[ \t]+\{pr[ée]nom\}/giu, "$1")
      // « Une table pour {prénom} vous attend » : « pour vous vous attend » se répétait.
      .replace(/[ \t]+(?:à|pour|avec|chez)[ \t]+\{pr[ée]nom\}(?=[ \t]+(?:vous|t['’]|te)(?!\p{L}))/giu, "")
      // « Nous pensons à {prénom}. » : « à vous », jamais une phrase coupée. « Le menu de {prénom} » reste « Le menu ».
      .replace(
        /([ \t](?:à|pour|avec|chez)[ \t]+)\{pr[ée]nom\}/giu,
        `$1${/(?:^|[^\p{L}])(?:tu|toi|ton|ta|tes|t['’])(?!\p{L})/iu.test(text) ? "toi" : "vous"}`,
      )
      .replace(/[ \t]+de[ \t]+\{pr[ée]nom\}/giu, "")
      .replace(/[ \t]?\{pr[ée]nom\}/gi, "")
  );
}

export function campaignText(
  body: string,
  firstName: string | null,
  footer: { establishment: string; unsubscribe: string; trackLink?: (index: number) => string },
): string {
  const text = personalize(body, firstName, footer.establishment).trim();
  const main = footer.trackLink ? trackLinks(text, footer.trackLink) : text;
  const measure = footer.trackLink
    ? `\nComme vous l'avez accepté, nous mesurons l'ouverture de cet e-mail et les clics sur ses liens. Pour arrêter cette mesure ou ne plus recevoir nos nouvelles : ${footer.unsubscribe}`
    : `\nVous recevez cet e-mail parce que vous avez accepté de recevoir nos nouvelles. Pour ne plus en recevoir : ${footer.unsubscribe}`;
  return `${main}\n\n—\n${footer.establishment}${measure}`;
}

/* ───────────── v0.570 : mesure des ouvertures et des clics (avec accord séparé du client, CNIL) ───────────── */

/** Liens du message, dans l'ordre : le lien suivi n° i renvoie toujours vers le i-ième (jamais vers une adresse reçue). */
export function campaignLinks(text: string): string[] {
  return [...text.matchAll(LIEN_DANS_TEXTE)].map((m) => finDeLien(m[0]).url).filter((u) => u.length > 0);
}

/** Remplace chaque lien du message par son lien suivi (n° d'ordre), sans toucher au texte autour. */
export function trackLinks(text: string, link: (index: number) => string): string {
  let i = 0;
  return text.replace(LIEN_DANS_TEXTE, (m) => {
    const { url, rest } = finDeLien(m);
    return url ? link(i++) + rest : m;
  });
}

/** Taux en pour cent entier (« Donnée manquante » quand personne n'est mesuré : null). */
export const rate = (n: number, of: number): number | null => (of > 0 ? Math.round((n * 100) / of) : null);

/* ───────────── v0.111 : campagnes suggérées et version SMS ───────────── */

/** Longueur maximale de la version SMS (deux SMS concaténés de 153 caractères). */
export const MAX_SMS_LENGTH = 306;
/**
 * Nombre de SMS facturés pour un texte (alphabet GSM : 160 caractères seul, 153 par partie au-delà ; 70 / 67 hors GSM).
 * Dans l'alphabet GSM, € ^ { } [ ] ~ | et la barre oblique inverse prennent deux places ; hors GSM, un emoji aussi (UTF-16).
 */
export function smsParts(text: string): number {
  if (!text) return 0;
  const gsm = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/u.test(
    text,
  );
  const n = gsm ? text.length + (text.match(/[\^{}\\[~\]|€]/g)?.length ?? 0) : text.length;
  const [one, many] = gsm ? [160, 153] : [70, 67];
  return n <= one ? 1 : Math.ceil(n / many);
}

/**
 * Modèles de campagne proposés automatiquement selon les clients concernés aujourd'hui.
 * Le texte reste à relire : rien n'est envoyé sans une action humaine.
 */
export const CAMPAIGN_TEMPLATES = [
  {
    code: "inactifs",
    segment: "inactifs",
    title: "Vous nous manquez",
    subject: "{prénom}, vous nous manquez",
    body: "Bonjour {prénom},\n\nCela fait un moment que nous n'avons pas eu le plaisir de vous recevoir.\n\nNous serions ravis de vous accueillir de nouveau et de vous faire découvrir nos plats du moment.\n\nRéservez en répondant à cet e-mail ou par téléphone.\n\nÀ très vite,\nL'équipe",
    ask: ["Réservez en répondant à cet e-mail ou par téléphone.", "Réservez en ligne : {lien}"],
    sms: "{prénom}, vous nous manquez ! On vous garde une table ? Réservez par téléphone. {restaurant}",
  },
  {
    code: "anniversaire",
    segment: "anniversaire",
    title: "Joyeux anniversaire",
    subject: "{prénom}, votre anniversaire approche",
    body: "Bonjour {prénom},\n\nVotre anniversaire approche et nous serions heureux de le fêter avec vous.\n\nRéservez votre table : nous préparerons une attention pour l'occasion.\n\nÀ très bientôt,\nL'équipe",
    ask: [
      "nous préparerons une attention pour l'occasion.",
      "nous préparerons une attention pour l'occasion.\n\nRéserver en ligne : {lien}",
    ],
    sms: "{prénom}, votre anniversaire approche : venez le célébrer, une attention vous attend. Réservez par téléphone. {restaurant}",
  },
  {
    code: "recompense",
    segment: "recompense",
    title: "Votre récompense fidélité",
    subject: "{prénom}, votre récompense vous attend",
    body: "Bonjour {prénom},\n\nMerci pour votre fidélité : une récompense vous attend lors de votre prochaine visite.\n\nIl suffit de vous présenter à l'accueil.\n\nÀ très vite,\nL'équipe",
    ask: ["vous présenter à l'accueil.", "vous présenter à l'accueil.\n\nRéserver en ligne : {lien}"],
    sms: "{prénom}, merci pour votre fidélité : une récompense vous attend à votre prochaine visite ! {restaurant}",
  },
  {
    code: "presque",
    segment: "presque",
    title: "Plus qu'une visite",
    subject: "{prénom}, plus qu'une visite avant votre récompense",
    body: "Bonjour {prénom},\n\nPlus qu'une visite et vous profiterez de votre récompense fidélité.\n\nNous vous attendons : réservez en répondant à cet e-mail.\n\nÀ bientôt,\nL'équipe",
    ask: [
      "Nous vous attendons : réservez en répondant à cet e-mail.",
      "Nous vous attendons. Réservez en ligne : {lien}",
    ],
    sms: "{prénom}, plus qu'une visite avant votre récompense fidélité ! On vous attend. {restaurant}",
  },
  {
    code: "nouveaux",
    segment: "nouveaux",
    title: "Merci de votre visite",
    subject: "{prénom}, merci de votre visite",
    body: "Bonjour {prénom},\n\nMerci de votre visite chez nous, nous espérons que vous avez passé un bon moment.\n\nVotre avis nous aide beaucoup, et nous serons ravis de vous accueillir à nouveau.\n\nÀ bientôt,\nL'équipe",
    sms: "{prénom}, merci de votre visite ! Au plaisir de vous revoir très vite. {restaurant}",
  },
] as const;
/** Ce qu'ALTAIR connaît du restaurant et qu'un message proposé peut donner au client (absent : le texte s'en passe). */
export interface TemplateLinks {
  booking?: string | null;
  review?: string | null;
  phone?: string | null;
}
/**
 * Texte proposé avec le lien pour réserver, celui pour laisser un avis et le téléphone du restaurant (C04-269) : « Votre avis
 * nous aide beaucoup » ne disait pas où le donner, et « Réservez par téléphone » n'indiquait aucun numéro.
 */
export function templateTexts(t: (typeof CAMPAIGN_TEMPLATES)[number], links: TemplateLinks) {
  const { booking, review, phone } = links;
  let body: string = t.body;
  if ("ask" in t && booking) body = body.replace(t.ask[0], () => t.ask[1].replace("{lien}", () => booking));
  else if (phone) body = body.replace("ou par téléphone.", () => `ou au ${phone}.`);
  if (review)
    body = body.replace(
      "Votre avis nous aide beaucoup, et nous serons",
      () => `Votre avis nous aide beaucoup : ${review}\n\nNous serons`,
    );
  return { body, sms: phone ? t.sms.replace("Réservez par téléphone.", () => `Réservez au ${phone}.`) : t.sms };
}

/** Ajoute une ligne avant la formule de fin (« À très vite, L'équipe »), sinon à la fin du message. */
export function insertBeforeClosing(text: string, line: string): string {
  const body = text.trimEnd();
  if (!body) return line;
  const cut = body.lastIndexOf("\n\n");
  const last = body.slice(cut + 2);
  return cut > 0 && last.length <= 120 && /^(?:à |au plaisir|cordialement|l['’]équipe|merci|bien à)/iu.test(last)
    ? `${body.slice(0, cut)}\n\n${line}\n\n${last}`
    : `${body}\n\n${line}`;
}

export const findTemplate = (code: string | null | undefined) =>
  CAMPAIGN_TEMPLATES.find((t) => t.code === code) ?? null;

/** Suggestions du jour : modèles dont le segment compte au moins un client d'accord, le plus grand public d'abord. */
export function suggestCampaigns(counts: Readonly<Record<string, number>>) {
  return CAMPAIGN_TEMPLATES.map((t) => ({ template: t, count: counts[t.segment] ?? 0 }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count);
}
