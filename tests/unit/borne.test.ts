import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BATCH_CHARS,
  BATCH_ITEMS,
  agoText,
  clockOffset,
  forToday,
  nextBatch,
  reloadHour,
  withQueued,
  type Queued,
} from "@/lib/team/borne";
import type { KioskCard } from "@/lib/services/team/emargement";

const card = (o: Partial<KioskCard> = {}): KioskCard => ({
  employeeId: "a",
  name: "Léa TEST",
  initials: "LT",
  team: "Salle",
  planned: [{ start: "11:00", end: "15:00", breakMinutes: 0 }],
  clocked: { in: null, out: null, breakMinutes: null },
  status: "en_retard",
  missed: null,
  next: ["in"],
  eve: false,
  breakSince: null,
  forgottenIn: null,
  mealTaken: null,
  ...o,
});
const q = (kind: Queued["kind"], at: string, employeeId = "a", signature = "x"): Queued => ({
  establishmentId: "e",
  employeeId,
  kind,
  at,
  signature,
});

describe("Borne de pointage : règles de l'écran", () => {
  it("les pointages gardés s'ajoutent au tableau reçu, dans l'ordre, sans toucher les autres", () => {
    const cards = [card(), card({ employeeId: "b", next: ["break_start", "out"], status: "en_cours" })];
    const [a, b] = withQueued(cards, [q("out", "2026-12-23T14:05:00Z"), q("in", "2026-12-23T10:02:00Z")]);
    expect(a).toMatchObject({ status: "termine", next: ["in"], clocked: { in: "11:02", out: "15:05" } });
    expect(b).toBe(cards[1]);
    expect(withQueued(cards, [q("break_start", "2026-12-23T12:00:00Z")])[0]!.next).toEqual(["break_end", "out"]);
    expect(withQueued(cards, [])).toBe(cards);
    // Pause commencée sans réseau : son heure est connue, puis oubliée dès la reprise.
    const pause = withQueued(cards, [q("break_start", "2026-12-23T12:00:00Z", "b")]);
    expect(pause[1]!.breakSince).toBe("2026-12-23T12:00:00Z");
    expect(withQueued(pause, [q("break_end", "2026-12-23T12:30:00Z", "b")])[1]!.breakSince).toBeNull();
  });

  it("un tableau d'un autre jour perd ses horaires, pas un service de nuit encore ouvert", () => {
    const night = card({ employeeId: "n", status: "en_cours", next: ["break_start", "out"] });
    const cards = [card({ status: "termine", clocked: { in: "11:00", out: "15:00", breakMinutes: 0 } }), night];
    const now = new Date("2026-12-24T09:00:00Z");
    const r = forToday(cards, "2026-12-23", now);
    expect(r.stale).toBe(true);
    expect(r.cards[0]).toMatchObject({ planned: [], status: "sans_shift", next: ["in"], clocked: { in: null } });
    expect(r.cards[1]).toMatchObject({
      planned: [],
      status: "en_cours",
      next: ["break_start", "out", "in"],
      eve: true,
    });
    // Il commence un nouveau service sans réseau : l'heure d'hier ne passe pas pour celle d'aujourd'hui.
    const old = { ...r.cards[1]!, clocked: { in: "18:30", out: null, breakMinutes: null } };
    expect(withQueued([old], [q("in", "2026-12-24T09:00:00Z", "n")])[0]).toMatchObject({
      eve: false,
      next: ["break_start", "out"],
      clocked: { in: "10:00", out: null },
    });
    // 2 h du matin : encore la journée de service de la veille.
    expect(forToday(cards, "2026-12-23", new Date("2026-12-24T01:00:00Z"))).toEqual({ cards, stale: false });
  });

  it("la file part par paquets bornés, sans jamais bloquer sur une grosse signature", () => {
    const many = Array.from({ length: 100 }, (_, i) => q("in", `2026-12-23T10:00:${String(i % 60).padStart(2, "0")}Z`));
    expect(nextBatch(many)).toHaveLength(BATCH_ITEMS);
    const big = "s".repeat(80_000);
    const heavy = nextBatch(many.map((x) => ({ ...x, signature: big })));
    expect(JSON.stringify(heavy).length).toBeLessThan(BATCH_CHARS + 100_000);
    expect(nextBatch([q("in", "2026-12-23T10:00:00Z", "a", "s".repeat(BATCH_CHARS * 2))])).toHaveLength(1);
    expect(nextBatch([])).toEqual([]);
  });

  it("horloge de la tablette : écart mesuré, petit écart ignoré, réponse lente écartée", () => {
    const server = "2026-12-23T10:10:00.000Z";
    const t = Date.parse("2026-12-23T10:00:00.000Z");
    expect(clockOffset(server, t - 100, t + 100)).toBe(600_000);
    expect(clockOffset(server, Date.parse(server) - 900, Date.parse(server) + 100)).toBe(0);
    expect(clockOffset(server, t, t + 8000)).toBeNull();
    expect(clockOffset("?", t, t)).toBeNull();
  });

  it("temps écoulé lisible et rechargement seulement la nuit", () => {
    expect([10_000, 60_000, 12 * 60_000, 3 * 3600_000, 72 * 3600_000].map(agoText)).toEqual([
      "à l'instant",
      "il y a 1 minute",
      "il y a 12 minutes",
      "il y a 3 heures",
      "il y a 3 jours",
    ]);
    expect(reloadHour(new Date("2026-12-23T03:30:00Z"))).toBe(true);
    expect(reloadHour(new Date("2026-12-23T19:30:00Z"))).toBe(false);
  });

  it("la tablette appairée garde l'écran allumé, et la borne n'appelle plus d'action serveur (file d'attente unique)", () => {
    expect(readFileSync("src/app/tablette/page.tsx", "utf8")).toContain("<KeepAwake />");
    for (const f of ["shift-kiosk.tsx", "borne-synchro.ts", "borne-pointage.ts", "borne-fenetre.tsx", "qr.tsx"])
      expect(readFileSync(`src/app/(app)/pointeuse/borne/${f}`, "utf8")).not.toMatch(/from "\.\.\/actions"/);
  });

  it("les bornes ouvertes avant la v0.894 gardent leurs actions sur les deux pages de la borne", () => {
    for (const f of ["src/app/tablette/page.tsx", "src/app/(app)/pointeuse/borne/page.tsx"])
      expect(readFileSync(f, "utf8")).toContain("compat={ANCIENNES_ACTIONS}");
  });
});
