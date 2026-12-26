import { describe, expect, it } from "vitest";
import { computeOperatingResult, computeServerProductivity } from "@/lib/finance";
import type { DetailLineInput } from "@/lib/finance/sales-detail";

/** Audit 360°, chantier 19, tour 97 : ventes par heure travaillée et dépense par couvert (C19-306, C19-307). */
const NOW = "2026-12-26T10:00:00.000Z";
const period = { from: "2026-11-01", to: "2026-11-30" };

describe("CA par heure travaillée (C19-306)", () => {
  const ligne = (day: string, ticket: string, ht: string, server: string | null, est = "e1"): DetailLineInput =>
    ({
      establishmentId: est,
      businessDate: day,
      ticketRef: ticket,
      amountHt: ht,
      amountTtc: ht,
      serverName: server,
      status: "real_unvalidated",
      batchId: "b1",
    }) as unknown as DetailLineInput;
  const jour = (date: string, minutes: number, method: "validated" | "planning" = "validated") => ({
    establishmentId: "e1",
    employeeId: "lea",
    date,
    minutes,
    method,
  });
  const lire = (lines: DetailLineInput[], days: ReturnType<typeof jour>[]) =>
    computeServerProductivity({
      period,
      lines,
      days,
      links: [
        {
          establishmentId: "e1",
          serverKey: "lea",
          serverLabel: "Léa",
          employeeId: "lea",
          source: "auto",
          candidates: ["lea"],
        },
      ],
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
    }).find((r) => r.serverKey === "lea")!;

  it("les jours sans vente reçue ne font pas baisser le rythme", () => {
    const r = lire(
      [ligne("2026-11-02", "1", "700.00", "Léa"), ligne("2026-11-03", "2", "50.00", "Tom")],
      [
        jour("2026-11-02", 420),
        jour("2026-11-03", 180),
        jour("2026-11-04", 420, "planning"),
        jour("2026-11-05", 420, "planning"),
      ],
    );
    // 700 € en 10 h (le 2 et le 3, où la caisse a des ventes) : 70 € par heure, et non 29,17 € sur 24 h.
    expect([r.minutes.value, r.htPerHour.value, r.ticketsPerHour.value]).toEqual(["600", "70.00", "0.10"]);
    expect(r.hoursMethod).toEqual({ validated: 600, clock: 0, planning: 0 });
    expect(r.htPerHour.reliability).toBe("high");
    expect(r.htPerHour.warnings.join(" ")).toContain("14 h 00 sur 2 jours sans vente au nom d'un serveur");
  });

  it("jour importé sans nom de serveur, ou vendu dans un autre restaurant : hors du calcul aussi", () => {
    const r = lire(
      [
        ligne("2026-11-02", "1", "300.00", "Léa"),
        ligne("2026-11-03", "2", "900.00", null),
        ligne("2026-11-04", "3", "900.00", "Tom", "e2"),
      ],
      [jour("2026-11-02", 300), jour("2026-11-03", 300), jour("2026-11-04", 300)],
    );
    expect(r.htPerHour.value).toBe("60.00");
  });

  it("seulement des heures hors des jours vendus : manquant, avec la vraie raison", () => {
    const r = lire([ligne("2026-11-02", "1", "300.00", "Léa")], [jour("2026-11-10", 300, "planning")]);
    expect(r.htPerHour.value).toBeNull();
    expect(r.htPerHour.warnings.join(" ")).toContain("5 h 00 sur 1 jour sans vente");
    expect(r.htPerHour.warnings.join(" ")).not.toContain("Aucune heure validée");
  });
});

describe("dépense par couvert du résultat (C19-307)", () => {
  const vente = (ttc: string, covers: number | null, seatedTtc?: string) => ({
    id: `${ttc}-${covers}`,
    businessDate: "2026-11-02",
    amountHt: ttc,
    amountTtc: ttc,
    covers,
    ...(seatedTtc === undefined ? {} : { seatedTtc }),
    status: "real_unvalidated" as const,
    batchId: "b1",
  });
  const moyenne = (sales: ReturnType<typeof vente>[]) =>
    computeOperatingResult({ period, now: NOW, isDemo: false, lastSyncAt: null, sales, expenses: [] }).averageTicketTtc;

  it("les tickets à 0 couvert et sans couverts sont laissés de côté, et c'est dit", () => {
    const f = moyenne([vente("110.00", 4), vente("40.00", 0), vente("50.00", null)]);
    expect([f.value, f.reliability]).toEqual(["27.50", "medium"]);
    expect(f.warnings.join(" ")).toMatch(/90,00\s€ TTC de tickets sans couverts/);
  });

  it("ticket dont une seule ligne porte les couverts : tout le ticket compte", () => {
    const f = moyenne([vente("60.00", 2, "60.00"), vente("20.00", null, "20.00")]);
    expect([f.value, f.reliability, f.warnings.length]).toEqual(["40.00", "high", 0]);
  });

  it("aucun couvert : donnée manquante", () => {
    expect(moyenne([vente("60.00", null), vente("20.00", 0)]).value).toBeNull();
  });
});
