/** Borne après plusieurs jours de coupure (audit 360°, chantier 10, tour 210) : mêmes cartes, sans relire toute la file par salarié. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addRefused, kioskCards, sameQueued, withQueued, withoutSettled, type Queued } from "@/lib/team/borne";
import { serviceDay, type ClockKind } from "@/lib/team/clock";
import type { KioskCard } from "@/lib/services/team/emargement";

let graine = 210;
const hasard = (n: number) => (graine = (graine * 48271) % 2147483647) % n;
const KINDS: ClockKind[] = ["in", "break_start", "break_end", "out"];
const carte = (i: number): KioskCard =>
  ({
    employeeId: `s${i}`,
    name: `Salarié ${i}`,
    initials: "S",
    team: "Salle",
    planned: i % 3 ? [{ start: "11:00", end: "15:00", breakMinutes: 0 }] : [],
    clocked: { in: i % 4 ? null : "09:00", out: null, breakMinutes: null },
    status: i % 4 ? "a_venir" : "en_cours",
    missed: null,
    next: i % 4 ? ["in"] : ["break_start", "out"],
    eve: i % 8 === 0,
    breakSince: null,
    forgottenIn: null,
  }) as KioskCard;
const file = (n: number, salaries: number): Queued[] =>
  Array.from({ length: n }, () => ({
    establishmentId: "e",
    employeeId: `s${hasard(salaries)}`,
    kind: KINDS[hasard(4)]!,
    at: new Date(Date.UTC(2026, 11, 20, 0, hasard(7 * 1440))).toISOString(),
  }));

describe("borne : longue coupure", () => {
  it("donne à chaque carte ce que donne sa seule file, quel que soit l'ordre des pointages", () => {
    const cards = Array.from({ length: 30 }, (_, i) => carte(i));
    for (let k = 0; k < 40; k++) {
      const queue = file(hasard(120), 34);
      const now = new Date(Date.UTC(2026, 11, 20 + hasard(8), hasard(24)));
      const boardDay = serviceDay(new Date(Date.UTC(2026, 11, 20 + hasard(8), 12)));
      const ensemble = kioskCards(cards, boardDay, queue, now);
      // Les cartes d'un salarié ne dépendent que de ses pointages, à un passage de jour près : un témoin par jour présent.
      const temoins = [
        ...new Map(queue.map((q) => [serviceDay(new Date(q.at)), { ...q, employeeId: "temoin" }])).values(),
      ];
      cards.forEach((c, i) => {
        const seul = [...queue.filter((q) => q.employeeId === c.employeeId), ...temoins];
        expect(ensemble.cards[i]).toEqual(kioskCards([c], boardDay, seul, now).cards[0]);
      });
      // Le jour de service suffit : c'est ce que la borne lui donne, une fois par jour et non chaque seconde.
      expect(kioskCards(cards, boardDay, queue, serviceDay(now))).toEqual(ensemble);
    }
  });

  it("laisse telle quelle la carte de qui n'a rien en attente", () => {
    const cards = [carte(1), carte(2)];
    const [a, b] = withQueued(cards, [
      { establishmentId: "e", employeeId: "s1", kind: "in", at: "2026-12-23T10:00:00Z" },
    ]);
    expect(a!.status).toBe("en_cours");
    expect(b).toBe(cards[1]);
  });

  it("retire de la file ce qui est traité, et rien d'autre", () => {
    const queue = file(500, 20);
    const settled = queue.filter((_, i) => i % 3 === 0);
    expect(withoutSettled(queue, settled)).toEqual(queue.filter((x) => !settled.some((s) => sameQueued(s, x))));
    expect(withoutSettled(queue, [])).toEqual(queue);
  });

  it("n'ajoute pas deux fois un refus déjà noté", () => {
    const refus = file(300, 20).map((q) => ({ ...q, name: "X", reason: "période fermée" }));
    const une = addRefused([], refus);
    expect(addRefused(une, refus)).toEqual(une);
  });

  it("ne recalcule pas les cartes à chaque seconde de l'horloge", () => {
    const src = readFileSync("src/app/(app)/pointeuse/borne/shift-kiosk.tsx", "utf8");
    expect(src).toContain("[board, queue, today]");
    expect(src).not.toMatch(/\[[^\]]*\bnow\b[^\]]*\]\);/);
  });
});
