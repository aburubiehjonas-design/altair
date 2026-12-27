import { addDaysIso } from "@/lib/social/rules";

/**
 * Texte qui annonce une date déjà passée le jour où il paraît (appli MARKETING, tour 93) : publication déplacée, validée en
 * retard ou reprise d'une ancienne, avec « samedi 20 décembre » resté dans la légende. Lit aussi « 12月20日 » (tour 97 : une
 * publication Xiaohongshu en retard, dans une langue que le restaurant ne relit pas forcément). Module pur.
 */
const MONTHS: Record<string, number> = {
  janvier: 1,
  janv: 1,
  février: 2,
  fevrier: 2,
  févr: 2,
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

/** La phrase affichée. Un créneau déjà dépassé ne peut plus paraître qu'aujourd'hui. */
export function alerteDatePassee(text: string, day: string, today: string): string | null {
  const past = datePassee(text, day < today ? today : day);
  return past && `Le texte parle du ${past}, déjà passé le jour de la parution.`;
}
