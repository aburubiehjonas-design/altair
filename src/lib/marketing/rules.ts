/** Règles des campagnes e-mail : segments, personnalisation, limites d'envoi (Gmail). */
import { segmentTag } from "@/lib/customers/tags";

export const SEGMENTS = [
  { code: "accord", label: "Tous les clients d'accord", hint: "Toutes les fiches avec un accord e-mail." },
  { code: "vip", label: "Clients VIP", hint: "Fiches marquées VIP." },
  { code: "habitues", label: "Habitués", hint: "Venus 3 fois ou plus." },
  { code: "inactifs", label: "Clients à faire revenir", hint: "Déjà venus, mais pas depuis plus de 90 jours." },
  { code: "nouveaux", label: "Nouveaux clients", hint: "Première visite il y a moins de 60 jours." },
  { code: "anniversaire", label: "Anniversaires à venir", hint: "Anniversaire dans les 30 prochains jours." },
  { code: "recompense", label: "Récompense de fidélité à offrir", hint: "Au moins une récompense disponible (programme de fidélité actif)." },
  { code: "presque", label: "À une visite d'une récompense", hint: "Plus qu'une visite avant la prochaine récompense (programme actif)." },
] as const;
export type Segment = (typeof SEGMENTS)[number]["code"];
export const segmentLabel = (c: string) => {
  const tag = segmentTag(c);
  return tag !== null ? `Clients avec l'étiquette « ${tag} »` : SEGMENTS.find((s) => s.code === c)?.label ?? c;
};
/** Segment connu : un des segments fixes, ou une étiquette de fiche (`tag:…`). */
export const isSegment = (c: string) => SEGMENTS.some((s) => s.code === c) || /^tag:\S.{0,29}$/u.test(c);

/** Gmail limite un compte ordinaire à environ 500 destinataires par jour : marge gardée pour les autres e-mails d'ALTAIR. */
export const MAX_PER_CAMPAIGN = 400;
export const MAX_MARKETING_PER_DAY = 450;
export const INACTIVE_DAYS = 90;
export const NEW_DAYS = 60;
export const BIRTHDAY_DAYS = 30;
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

export interface AudienceStats {
  tags?: readonly string[]; vip: boolean; birthday: string | null; visits: number; firstVisit: string | null; lastVisit: string | null;
  /** Programme de fidélité actif de l'établissement : récompenses disponibles et visites manquantes (absent = pas de programme). */
  loyalty?: { available: number; toNext: number } | null;
}

export function inSegment(segment: string, c: AudienceStats, today: string): boolean {
  const tag = segmentTag(segment);
  if (tag !== null) return !!c.tags?.includes(tag);
  switch (segment) {
    case "accord": return true;
    case "vip": return c.vip;
    case "habitues": return c.visits >= 3;
    case "inactifs": return !!c.lastVisit && daysBetween(c.lastVisit, today) > INACTIVE_DAYS;
    case "nouveaux": return !!c.firstVisit && daysBetween(c.firstVisit, today) < NEW_DAYS;
    case "anniversaire": return !!c.birthday && daysToBirthday(c.birthday, today) <= BIRTHDAY_DAYS;
    case "recompense": return (c.loyalty?.available ?? 0) >= 1;
    case "presque": return !!c.loyalty && c.loyalty.available === 0 && c.loyalty.toNext === 1;
    default: return false;
  }
}

/** Remplace {prénom} ; sans prénom connu, le mot disparaît proprement (« Bonjour {prénom}, » → « Bonjour, »). */
export function personalize(text: string, firstName: string | null): string {
  const f = firstName?.trim();
  return f ? text.replace(/\{pr[ée]nom\}/gi, f) : text.replace(/[ \t]?\{pr[ée]nom\}/gi, "");
}

export function campaignText(body: string, firstName: string | null, footer: { establishment: string; unsubscribe: string }): string {
  return `${personalize(body, firstName).trim()}\n\n—\n${footer.establishment}\nVous recevez cet e-mail parce que vous avez accepté de recevoir nos nouvelles. Pour ne plus en recevoir : ${footer.unsubscribe}`;
}
