/** Borne de pointage : valeurs juste avant et juste après chaque limite, attendues écrites à la main (tour 161). */
import { describe, expect, it } from "vitest";
import {
  KEPT_TEXT,
  SAVED_TEXT,
  agoText,
  clockOffset,
  forToday,
  nextBatch,
  reloadHour,
  sameQueued,
  withQueued,
  type Queued,
} from "@/lib/team/borne";
import type { ClockKind } from "@/lib/team/clock";
import type { KioskStatus } from "@/lib/team/emargement";

const q = (over: Partial<Queued> = {}): Queued => ({
  establishmentId: "e",
  employeeId: "a",
  kind: "in",
  at: "2026-12-23T10:00:00Z",
  ...over,
});
const carte = (over: { status?: KioskStatus; next?: ClockKind[]; in?: string | null; eve?: boolean } = {}) => ({
  employeeId: "a",
  planned: ["11:00"] as unknown[],
  clocked: { in: over.in ?? null, out: null as string | null, breakMinutes: 20 as number | null },
  status: over.status ?? ("en_retard" as KioskStatus),
  missed: "Arrivée non pointée" as string | null,
  next: over.next ?? (["in"] as ClockKind[]),
  eve: over.eve ?? false,
});

describe("pointages gardés sur la tablette", () => {
  it("deux pointages sont les mêmes seulement si l'établissement, la personne, le genre et l'heure le sont", () => {
    expect(sameQueued(q(), q({ signature: "x" }))).toBe(true);
    expect(sameQueued(q(), q({ establishmentId: "f" }))).toBe(false);
    expect(sameQueued(q(), q({ employeeId: "b" }))).toBe(false);
    expect(sameQueued(q(), q({ kind: "out" }))).toBe(false);
    expect(sameQueued(q(), q({ at: "2026-12-23T10:00:01Z" }))).toBe(false);
  });

  it("chaque genre a sa phrase, accordée", () => {
    expect(KEPT_TEXT).toEqual({
      in: "arrivée gardée sur la tablette. Elle partira",
      out: "départ gardé sur la tablette. Il partira",
      break_start: "début de pause gardé sur la tablette. Il partira",
      break_end: "fin de pause gardée sur la tablette. Elle partira",
    });
    expect(SAVED_TEXT).toEqual({
      in: "arrivée enregistrée",
      out: "départ enregistré",
      break_start: "début de pause enregistré",
      break_end: "fin de pause enregistrée",
    });
  });

  it("arrivée, pause, reprise, départ : état, heures et suite à chaque étape", () => {
    const file = [
      q(),
      q({ kind: "break_start", at: "2026-12-23T12:00:00Z" }),
      q({ kind: "break_end", at: "2026-12-23T12:30:00Z" }),
      q({ kind: "out", at: "2026-12-23T15:00:00Z" }),
    ];
    const apres = (n: number) => withQueued([carte()], file.slice(0, n))[0]!;
    expect(apres(1)).toEqual({
      ...carte(),
      status: "en_cours",
      missed: null,
      forgottenIn: null,
      next: ["break_start", "out"],
      breakSince: null,
      clocked: { in: "11:00", out: null, breakMinutes: 20 },
    });
    expect(apres(2)).toMatchObject({
      status: "en_pause",
      next: ["break_end", "out"],
      breakSince: "2026-12-23T12:00:00Z",
      clocked: { in: "11:00" },
    });
    expect(apres(3)).toMatchObject({
      status: "en_cours",
      next: ["break_start", "out"],
      breakSince: null,
      clocked: { out: null },
    });
    expect(apres(4)).toMatchObject({ status: "termine", next: ["in"], clocked: { in: "11:00", out: "16:00" } });
  });

  it("une arrivée déjà connue garde sa première heure, sauf si elle date d'hier", () => {
    expect(withQueued([carte({ in: "09:00" })], [q()])[0]!.clocked.in).toBe("09:00");
    expect(withQueued([carte({ in: "18:30", eve: true })], [q()])[0]).toMatchObject({
      eve: false,
      clocked: { in: "11:00" },
    });
  });

  it("tableau d'hier : une pause encore ouverte garde sa suite, « arrivée » n'y est jamais deux fois", () => {
    const now = new Date("2026-12-24T09:00:00Z");
    const r = forToday(
      [
        carte({ status: "en_pause", next: ["break_end", "out"], in: "18:00" }),
        carte({ status: "en_cours", next: ["out", "in"] }),
        carte({ status: "termine", in: "10:00" }),
      ],
      "2026-12-23",
      now,
    );
    expect(r.cards.map((c) => c.next)).toEqual([["break_end", "out", "in"], ["out", "in"], ["in"]]);
    expect(r.cards.map((c) => c.missed)).toEqual([null, null, null]);
    expect(r.cards.map((c) => c.eve)).toEqual([true, true, false]);
    expect(r.cards[0]!.clocked.in).toBe("18:00");
    expect(r.cards[2]!.clocked).toEqual({ in: null, out: null, breakMinutes: null });
  });
});

describe("envoi, horloge et rechargement", () => {
  it("un paquet s'arrête à 40 pointages ou à un million de caractères, 300 comptés par pointage", () => {
    expect(nextBatch(Array.from({ length: 41 }, () => q()))).toHaveLength(40);
    expect(nextBatch(Array.from({ length: 39 }, () => q()))).toHaveLength(39);
    const deux = (n: number) => nextBatch([q({ signature: "s".repeat(n) }), q({ signature: "s".repeat(499_700) })]);
    expect(deux(499_700)).toHaveLength(2);
    expect(deux(499_701)).toHaveLength(1);
  });

  it("écart d'horloge : milieu de l'aller-retour, ignoré sous 2 secondes, inconnu au-delà de 5 secondes d'attente", () => {
    const t = Date.parse("2026-12-23T10:00:00.000Z");
    const heure = (ms: number) => new Date(t + ms).toISOString();
    expect(clockOffset(heure(1999), t, t)).toBe(0);
    expect(clockOffset(heure(2000), t, t)).toBe(2000);
    expect(clockOffset(heure(-1999), t, t)).toBe(0);
    expect(clockOffset(heure(-2000), t, t)).toBe(-2000);
    expect(clockOffset(heure(10_000), t, t + 5000)).toBe(7500);
    expect(clockOffset(heure(10_000), t, t + 5001)).toBeNull();
    expect(clockOffset(heure(10_000), t, t - 1)).toBeNull();
  });

  it("temps écoulé : chaque changement d'unité et le pluriel", () => {
    const min = 60_000;
    expect(agoText(min - 1)).toBe("à l'instant");
    expect(agoText(2 * min)).toBe("il y a 2 minutes");
    expect(agoText(59 * min)).toBe("il y a 59 minutes");
    expect(agoText(60 * min)).toBe("il y a 1 heure");
    expect(agoText(119 * min)).toBe("il y a 1 heure");
    expect(agoText(120 * min)).toBe("il y a 2 heures");
    expect(agoText(48 * 60 * min - 1)).toBe("il y a 47 heures");
    expect(agoText(48 * 60 * min)).toBe("il y a 2 jours");
    expect(agoText(72 * 60 * min - 1)).toBe("il y a 2 jours");
  });

  it("rechargement de 4 h à 5 h 59 à Paris, l'hiver comme l'été", () => {
    const a = (iso: string) => reloadHour(new Date(iso));
    expect([a("2026-12-23T02:59:59Z"), a("2026-12-23T03:00:00Z")]).toEqual([false, true]);
    expect([a("2026-12-23T04:59:59Z"), a("2026-12-23T05:00:00Z")]).toEqual([true, false]);
    expect([a("2026-07-01T01:59:59Z"), a("2026-07-01T02:00:00Z"), a("2026-07-01T04:00:00Z")]).toEqual([
      false,
      true,
      false,
    ]);
  });
});
