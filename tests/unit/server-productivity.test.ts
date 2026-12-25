import { describe, expect, it } from "vitest";
import {
  computeServerProductivity,
  matchEmployees,
  resolveServerLinks,
  type DetailLineInput,
  type LinkEmployee,
  type WorkedDay,
} from "@/lib/finance";

// Données fictives uniquement.
const nov = { from: "2026-11-01", to: "2026-11-30" };
let n = 0;
const line = (over: Partial<DetailLineInput>): DetailLineInput => ({
  id: `l${++n}`,
  establishmentId: "E1",
  businessDate: "2026-11-02",
  ticketRef: "T1",
  amountHt: "10.00",
  vatRate: "0.1000",
  vatAmount: "1.00",
  amountTtc: "11.00",
  covers: null,
  paymentMethod: null,
  status: "real_unvalidated",
  batchId: "b1",
  formatVersion: 2,
  ...over,
});
const staff: LinkEmployee[] = [
  { id: "julie", establishmentId: "E1", firstName: "Julie", lastName: "Martin" },
  { id: "marc", establishmentId: "E1", firstName: "Marc", lastName: "Durand" },
  { id: "marc2", establishmentId: "E1", firstName: "Marc", lastName: "Petit" },
  { id: "lea", establishmentId: "E1", firstName: "Léa", lastName: "Roux" },
  { id: "julie-e2", establishmentId: "E2", firstName: "Julie", lastName: "Bernard" },
  { id: "old", establishmentId: "E1", firstName: "Paul", lastName: "Vieux", archived: true },
];

describe("Association serveur de caisse ↔ salarié (FIN-SALES-010)", () => {
  it("nom complet, « Prénom N. », prénom unique, sans accents ni casse", () => {
    expect(matchEmployees("MARTIN Julie", staff)).toEqual(["julie"]);
    expect(matchEmployees("Marc D.", staff)).toEqual(["marc"]);
    expect(matchEmployees("lea", staff)).toEqual(["lea"]);
    expect(matchEmployees("Marc", staff)).toEqual(["marc", "marc2"]);
    expect(matchEmployees("Caisse 2", staff)).toEqual([]);
    expect(matchEmployees("  ", staff)).toEqual([]);
  });
  it("une association enregistrée prime ; sinon automatique si un seul candidat, ambiguë sinon ; par établissement", () => {
    const servers = [
      { establishmentId: "E1", label: "Julie" },
      { establishmentId: "E2", label: "Julie" },
      { establishmentId: "E1", label: "Marc" },
      { establishmentId: "E1", label: "Léa" },
      { establishmentId: "E1", label: "Caisse 2" },
    ];
    const r = resolveServerLinks(servers, [{ establishmentId: "E1", serverKey: "lea", employeeId: null }], staff);
    expect(r.map((x) => [x.establishmentId, x.serverKey, x.employeeId, x.source])).toEqual([
      ["E1", "julie", "julie", "auto"],
      ["E2", "julie", "julie-e2", "auto"],
      ["E1", "marc", null, "ambiguous"],
      ["E1", "lea", null, "manual"],
      ["E1", "caisse 2", null, "none"],
    ]);
    expect(r[2]!.candidates).toEqual(["marc", "marc2"]);
  });
});

describe("CA par heure travaillée (FIN-SALES-010)", () => {
  const lines = [
    line({ ticketRef: "T1", serverName: "Julie", amountHt: "100.00", amountTtc: "110.00" }),
    line({ ticketRef: "T1", serverName: "Julie", amountHt: "20.00", amountTtc: "24.00" }),
    line({ ticketRef: "T2", serverName: "julie ", businessDate: "2026-11-03", amountHt: "60.00", amountTtc: "66.00" }),
    line({ ticketRef: "T3", serverName: "Marc", amountHt: "300.00", amountTtc: "330.00" }),
    line({ ticketRef: "T4", serverName: "Caisse 2", amountHt: "50.00", amountTtc: "55.00" }),
    line({ ticketRef: "T5", serverName: null, amountHt: "999.00", amountTtc: "999.00" }),
    line({ ticketRef: "T6", serverName: "Julie", businessDate: "2026-12-01", amountHt: "999.00", amountTtc: "999.00" }),
  ];
  const links = resolveServerLinks(
    [
      { establishmentId: "E1", label: "Julie" },
      { establishmentId: "E1", label: "Marc" },
      { establishmentId: "E1", label: "Caisse 2" },
    ],
    [{ establishmentId: "E1", serverKey: "marc", employeeId: "marc" }],
    staff,
  );
  const days: WorkedDay[] = [
    { establishmentId: "E1", employeeId: "julie", date: "2026-11-02", minutes: 240, method: "validated" },
    { establishmentId: "E1", employeeId: "julie", date: "2026-11-03", minutes: 120, method: "planning" },
    { establishmentId: "E2", employeeId: "julie", date: "2026-11-04", minutes: 600, method: "validated" },
    { establishmentId: "E1", employeeId: "julie", date: "2026-12-01", minutes: 600, method: "validated" },
  ];
  const rows = computeServerProductivity({
    period: nov,
    lines,
    links,
    days,
    lastSyncAt: null,
    isDemo: false,
    now: "2026-11-30T00:00:00Z",
  });
  const by = (k: string) => rows.find((r) => r.serverKey === k)!;

  it("CA HT × 60 ÷ minutes, même établissement et période, sans flottant", () => {
    const j = by("julie");
    expect(j.ht.value).toBe("180.00");
    expect(j.tickets.value).toBe("2");
    expect(j.averageTicketTtc.value).toBe("100.00");
    expect(j.minutes.value).toBe("360");
    expect(j.htPerHour.value).toBe("30.00");
    expect(j.htPerHour.status).toBe("estimated");
    expect(j.ticketsPerHour.value).toBe("0.33");
    expect(j.hoursMethod).toEqual({ validated: 240, clock: 0, planning: 120 });
    expect(j.htPerHour.reliability).toBe("medium");
    expect(j.htPerHour.warnings.join(" ")).toContain("33 % des heures viennent du planning");
  });
  it("un salarié sous deux noms de caisse : rythme sur toutes ses ventes, ses heures ne comptent pas deux fois", () => {
    const two = computeServerProductivity({
      period: nov,
      lines: [
        line({ serverName: "Léa", ticketRef: "A", amountHt: "300.00" }),
        line({ serverName: "Léa R.", ticketRef: "B", amountHt: "100.00" }),
      ],
      links: resolveServerLinks(
        [
          { establishmentId: "E1", label: "Léa" },
          { establishmentId: "E1", label: "Léa R." },
        ],
        [],
        staff,
      ),
      days: [{ establishmentId: "E1", employeeId: "lea", date: "2026-11-02", minutes: 600, method: "validated" }],
      lastSyncAt: null,
      isDemo: false,
    });
    expect(two.map((r) => [r.ht.value, r.htPerHour.value, r.ticketsPerHour.value])).toEqual([
      ["300.00", "40.00", "0.20"],
      ["100.00", "40.00", "0.20"],
    ]);
    expect(two[0]!.htPerHour.warnings.join(" ")).toContain("plusieurs noms de caisse (Léa, Léa R.)");
  });
  it("salarié relié sans heures ou nom non relié : Donnée manquante, jamais 0", () => {
    const m = by("marc");
    expect(m.source).toBe("manual");
    expect(m.minutes.value).toBeNull();
    expect(m.htPerHour.value).toBeNull();
    expect(m.htPerHour.status).toBe("missing");
    expect(m.htPerHour.warnings.join(" ")).toContain("Aucune heure");
    const c = by("caisse 2");
    expect(c.employeeId).toBeNull();
    expect(c.htPerHour.value).toBeNull();
    expect(c.minutes.warnings.join(" ")).toContain("non relié");
  });
  it("classement par CA/heure puis CA ; rang 0 sans heures ; lignes sans serveur ignorées", () => {
    expect(rows.map((r) => [r.serverKey, r.rank])).toEqual([
      ["julie", 1],
      ["marc", 0],
      ["caisse 2", 0],
    ]);
    expect(rows.some((r) => r.ht.value === "999.00")).toBe(false);
  });
});
