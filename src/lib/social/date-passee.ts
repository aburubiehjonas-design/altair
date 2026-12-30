import { isPeriod, seasonalMoments } from "@/lib/google-posts/rules";
import { mentionsMoment } from "@/lib/social/deja-dit";
import { addDaysIso } from "@/lib/social/rules";

/**
 * Texte qui annonce une date déjà passée le jour où il paraît (appli MARKETING, tour 93) : publication déplacée, validée en
 * retard ou reprise d'une ancienne, avec « samedi 20 décembre » resté dans la légende. Lit aussi « 12月20日 » (tour 97 : une
 * publication Xiaohongshu en retard, dans une langue que le restaurant ne relit pas forcément). Module pur.
 */
const MONTHS: Record<string, number> = {
  janvier: 1,
  janv: 1,
  jan: 1,
  février: 2,
  fevrier: 2,
  févr: 2,
  fevr: 2,
  fév: 2,
  mars: 3,
  avril: 4,
  avr: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  juil: 7,
  août: 8,
  aout: 8,
  septembre: 9,
  sept: 9,
  octobre: 10,
  oct: 10,
  novembre: 11,
  nov: 11,
  décembre: 12,
  decembre: 12,
  déc: 12,
};
/** Au-delà, la date citée est un souvenir ou un anniversaire, pas une annonce restée dans le texte. */
const RECENT_DAYS = 60;
const DATE = new RegExp(
  `(^|[^\\p{L}\\d])(depuis (?:le )?)?(\\d{1,2})(?:er)?\\s+(${Object.keys(MONTHS)
    .sort((a, b) => b.length - a.length)
    .join("|")})(?![\\p{L}])\\.?(?:\\s+(\\d{4})(?!\\d))?`,
  "giu",
);
/** « 12月20日 », « 12月24日至26日 » (jusqu'au 26), « 12月3日起 » (depuis le 3 : rien à signaler). */
const ZH_DATE = /(\d{1,2})月(\d{1,2})[日号](?: ?[至到~—–-] ?(\d{1,2})[日号])?(起|开始)?/g;
/**
 * « 31/12/2026 », « le 09/01 », « samedi 9/01 » (C12-410). Sans année, il faut un mot de date devant et un mois à deux chiffres :
 * « 24/7 », « noté 10/10 » et « le 1/2 pichet » ne sont pas des dates.
 */
const NUMERIC =
  /(^|[^\d.,/])(depuis (?:le )?)?((?:le|du|au|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) )?(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}|\d{2}))?(?![\d/])/giu;
const MONTH_NAMES = Object.keys(MONTHS).filter((m, i, all) => all.findIndex((x) => MONTHS[x] === MONTHS[m]) === i);
const iso = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 ? t.toISOString().slice(0, 10) : null;
};

/** Date citée telle qu'écrite (« 20 décembre »), ou null. Une date à venir dans le même texte (« du 20 au 30 ») suffit à se taire. */
export function datePassee(text: string, day: string): string | null {
  const year = Number(day.slice(0, 4));
  let past: string | null = null;
  const clean = text.normalize("NFC");
  const dates = [
    ...[...clean.matchAll(DATE)]
      .filter((m) => !m[2])
      .map((m) => ({ d: Number(m[3]), month: MONTHS[m[4]!.toLowerCase()]!, name: m[4]!.toLowerCase(), y: m[5] })),
    ...[...clean.matchAll(NUMERIC)]
      .filter((m) => !m[2] && Number(m[5]) >= 1 && Number(m[5]) <= 12 && (m[6] || (m[3] && m[5]!.length === 2)))
      .map((m) => ({
        d: Number(m[4]),
        month: Number(m[5]),
        name: MONTH_NAMES[Number(m[5]) - 1],
        y: m[6] && (m[6].length === 2 ? `20${m[6]}` : m[6]),
      })),
    ...[...clean.matchAll(ZH_DATE)]
      .filter((m) => !m[4])
      .map((m) => ({
        d: Number(m[3] ?? m[2]),
        month: Number(m[1]),
        name: MONTH_NAMES[Number(m[1]) - 1],
        y: undefined,
      })),
  ];
  for (const { d, month, name, y: written } of dates) {
    // Sans année : l'occurrence la plus proche du jour de parution (« 2 janvier » écrit fin décembre est à venir).
    const all = (written ? [Number(written)] : [year - 1, year, year + 1]).flatMap((y) => iso(y, month, d) ?? []);
    const gap = (x: string) => Math.abs(Date.parse(x) - Date.parse(day));
    const at = all.sort((a, b) => gap(a) - gap(b))[0];
    if (!at) continue;
    if (at >= day) return null;
    if (at >= addDaysIso(day, -RECENT_DAYS)) past ??= `${d}${d === 1 ? "er" : ""} ${name}`;
  }
  return past;
}

/** Fêtes que le calendrier d'ALTAIR n'annonce pas de lui-même, ou qui durent : jour après lequel l'annonce n'a plus de sens. */
const FEASTS = [
  { label: "Noël", last: "12-25", words: /(^|[^\p{L}])noël(?!\p{L})/iu },
  { label: "les fêtes de fin d'année", last: "12-31", words: /(fêtes|repas) de fin d['’]année/iu },
];
/** « Merci pour ce beau Noël », écrit d'avance pour paraître après : un souvenir, pas une annonce. */
const THANKS = /merci(?! de )[^.!?,;\n]*? pour (?:ce|cet|cette|ces) [^.!?,;\n]*/giu;
/** « Merci à notre chef pour ce menu de Noël, à réserver » : l'invitation reste une annonce. */
const INVITES = /réserv|command|dès maintenant|venez/iu;
/**
 * Fête annoncée dans un texte prévu avant elle, mais validé ou relancé après (C04-394). « Merci pour cette Saint-Valentin »,
 * prévu le lendemain, n'est pas visé. La galette des rois se mange tout le mois de janvier : seule l'Épiphanie est datée.
 */
function fetePassee(text: string, day: string, today: string): string | null {
  const said = text.normalize("NFC").replace(THANKS, (x) => (INVITES.test(x) ? x : " "));
  const own = FEASTS.find(({ last, words }) => {
    const at = `${day.slice(0, 4)}-${last}`;
    return day <= at && at < today && words.test(said);
  });
  if (own) return own.label;
  const m = seasonalMoments(day).find(
    (x) =>
      x.day < today &&
      !isPeriod(x.code) &&
      mentionsMoment(x.code.startsWith("epiphanie-") ? said.replace(/galettes? des rois/giu, " ") : said, x.code),
  );
  return m?.label ?? null;
}

/** La phrase affichée. Un créneau déjà dépassé ne peut plus paraître qu'aujourd'hui. */
export function alerteDatePassee(text: string, day: string, today: string): string | null {
  const past = datePassee(text, day < today ? today : day);
  if (past) return `Le texte parle du ${past}, déjà passé le jour de la parution.`;
  const over = fetePassee(text, day, today);
  return over && `Le texte annonce ${over} : la date est passée.`;
}
