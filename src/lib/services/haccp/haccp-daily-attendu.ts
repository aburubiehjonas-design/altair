/** Suivi HACCP jour par jour : ce qui est attendu chaque jour, d'après les réglages de ce jour-là. Aucune lecture en base. */
import { enService, relevesAttendus, rythmeQuotidien } from "@/lib/services/haccp/reglages-passes";
import type { DailyCell } from "@/lib/services/haccp/haccp-daily";
import type { LecturesSuivi } from "@/lib/services/haccp/haccp-daily-lectures";

/** `perDay` : ce qui est attendu ce jour-là, zéro si l'équipement ou le poste n'était pas suivi. */
type Item = { id: string; created: string; daily: boolean; perDay: (d: string) => number };

export function attenduParJour(lu: LecturesSuivi, today: string) {
  const { equip, tasks, templates, eqAt, taskAt, zoneAt, listAt } = lu;
  /** Rythme d'un poste un jour donné : « service », « jour », ou rien de quotidien. */
  const rythme = (t: (typeof tasks)[number], d: string) => {
    const task = { archivedAt: t.archivedAt, frequency: t.freq },
      zone = { archivedAt: t.zoneArchivedAt };
    return d === today
      ? rythmeQuotidien([task], [zone], d)
      : rythmeQuotidien(taskAt(t.id, d, task), zoneAt(t.zoneId, d, zone), d);
  };
  const equipItems: Item[] = equip.map((e) => {
    const actuel = { archivedAt: e.archivedAt, readingsPerDay: e.perDay, tempTracked: e.tracked };
    return {
      id: e.id,
      created: e.created,
      daily: e.tracked,
      perDay: (d) => relevesAttendus(d === today ? [actuel] : eqAt(e.id, d, actuel), d),
    };
  });
  const taskItems: Item[] = tasks.map((t) => ({
    id: t.id,
    created: t.created,
    daily: t.freq === "jour" || t.freq === "service",
    perDay: (d) => (rythme(t, d) ? 1 : 0),
  }));
  const listItems: Item[] = templates.map((t) => {
    const actuel = { archivedAt: t.archivedAt };
    return {
      id: t.id,
      created: t.created,
      daily: true,
      perDay: (d) => ((d === today ? [actuel] : listAt(t.id, d, actuel)).every((r) => enService(r, d)) ? 1 : 0),
    };
  });
  const activeOn = (x: Item, d: string) => (d === today ? x.created <= d : x.created < d) && x.perDay(d) > 0;
  /** Fait sur attendu un jour donné. Sans rien d'attendu (jour de création), ce qui a été fait reste affiché. */
  const cell = (items: Item[], done: Map<string, number>, d: string): DailyCell => {
    const n = (x: Item) => Math.min(done.get(`${x.id}|${d}`) ?? 0, x.perDay(d) || 1);
    const active = items.filter((x) => activeOn(x, d));
    const sum = (list: Item[], f: (x: Item) => number) => list.reduce((s, x) => s + f(x), 0);
    return {
      done: sum(active.length ? active : items.filter((x) => x.daily), n),
      expected: sum(active, (x) => x.perDay(d)),
    };
  };
  return { rythme, equipItems, taskItems, listItems, cell };
}
