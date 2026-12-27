import { addDays } from "@/lib/reservations/rules";

type Exception = {
  id: string;
  day: string;
  closed: boolean;
  capacity: number | null;
  note: string | null;
  service: string | null;
};
export type ClosedRange<T extends Exception> = { from: string; to: string; rows: T[] };

/** Congés saisis en une fois : les jours qui se suivent, pour le même service et la même raison, ne font qu'une ligne. */
export function closedRanges<T extends Exception>(exceptions: readonly T[]): ClosedRange<T>[] {
  const open = new Map<string, ClosedRange<T>>(),
    out: ClosedRange<T>[] = [];
  for (const x of [...exceptions].sort((a, b) => a.day.localeCompare(b.day))) {
    const key = JSON.stringify([x.service, x.closed, x.capacity, x.note]);
    const last = open.get(key);
    // Un jour ajouté deux fois pour la même raison reste sur la même ligne.
    if (last && (x.day === last.to || x.day === addDays(last.to, 1))) {
      last.to = x.day;
      last.rows.push(x);
      continue;
    }
    const range = { from: x.day, to: x.day, rows: [x] };
    open.set(key, range);
    out.push(range);
  }
  return out;
}

/** Jours qui se suivent, regroupés en périodes d'au plus `max` jours. */
export function dayRanges(days: readonly string[], max: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  let length = 0;
  for (const d of [...new Set(days)].sort()) {
    const last = out[out.length - 1];
    if (last && length < max && d === addDays(last.to, 1)) {
      last.to = d;
      length++;
    } else {
      out.push({ from: d, to: d });
      length = 1;
    }
  }
  return out;
}
