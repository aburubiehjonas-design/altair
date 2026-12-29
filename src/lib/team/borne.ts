/**
 * Borne de pointage : règles pures de l'écran de la tablette (file hors ligne, heure, reprise), sans réseau ni base.
 * Lues par src/app/(app)/pointeuse/borne/ ; testées dans tests/unit/borne.test.ts.
 */
import { SERVICE_DAY_CUTOFF_HOUR, allowedNext, parisHHMM, serviceDay, type ClockKind } from "./clock";
import type { KioskStatus } from "./emargement";

/** Pointage gardé sur la tablette, avec la signature dessinée (RH-06, v0.542) pour ne pas la perdre. */
export type Queued = {
  establishmentId: string;
  employeeId: string;
  kind: ClockKind;
  at: string;
  signature?: string;
  mealTaken?: boolean;
};

/** Pointage refusé par ALTAIR : le responsable doit savoir qui, quoi et quand pour le saisir. */
export type Refused = Queued & { name: string; reason: string };

const cle = (q: Queued) => `${q.establishmentId}|${q.employeeId}|${q.kind}|${q.at}`;
export const sameQueued = (a: Queued, b: Queued) => cle(a) === cle(b);
/** La file sans les pointages déjà traités. Des milliers après une longue coupure : comparés par leur clé, pas un à un. */
export function withoutSettled(queue: readonly Queued[], settled: readonly Queued[]): Queued[] {
  const gone = new Set(settled.map(cle));
  return queue.filter((q) => !gone.has(cle(q)));
}
/** Pointages de chaque salarié, dans l'ordre des heures : la file est lue une fois, et non une fois par carte. */
function byEmployee(queue: readonly Queued[]): Map<string, Queued[]> {
  const out = new Map<string, Queued[]>();
  for (const q of queue) {
    const mine = out.get(q.employeeId);
    if (mine) mine.push(q);
    else out.set(q.employeeId, [q]);
  }
  for (const mine of out.values()) mine.sort((a, b) => a.at.localeCompare(b.at));
  return out;
}

/** Une longue coupure peut faire refuser des dizaines de pointages d'un coup : la borne n'en oublie aucun (50 au plus avant le tour 25). */
export const REFUSED_KEPT = 1000;
/** Refus déjà notés et nouveaux, sans doublon, dans l'ordre des heures : le responsable les saisit jour par jour. */
export function addRefused(before: readonly Refused[], added: readonly Refused[]): Refused[] {
  const known = new Set(before.map(cle));
  const fresh = added.filter((a) => !known.has(cle(a)));
  return [...before, ...fresh].sort((a, b) => a.at.localeCompare(b.at)).slice(-REFUSED_KEPT);
}

/** « arrivée gardée », « départ gardé »… : le genre suit le mot. */
export const KEPT_TEXT: Record<ClockKind, string> = {
  in: "arrivée gardée sur la tablette. Elle partira",
  out: "départ gardé sur la tablette. Il partira",
  break_start: "début de pause gardé sur la tablette. Il partira",
  break_end: "fin de pause gardée sur la tablette. Elle partira",
};
export const SAVED_TEXT: Record<ClockKind, string> = {
  in: "arrivée enregistrée",
  out: "départ enregistré",
  break_start: "début de pause enregistré",
  break_end: "fin de pause enregistrée",
};

type Card = {
  employeeId: string;
  planned: unknown[];
  clocked: { in: string | null; out: string | null; breakMinutes: number | null };
  status: KioskStatus;
  missed: string | null;
  next: ClockKind[];
  /** Départ d'hier jamais pointé ; absent d'un tableau gardé par une ancienne version. */
  eve?: boolean;
  breakSince?: string | null;
  forgottenIn?: string | null;
};

/** Cartes telles qu'elles seront une fois les pointages de la tablette envoyés : la suite proposée est toujours la bonne. */
export function withQueued<C extends Card>(cards: C[], queue: readonly Queued[]): C[] {
  if (!queue.length) return cards;
  const files = byEmployee(queue);
  return cards.map((c) => {
    const mine = files.get(c.employeeId);
    if (!mine) return c;
    return mine.reduce<C>((card, q) => {
      const t = parisHHMM(new Date(q.at));
      return {
        ...card,
        next: allowedNext(q.kind),
        eve: false,
        forgottenIn: null,
        breakSince: q.kind === "break_start" ? q.at : null,
        missed: null,
        status: q.kind === "out" ? "termine" : q.kind === "break_start" ? "en_pause" : "en_cours",
        clocked: {
          ...card.clocked,
          in: q.kind === "in" ? (card.eve ? t : (card.clocked.in ?? t)) : card.clocked.in,
          out: q.kind === "out" ? t : null,
        },
      };
    }, c);
  });
}

/** `now` : l'instant, ou directement le jour de service (la borne ne recalcule ses cartes que lorsqu'il change). */
const dayOf = (now: Date | string) => (typeof now === "string" ? now : serviceDay(now));

/**
 * Tableau d'un autre jour (tablette rallumée sans réseau) : les horaires affichés ne sont plus ceux d'aujourd'hui, ils
 * sont retirés. Chacun peut toujours pointer ; un service de nuit resté ouvert garde son départ, avec l'arrivée du jour en plus.
 */
export function forToday<C extends Card>(
  cards: C[],
  boardDay: string,
  now: Date | string,
): { cards: C[]; stale: boolean } {
  if (boardDay === dayOf(now)) return { cards, stale: false };
  return {
    stale: true,
    cards: cards.map((c) => {
      const open = c.status === "en_cours" || c.status === "en_pause";
      return {
        ...c,
        planned: [],
        missed: null,
        forgottenIn: null,
        ...(open
          ? { next: c.next.includes("in") ? c.next : [...c.next, "in" as const], eve: true }
          : {
              status: "sans_shift" as const,
              next: allowedNext(null),
              clocked: { in: null, out: null, breakMinutes: null },
            }),
      };
    }),
  };
}

/**
 * Ce que montre la borne : le tableau reçu et les pointages encore sur la tablette. Coupure qui dure jusqu'au lendemain (tour 24) :
 * ceux d'hier passaient pour ceux d'aujourd'hui. Une journée finie la veille s'affichait « terminée », et un départ oublié ne
 * laissait que « Départ » à qui arrivait le matin.
 */
export function kioskCards<C extends Card>(
  cards: C[],
  boardDay: string,
  queue: readonly Queued[],
  now: Date | string,
): { cards: C[]; stale: boolean } {
  const byDay = new Map<string, Queued[]>();
  for (const q of queue) {
    const d = serviceDay(new Date(q.at));
    const mine = byDay.get(d);
    if (mine) mine.push(q);
    else byDay.set(d, [q]);
  }
  let shown = cards,
    day = boardDay;
  // Dans l'ordre des jours : chaque lendemain repart de zéro, sauf un service resté ouvert.
  for (const d of [...byDay.keys()].sort()) {
    const mine = byDay.get(d)!;
    if (d < boardDay) shown = withEve(shown, mine);
    else {
      shown = withQueued(forToday(shown, day, new Date(mine[0]!.at)).cards, mine);
      day = d;
    }
  }
  return { cards: forToday(shown, day, now).cards, stale: boardDay !== dayOf(now) };
}

/** Pointages plus vieux que le tableau, pas encore partis : seul un service resté ouvert change la carte. */
function withEve<C extends Card>(cards: C[], past: readonly Queued[]): C[] {
  const files = byEmployee(past);
  return cards.map((c) => {
    const mine = files.get(c.employeeId);
    if (!mine || (c.clocked.in && !c.eve)) return c;
    const after = withQueued([c], mine)[0]!;
    if (after.status !== "termine")
      return { ...after, missed: c.missed, next: [...after.next, "in" as const], eve: true };
    if (!c.eve) return c;
    const none = { in: null, out: null, breakMinutes: null };
    return {
      ...c,
      eve: false,
      next: allowedNext(null),
      status: c.planned.length ? "a_venir" : "sans_shift",
      clocked: none,
    };
  });
}

/** Envoi par petits paquets : une longue coupure avec beaucoup de signatures ne dépasse jamais la taille acceptée. */
export const BATCH_ITEMS = 40;
export const BATCH_CHARS = 1_000_000;
export function nextBatch(queue: readonly Queued[]): Queued[] {
  const out: Queued[] = [];
  let size = 0;
  for (const q of queue) {
    const s = (q.signature?.length ?? 0) + 300;
    if (out.length && (out.length >= BATCH_ITEMS || size + s > BATCH_CHARS)) break;
    out.push(q);
    size += s;
  }
  return out;
}

/**
 * Écart entre l'horloge de la tablette et celle d'ALTAIR, d'après une réponse (`sent` et `received` à l'heure de la
 * tablette). Une tablette mal réglée affichait une heure fausse, et ses pointages hors ligne étaient faux ou refusés.
 * Moins de 2 secondes : ignoré. Réponse trop lente pour être précise : null (l'écart connu est gardé).
 */
export function clockOffset(serverNow: string, sent: number, received: number): number | null {
  const server = Date.parse(serverNow);
  if (!Number.isFinite(server) || received < sent || received - sent > 5000) return null;
  const d = Math.round(server - (sent + received) / 2);
  return Math.abs(d) < 2000 ? 0 : d;
}

/** « à l'instant », « il y a 12 minutes », « il y a 3 heures », « il y a 2 jours ». */
export function agoText(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "à l'instant";
  const [n, unit] =
    min < 60 ? [min, "minute"] : min < 48 * 60 ? [Math.floor(min / 60), "heure"] : [Math.floor(min / 1440), "jour"];
  return `il y a ${n} ${unit}${n > 1 ? "s" : ""}`;
}

/** Une borne reste ouverte des semaines : elle reprend la nouvelle version d'ALTAIR la nuit (4 h à 6 h), jamais en service. */
export function reloadHour(now: Date): boolean {
  const h = Number(parisHHMM(now).slice(0, 2));
  return h === SERVICE_DAY_CUTOFF_HOUR - 1 || h === SERVICE_DAY_CUTOFF_HOUR;
}
