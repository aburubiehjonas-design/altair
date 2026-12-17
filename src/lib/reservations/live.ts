/**
 * Service en direct (lot 6, étape 3) : état de chaque table à un instant donné. Fonctions pures.
 * - occupee : une réservation « Arrivée » est installée ;
 * - retard : réservation attendue dont l'heure est passée de plus de 15 min, client pas encore arrivé ;
 * - attendue : réservation qui commence dans moins de 45 min (ou vient de commencer) ;
 * - reservee : une réservation plus tard dans la journée ;
 * - libre : rien jusqu'à la fin de la journée.
 */
export type TableState = "libre" | "reservee" | "attendue" | "retard" | "occupee";
export const TABLE_STATES: {
  code: TableState;
  label: string;
  tone: "neutral" | "accent" | "success" | "warning" | "danger";
}[] = [
  { code: "libre", label: "Libre", tone: "neutral" },
  { code: "reservee", label: "Réservée plus tard", tone: "accent" },
  { code: "attendue", label: "Attendue", tone: "warning" },
  { code: "retard", label: "En retard", tone: "danger" },
  { code: "occupee", label: "Occupée", tone: "success" },
];
export const tableStateLabel = (s: TableState) => TABLE_STATES.find((x) => x.code === s)!.label;

/** Réservation posée sur une table (seulement les statuts actifs). */
export type LiveBooking = { id: string; status: string; startsAt: Date; endsAt: Date; arrivedAt: Date | null };

export const SOON_MINUTES = 45;
export const LATE_MINUTES = 15;
/** Le conflit est signalé à partir de 10 min avant la fin prévue du client installé. */
export const OVERSTAY_MARGIN_MINUTES = 10;

/** État d'une table et réservation concernée (celle installée, sinon la prochaine). */
export function tableState<T extends LiveBooking>(
  bookings: T[],
  now: Date,
): { state: TableState; current: T | null; next: T | null; freeUntil: Date | null; clash: T | null } {
  const active = bookings
    .filter((b) => ["en_attente", "confirmee", "arrivee"].includes(b.status))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const seated = active.find((b) => b.status === "arrivee") ?? null;
  const waiting = active.filter((b) => b.status !== "arrivee" && b.endsAt.getTime() > now.getTime());
  const next = waiting[0] ?? null;
  const freeUntil = next && next.startsAt.getTime() > now.getTime() ? next.startsAt : null;
  const delta = next ? (next.startsAt.getTime() - now.getTime()) / 60_000 : null;
  // Client installé dont l'heure de fin prévue arrive (ou est passée) alors que la réservation suivante sur la table arrive bientôt.
  if (seated) {
    const overstay = now.getTime() >= seated.endsAt.getTime() - OVERSTAY_MARGIN_MINUTES * 60_000;
    return {
      state: "occupee",
      current: seated,
      next,
      freeUntil: null,
      clash: next && delta !== null && delta <= SOON_MINUTES && overstay ? next : null,
    };
  }
  if (!next || delta === null) return { state: "libre", current: null, next: null, freeUntil: null, clash: null };
  if (delta < -LATE_MINUTES) return { state: "retard", current: next, next, freeUntil: null, clash: null };
  if (delta <= SOON_MINUTES) return { state: "attendue", current: next, next, freeUntil, clash: null };
  return { state: "reservee", current: null, next, freeUntil, clash: null };
}

/**
 * Tables où mettre une réservation bloquée par un client qui reste : libres jusqu'à la fin de la réservation
 * (rien de prévu avant `until`), assez de places, plus petites d'abord ; trois au plus.
 */
export function relocationTables<
  T extends { id: string; seats: number; state: TableState; next: { startsAt: Date } | null },
>(tables: T[], covers: number, until: Date): T[] {
  return tables
    .filter(
      (t) =>
        (t.state === "libre" || (t.state === "reservee" && !!t.next && t.next.startsAt.getTime() >= until.getTime())) &&
        t.seats >= covers,
    )
    .sort((a, b) => a.seats - b.seats)
    .slice(0, 3);
}

/**
 * Fin d'un client sans réservation installé maintenant : la durée voulue, raccourcie si la table est réservée plus tôt.
 * Renvoie null s'il reste moins de `minMinutes` avant la prochaine réservation.
 */
export function walkInEnd(now: Date, durationMinutes: number, nextStart: Date | null, minMinutes = 20): Date | null {
  const wanted = new Date(now.getTime() + durationMinutes * 60_000);
  if (!nextStart || nextStart.getTime() >= wanted.getTime()) return wanted;
  return (nextStart.getTime() - now.getTime()) / 60_000 >= minMinutes ? nextStart : null;
}

/** Minutes écoulées depuis l'arrivée (affichage « installée depuis 1 h 05 »). */
export function sinceLabel(from: Date, now: Date): string {
  const m = Math.max(0, Math.floor((now.getTime() - from.getTime()) / 60_000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}
