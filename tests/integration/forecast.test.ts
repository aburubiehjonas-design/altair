import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createExpense } from "@/lib/services/finance/expenses";
import { dailyActuals, enteredClosures, profitability, revenueForecast } from "@/lib/services/finance/forecast";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Prevision");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Prévision SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
  // Vendredis de référence pour le vendredi 04/12/2026 (J − 364 = 05/12/2025) : 1 100 € et 1 320 € TTC à 10 % → 1 000 et 1 200 € HT, 40 couverts chacun.
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "n-1.csv",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;couverts",
      "2025-11-28;T1;Cuisine;550,00;10;20",
      "2025-11-28;T2;Cuisine;550,00;10;20",
      "2025-12-05;T3;Cuisine;1320,00;10;40",
    ].join("\n"),
    today: "2026-11-30",
  });
  // Novembre 2026 : 11 000 € TTC = 10 000 € HT ; 3 000 € d'achats alimentaires, 2 000 € de loyer.
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "nov.csv",
    content: ["date;reference;categorie;montant_ttc;taux_tva;couverts", "2026-11-10;N1;Cuisine;11000,00;10;400"].join(
      "\n",
    ),
    today: "2026-11-30",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "food",
    label: "Marchandises",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "3000",
    vatRate: "5.5",
    dataStatus: "real_unvalidated",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "rent",
    label: "Loyer",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "2000",
    vatRate: "20",
    dataStatus: "real_unvalidated",
  });
  // Vendredi 04/12/2026 : 50 couverts réservés (dont 10 annulés, non comptés) ; samedi 05/12 : fermeture exceptionnelle.
  const base = {
    organizationId: A.org.id,
    establishmentId: est,
    time: "20:00",
    source: "telephone" as const,
    createdBy: A.userId,
  };
  await db.insert(schema.reservations).values([
    {
      ...base,
      day: "2026-12-04",
      startsAt: new Date("2026-12-04T19:00:00Z"),
      endsAt: new Date("2026-12-04T21:00:00Z"),
      covers: 40,
      status: "confirmee",
      name: "Groupe",
    },
    {
      ...base,
      day: "2026-12-04",
      startsAt: new Date("2026-12-04T19:00:00Z"),
      endsAt: new Date("2026-12-04T21:00:00Z"),
      covers: 10,
      status: "annulee",
      name: "Annulé",
    },
  ]);
  await db
    .insert(schema.reservationExceptions)
    .values({ organizationId: A.org.id, establishmentId: est, day: "2026-12-05", closed: true, createdBy: A.userId });
});
afterAll(async () => {
  await pool.end();
});

describe("prévisions (FIN-FORECAST-001 à 003)", () => {
  it("historique journalier agrégé par établissement", async () => {
    const d = await dailyActuals(A.ctx, [est], { from: "2025-11-28", to: "2025-12-05" });
    expect(d.map((x) => [x.date, x.amountHt, x.covers]).sort()).toEqual([
      ["2025-11-28", "1000.0000", 40],
      ["2025-12-05", "1200.0000", 40],
    ]);
  });

  it("CA prévu, fourchette, plancher des réservations, fermeture, jour sans historique", async () => {
    const f = await revenueForecast(A.ctx, [est], { from: "2026-12-04", to: "2026-12-06" });
    const [fri, sat, sun] = f.days;
    // Moyenne 1 100 ; 40 couverts réservés × 27,50 €/couvert = 1 100 → pas au-dessus de la moyenne.
    expect(fri!.revenue).toMatchObject({ value: "1100.00", status: "forecast" });
    expect(fri).toMatchObject({
      low: "1100.00",
      high: "1200.00",
      reservedCovers: 40,
      bookings: 1,
      drivenByReservations: false,
    });
    expect(sat).toMatchObject({ closed: true });
    expect(sat!.revenue.value).toBe("0.00");
    expect(sun!.revenue).toMatchObject({ value: null, status: "missing" });
    expect(f.total.value).toBeNull();
    expect(f.knownTotal).toBe("1100.00");
  });

  it("fermeture notée dans HACCP : prévue fermée, sauf si « On est ouvert » a été touché", async () => {
    const day = { from: "2026-12-04", to: "2026-12-04" };
    const st = {
      organizationId: A.org.id,
      establishmentId: est,
      closures: [{ from: "2026-12-01", to: "2026-12-05", label: "Congés" }],
    };
    await db.insert(schema.haccpDaySettings).values(st);
    const f = await revenueForecast(A.ctx, [est], day);
    expect(f.days[0]).toMatchObject({ closed: true, revenue: { value: "0.00" } });
    // Le 5 est aussi fermé dans les Réservations : compté une fois.
    expect(await enteredClosures(A.ctx, [est], { from: "2026-12-04", to: "2026-12-31" })).toHaveLength(2);
    await db.update(schema.haccpDaySettings).set({ openDays: ["2026-12-04"] });
    expect((await revenueForecast(A.ctx, [est], day)).days[0]!.closed).toBe(false);
    await expect(enteredClosures(B.ctx, [est], day)).rejects.toThrow();
    await db.delete(schema.haccpDaySettings);
  });

  it("C07-197 : « Jours fixes » fermé le vendredi : prévu fermé, sauf avec des clients attendus ou « On est ouvert »", async () => {
    const at = async (date: string) => (await revenueForecast(A.ctx, [est], { from: date, to: date })).days[0]!.closed;
    expect(await at("2026-12-11")).toBe(false);
    await db
      .insert(schema.haccpDaySettings)
      .values({ organizationId: A.org.id, establishmentId: est, closedWeekdays: [4] });
    expect(await at("2026-12-11")).toBe(true);
    expect(await at("2026-12-10")).toBe(false);
    // 40 couverts réservés le vendredi 4 : le restaurant ouvre ce jour-là.
    expect(await at("2026-12-04")).toBe(false);
    // Une fermeture notée reste seule à compter pour les congés (commande en pause, réservations encore ouvertes).
    const december = { from: "2026-12-01", to: "2026-12-31" };
    expect((await enteredClosures(A.ctx, [est], december)).map((c) => c.date)).toEqual(["2026-12-05"]);
    expect((await enteredClosures(A.ctx, [est], december, db, true)).map((c) => c.date).sort()).toEqual([
      "2026-12-04",
      "2026-12-05",
      "2026-12-11",
      "2026-12-18",
      "2026-12-25",
    ]);
    await db.update(schema.haccpDaySettings).set({ openDays: ["2026-12-11"] });
    expect(await at("2026-12-11")).toBe(false);
    await db.delete(schema.haccpDaySettings);
  });

  it("droits, périmètre et isolation entre organisations", async () => {
    await expect(
      revenueForecast({ ...A.ctx, role: "chef" }, [est], { from: "2026-12-04", to: "2026-12-04" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(revenueForecast(A.ctx, [estB], { from: "2026-12-04", to: "2026-12-04" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(
      revenueForecast({ ...A.ctx, establishmentIds: [] }, [est], { from: "2026-12-04", to: "2026-12-04" }),
    ).rejects.toThrow(PermissionDeniedError);
    const other = await revenueForecast(B.ctx, [estB], { from: "2026-12-04", to: "2026-12-04" });
    expect(other.days[0]!.revenue.value).toBeNull();
    expect(other.reservedCovers).toBe(0);
    await expect(revenueForecast(A.ctx, [est], { from: "2026-01-01", to: "2026-12-31" })).rejects.toThrow(/92 jours/);
  });

  it("seuil de rentabilité et simulation sur le mois de référence, sans écriture", async () => {
    const before = await db.select().from(schema.auditLog);
    const p = await profitability(A.ctx, [est], { from: "2026-11-01", to: "2026-11-30" }, { pricePct: "10" });
    // CA 10 000 ; variables 3 000 → 70 % ; fixes 2 000 → seuil 2 857,14 ; point mort jour ⌈8,57⌉ = 9.
    expect(p.breakEven.breakEvenRevenue.value).toBe("2857.14");
    expect(p.breakEven).toMatchObject({ reached: true, breakEvenDay: 9, breakEvenDate: "2026-11-09" });
    const result = p.simulation.lines.find((l) => l.key === "result")!;
    expect(result.base.value).toBe("5000.00");
    expect(result.simulated).toMatchObject({ value: "6000.00", status: "forecast" });
    await expect(
      profitability(A.ctx, [est], { from: "2026-11-01", to: "2026-11-30" }, { foodCostPct: "abc" }),
    ).rejects.toThrow(FinancialInputError);
    expect((await db.select().from(schema.auditLog)).length).toBe(before.length);
  });
});
